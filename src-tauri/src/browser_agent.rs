//! What an agent does with a page of the in-app Browser beyond what the page's own scripts can
//! do for it: input a page takes as the user's own, pictures of it, what its scripts print and
//! what they ask for, and the dialogs of its scripts while the agent works with it — through the
//! DevTools protocol of the engine (WebView2's own calls, with no port opened). The pages and
//! their webviews are `browser.rs`'s; this is what the agent's tool in the window reaches for.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Manager};

use crate::browser::label_for;
use crate::devtools::{redact_body, redact_headers, InputEv, NetEntry};

/// The most lines of a page's console, and the most of its requests, kept for the agent.
const KEPT_LINES: usize = 300;
const KEPT_REQUESTS: usize = 300;
/// The body of a finished request is kept for a call of an API (XHR, fetch) up to this size.
const KEPT_BODY: f64 = 500_000.0;
/// How long a page is given to answer a call of the protocol; the long ones take a picture.
const ANSWER: Duration = Duration::from_secs(10);
const LONG_ANSWER: Duration = Duration::from_secs(60);

fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// How the agent asked a dialog of a page to be answered: accepted, with `text` for a prompt —
/// the next one only, or every one while the agent works with the page.
#[derive(Clone, Serialize)]
pub struct Answer {
    accept: bool,
    text: String,
    all: bool,
}

/// What is kept of a page the agent works with: what its scripts printed and asked, what it
/// requested, and how its dialogs are to be answered.
#[derive(Default)]
struct Trace {
    /// The agent works with the page now: its dialogs are answered for it (see `answer_dialog`).
    driving: bool,
    /// The engine is asked for what the page prints and asks for — the domains of its protocol are on.
    heard: bool,
    /// False once the page is let go for good: what it still tells is not kept.
    active: bool,
    console: VecDeque<String>,
    /// The lines dropped from the front of `console` since the page was first heard: a cursor
    /// into what it printed counts from there.
    dropped: usize,
    network: VecDeque<NetEntry>,
    /// The rows dropped from the front of `network`.
    gone: usize,
    /// The row of each request not dropped yet, by the request's id.
    rows: HashMap<String, usize>,
    answers: VecDeque<Answer>,
}

static TRACES: LazyLock<Mutex<HashMap<String, Arc<Mutex<Trace>>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

fn trace_of(label: &str) -> Option<Arc<Mutex<Trace>>> {
    locked(&TRACES).get(label).cloned()
}

/// What an agent kept of the page `id` is let go, with the page: its webview is being closed.
pub fn forget(id: &str) {
    forget_label(&label_for(id));
}

/// The same, by the webview's label.
pub fn forget_label(label: &str) {
    if let Some(trace) = locked(&TRACES).remove(label) {
        locked(&trace).active = false;
    }
}

/// Forgets the pages that are no longer open: their webviews are gone, and so is what was kept of them.
fn sweep(app: &AppHandle) {
    locked(&TRACES).retain(|label, trace| {
        let open = app.get_webview(label).is_some();
        if !open {
            locked(trace).active = false;
        }
        open
    });
}

impl Trace {
    /// Adds a line of the console, letting the oldest go when there are too many.
    fn tell(&mut self, line: String) {
        if self.console.len() >= KEPT_LINES {
            self.console.pop_front();
            self.dropped += 1;
        }
        self.console.push_back(line);
    }

    /// Adds a request, letting the oldest go when there are too many; answers its row, counted
    /// from the first request the page ever made.
    fn request(&mut self, key: &str, entry: NetEntry) -> usize {
        if self.network.len() >= KEPT_REQUESTS {
            self.network.pop_front();
            self.gone += 1;
            self.rows.retain(|_, row| *row >= self.gone);
        }
        self.network.push_back(entry);
        let row = self.gone + self.network.len() - 1;
        self.rows.insert(key.to_owned(), row);
        row
    }

    fn row_of(&self, key: &str) -> Option<usize> {
        self.rows.get(key).copied()
    }

    fn entry(&mut self, row: usize) -> Option<&mut NetEntry> {
        self.network.get_mut(row.checked_sub(self.gone)?)
    }
}

/// A request the page is to be asked about once an event is put away.
#[derive(Debug, PartialEq)]
struct Follow {
    /// `Network.getResponseBody` or `Network.getRequestPostData`.
    method: &'static str,
    request: String,
    row: usize,
}

/// At most this much of what a script printed in one argument is kept.
const KEPT_ARGUMENT: usize = 500;

fn cut(text: &str, most: usize) -> String {
    if text.chars().count() <= most {
        return text.to_owned();
    }
    let kept: String = text.chars().take(most).collect();
    format!("{kept}…")
}

/// What a script printed in one argument, as a line shows it.
fn printed(argument: &serde_json::Value) -> String {
    let text = match &argument["value"] {
        serde_json::Value::String(text) => text.clone(),
        serde_json::Value::Null => {
            // Nothing, and an error: as the console says it, not as a shape.
            if argument["subtype"].as_str() == Some("null") {
                return "null".to_owned();
            }
            let preview = &argument["preview"];
            if preview["subtype"].as_str() == Some("error") {
                return cut(argument["description"].as_str().unwrap_or("Error"), KEPT_ARGUMENT);
            }
            // What cannot be sent by value: the shape of an object, as the engine tells it.
            let array = preview["subtype"].as_str().or_else(|| argument["subtype"].as_str()) == Some("array");
            let shape = preview["properties"].as_array().filter(|properties| !properties.is_empty()).map(|properties| {
                let inner: Vec<String> = properties
                    .iter()
                    .map(|property| {
                        let value = property["value"].as_str().unwrap_or("…");
                        // What a list holds is shown without its places.
                        if array { value.to_owned() } else { format!("{}: {value}", property["name"].as_str().unwrap_or("?")) }
                    })
                    .collect();
                let more = if preview["overflow"].as_bool() == Some(true) { ", …" } else { "" };
                if array {
                    format!("[{}{more}]", inner.join(", "))
                } else {
                    format!("{{{}{more}}}", inner.join(", "))
                }
            });
            shape.unwrap_or_else(|| {
                argument["description"]
                    .as_str()
                    .or_else(|| argument["type"].as_str())
                    .unwrap_or("")
                    .to_owned()
            })
        }
        other => other.to_string(),
    };
    cut(&text, KEPT_ARGUMENT)
}
fn place(url: &str, line: &serde_json::Value) -> String {
    if url.is_empty() {
        String::new()
    } else {
        match line.as_i64() {
            Some(line) if line >= 0 => format!(" ({url}:{})", line + 1),
            _ => format!(" ({url})"),
        }
    }
}

/// The dialogs of a page's scripts, as the engine numbers them.
const ALERT: i32 = 0;
const BEFORE_UNLOAD: i32 = 3;

/// Answers the dialog a page's script opened, the way it is answered while the agent works with
/// the page: as the agent asked the next one to be, else an alert is acknowledged and the rest
/// dismissed, as for a script that only checks that nothing stops it; a page asking to be left
/// is left, since the agent is sending it somewhere. Says what was asked, for the console; what
/// came of it is said by `dialog_closed`.
fn answer_dialog(trace: &mut Trace, kind: i32, message: &str) -> (bool, String) {
    if kind == BEFORE_UNLOAD {
        return (true, String::new());
    }
    let name = match kind {
        ALERT => "alert",
        1 => "confirm",
        2 => "prompt",
        _ => "dialog",
    };
    let armed = trace.answers.front().cloned().map(|answer| {
        if !answer.all {
            trace.answers.pop_front();
        }
        answer
    });
    let (accept, text) = armed.map(|answer| (answer.accept, answer.text)).unwrap_or((kind == ALERT, String::new()));
    trace.tell(format!("[dialog] {name}: {}", cut(message, KEPT_ARGUMENT)));
    (accept, text)
}

/// Says in the console what came of a dialog once the engine answered for it (`asked` is what
/// `answer_dialog` decided): whether it was closed as asked, or the engine would not close it.
fn dialog_closed(trace: &mut Trace, kind: i32, asked: (bool, String), closed: Result<(), String>) {
    let (accept, text) = asked;
    let said = match (closed, accept) {
        (Err(error), _) => format!(" not closed: {}", cut(&error, KEPT_ARGUMENT)),
        (Ok(()), true) if kind == 2 => format!(" answered {text:?}"),
        (Ok(()), true) => " OK".to_owned(),
        (Ok(()), false) => " dismissed".to_owned(),
    };
    trace.tell(format!("[dialog] →{said}"));
}

/// Puts away what a page told of itself: `event` is the name of the protocol's event, `params`
/// what it carried. Answers what the page is then to be asked, for a request that finished.
fn observe(trace: &mut Trace, event: &str, params: &serde_json::Value) -> Option<Follow> {
    match event {
        "Runtime.consoleAPICalled" => {
            let kind = params["type"].as_str().unwrap_or("log");
            let text: Vec<String> = params["args"].as_array().map(|args| args.iter().map(printed).collect()).unwrap_or_default();
            trace.tell(format!("[{kind}] {}", text.join(" ")));
        }
        "Runtime.exceptionThrown" => {
            let details = &params["exceptionDetails"];
            let what = details["exception"]["description"]
                .as_str()
                .filter(|text| !text.is_empty())
                .or_else(|| details["text"].as_str())
                .unwrap_or("an exception");
            let at = place(details["url"].as_str().unwrap_or(""), &details["lineNumber"]);
            trace.tell(format!("[error] {}{at}", cut(what, 2000)));
        }
        "Log.entryAdded" => {
            let entry = &params["entry"];
            let level = entry["level"].as_str().unwrap_or("info");
            let source = entry["source"].as_str().unwrap_or("");
            let from = matches!(source, "security" | "network" | "cors" | "violation" | "deprecation" | "intervention")
                .then(|| format!(" [{source}]"))
                .unwrap_or_default();
            let at = place(entry["url"].as_str().unwrap_or(""), &entry["lineNumber"]);
            trace.tell(format!("[{level}]{} {}{at}", from, cut(entry["text"].as_str().unwrap_or(""), 1000)));
        }
        "Page.frameNavigated" => {
            let frame = &params["frame"];
            if frame.get("parentId").is_none_or(|parent| parent.is_null()) && !frame["url"].as_str().unwrap_or("").is_empty() {
                trace.tell(format!("[page] → {}", frame["url"].as_str().unwrap_or("")));
            }
        }
        "Network.requestWillBeSent" => {
            let key = params["requestId"].as_str()?;
            let request = &params["request"];
            if let Some(row) = trace.row_of(key) {
                // The same request, sent on to where it was redirected.
                if let Some(entry) = trace.entry(row) {
                    if let Some(url) = request["url"].as_str() {
                        entry.url = url.to_owned();
                    }
                    if let Some(status) = params["redirectResponse"]["status"].as_i64() {
                        entry.status = status;
                    }
                }
                return None;
            }
            let body = request["postData"].as_str().map(redact_body).or_else(|| {
                // Sent as it is when there was room for it; else as base64.
                let bytes = request["postDataEntries"].as_array()?.first()?["bytes"].as_str()?;
                use base64::Engine;
                let raw = base64::engine::general_purpose::STANDARD.decode(bytes).ok()?;
                Some(redact_body(&String::from_utf8_lossy(&raw)))
            });
            let sent = trace.request(
                key,
                NetEntry {
                    method: request["method"].as_str().unwrap_or("GET").to_owned(),
                    url: request["url"].as_str().unwrap_or("").to_owned(),
                    resource: params["type"].as_str().unwrap_or("").to_owned(),
                    started: params["timestamp"].as_f64().unwrap_or(0.0),
                    request_headers: Some(redact_headers(&request["headers"])),
                    request_body: body,
                    ..Default::default()
                },
            );
            if request["hasPostData"].as_bool() == Some(true) && trace.entry(sent).is_some_and(|entry| entry.request_body.is_none()) {
                return Some(Follow { method: "Network.getRequestPostData", request: key.to_owned(), row: sent });
            }
        }
        "Network.responseReceived" => {
            let row = trace.row_of(params["requestId"].as_str()?)?;
            let response = &params["response"];
            let entry = trace.entry(row)?;
            entry.status = response["status"].as_i64().unwrap_or(0);
            entry.r#type = response["mimeType"].as_str().unwrap_or("").to_owned();
            entry.response_headers = Some(redact_headers(&response["headers"]));
            if let Some(kind) = params["type"].as_str() {
                entry.resource = kind.to_owned();
            }
        }
        "Network.loadingFinished" => {
            let row = trace.row_of(params["requestId"].as_str()?)?;
            let entry = trace.entry(row)?;
            entry.size = params["encodedDataLength"].as_f64().unwrap_or(0.0);
            let ended = params["timestamp"].as_f64().unwrap_or(0.0);
            entry.time_ms = ((ended - entry.started) * 1000.0).max(0.0);
            let body = matches!(entry.resource.as_str(), "XHR" | "Fetch") && entry.size < KEPT_BODY;
            if body {
                return Some(Follow { method: "Network.getResponseBody", request: params["requestId"].as_str()?.to_owned(), row });
            }
        }
        "Network.loadingFailed" => {
            let row = trace.row_of(params["requestId"].as_str()?)?;
            let entry = trace.entry(row)?;
            entry.failed = true;
            if let Some(ended) = params["timestamp"].as_f64() {
                entry.time_ms = ((ended - entry.started) * 1000.0).max(0.0);
            }
        }
        _ => {}
    }
    None
}

/// The events of the protocol a page is heard on.
const EVENTS: [&str; 7] = [
    "Runtime.consoleAPICalled",
    "Runtime.exceptionThrown",
    "Log.entryAdded",
    "Page.frameNavigated",
    "Network.requestWillBeSent",
    "Network.responseReceived",
    "Network.loadingFinished",
];

/// What the agent is told of a page's console: the lines since `since`, counted from the first
/// one the page printed, and the cursor for the next time — with how many were let go before it.
#[derive(Serialize, PartialEq, Debug)]
pub struct Lines {
    entries: Vec<String>,
    next: usize,
    missed: usize,
}

/// What the agent is told of a page's network: the requests since `since`.
#[derive(Serialize)]
pub struct Rows {
    entries: Vec<NetEntry>,
    next: usize,
    missed: usize,
}

fn since<T: Clone>(kept: &VecDeque<T>, dropped: usize, from: usize) -> (Vec<T>, usize, usize) {
    let first = from.max(dropped);
    let entries: Vec<T> = kept.iter().skip(first - dropped).cloned().collect();
    (entries, dropped + kept.len(), first - from)
}

/// The console of a page, from `since`.
fn lines_of(trace: &Trace, from: usize) -> Lines {
    let (entries, next, missed) = since(&trace.console, trace.dropped, from);
    Lines { entries, next, missed }
}

/// The network of a page, from `since`.
fn rows_of(trace: &Trace, from: usize) -> Rows {
    let (entries, next, missed) = since(&trace.network, trace.gone, from);
    Rows { entries, next, missed }
}

/// One input event, as the call of the protocol that plays it: its method and what it carries.
fn event_call(event: &InputEv) -> (&'static str, serde_json::Value) {
    match event.t.as_str() {
        "move" | "down" | "up" | "wheel" => {
            let kind = match event.t.as_str() {
                "down" => "mousePressed",
                "up" => "mouseReleased",
                "wheel" => "mouseWheel",
                _ => "mouseMoved",
            };
            let button = match event.button.as_deref() {
                Some("right") => "right",
                Some("middle") => "middle",
                Some("none") => "none",
                _ => "left",
            };
            let mut call = serde_json::json!({
                "type": kind, "x": event.x, "y": event.y, "button": button,
                "clickCount": event.clicks.unwrap_or(1), "modifiers": event.mods.unwrap_or(0),
            });
            if event.t == "wheel" {
                call["deltaX"] = event.dx.into();
                call["deltaY"] = event.dy.into();
            }
            ("Input.dispatchMouseEvent", call)
        }
        "keydown" | "keyup" => {
            let printable = event.text.as_deref().is_some_and(|text| !text.is_empty());
            let kind = if event.t == "keyup" {
                "keyUp"
            } else if printable {
                "keyDown"
            } else {
                "rawKeyDown"
            };
            let mut call = serde_json::json!({ "type": kind, "modifiers": event.mods.unwrap_or(0) });
            if let Some(key) = &event.key {
                call["key"] = key.clone().into();
            }
            if let Some(code) = &event.code {
                call["code"] = code.clone().into();
            }
            if let Some(vk) = event.vk {
                call["windowsVirtualKeyCode"] = vk.into();
                call["nativeVirtualKeyCode"] = vk.into();
            }
            if printable && event.t != "keyup" {
                call["text"] = event.text.clone().into();
                call["unmodifiedText"] = event.text.clone().into();
            }
            ("Input.dispatchKeyEvent", call)
        }
        _ => ("Input.insertText", serde_json::json!({ "text": event.text.clone().unwrap_or_default() })),
    }
}

/// The DevTools protocol of WebView2. The engine answers on the main thread, where the page's
/// webview lives: a call is asked there and its answer awaited from the command.
#[cfg(windows)]
pub(crate) mod engine {
    use std::sync::{Arc, Mutex};

    use webview2_com::{take_pwstr, CallDevToolsProtocolMethodCompletedHandler, DevToolsProtocolEventReceivedEventHandler};
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;
    use windows_core::{HSTRING, PWSTR};

    use super::{answer_dialog, dialog_closed, locked, observe, trace_of, Follow, Trace, TRACES};
    #[cfg_attr(not(windows), allow(unused_imports))]
    use crate::browser::webview_by_id;
    use tauri::AppHandle;

    /// What is done with an answer once it comes.
    type Then = Box<dyn FnOnce(Result<String, String>)>;

    /// Asks `method` of the page on the main thread and gives its answer, as JSON, to `then`.
    fn ask(view: &ICoreWebView2, method: &str, params: &str, then: impl FnOnce(Result<String, String>) + 'static) {
        let slot: Arc<Mutex<Option<Then>>> = Arc::new(Mutex::new(Some(Box::new(then))));
        let heard = slot.clone();
        let name = method.to_owned();
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |outcome, json| {
            if let Some(then) = locked(&heard).take() {
                then(outcome.map(|()| json).map_err(|error| format!("{name} failed: {error}")));
            }
            Ok(())
        }));
        let asked = unsafe { view.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler) };
        if let Err(error) = asked {
            if let Some(then) = locked(&slot).take() {
                then(Err(format!("{method} was refused: {error}")));
            }
        }
    }

    /// Asks one method after another, and `then` once the last has answered, whatever they answered.
    fn ask_each(view: &ICoreWebView2, methods: &[&'static str], then: impl FnOnce() + 'static) {
        let Some((first, rest)) = methods.split_first() else {
            then();
            return;
        };
        let rest = rest.to_vec();
        let next = view.clone();
        ask(view, first, "{}", move |_| ask_each(&next, &rest, then));
    }

    /// An agent opened the page `label` (see `attach`): it is heard from the moment it is made,
    /// and `then` — the page taken to its address — happens once the engine keeps what it will
    /// print and ask for, so that nothing of its loading is missed. Only heard: the page is the
    /// user's still, its dialogs included, until an agent works with it (`attach`).
    pub fn hear_made(view: &ICoreWebView2, label: &str, then: impl FnOnce() + 'static) {
        let trace = trace_of(label).unwrap_or_else(|| {
            let trace = Arc::new(Mutex::new(Trace { active: true, ..Default::default() }));
            locked(&TRACES).insert(label.to_owned(), trace.clone());
            hear(view, &trace);
            trace
        });
        if locked(&trace).heard {
            then();
        } else {
            locked(&trace).heard = true;
            ask_each(view, &["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"], then);
        }
    }

    /// Whether a page's scripts get the engine's own dialogs. They do not while the agent works
    /// with the page: it hears of them instead, and answers them (see `answer_dialog`).
    fn default_dialogs(view: &ICoreWebView2, enabled: bool) {
        let _ = unsafe { view.Settings() }.and_then(|settings| unsafe { settings.SetAreDefaultScriptDialogsEnabled(enabled) });
    }

    /// Hears a page: what it prints, what it asks for, and the dialogs of its scripts.
    fn hear(view: &ICoreWebView2, trace: &Arc<Mutex<Trace>>) {
        for event in super::EVENTS {
            let Ok(receiver) = (unsafe { view.GetDevToolsProtocolEventReceiver(&HSTRING::from(event)) }) else { continue };
            let kept = trace.clone();
            let own = view.clone();
            let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_sender, args| {
                let Some(args) = args else { return Ok(()) };
                let mut json = PWSTR::null();
                unsafe { args.ParameterObjectAsJson(&mut json)? };
                let params: serde_json::Value = serde_json::from_str(&take_pwstr(json)).unwrap_or(serde_json::Value::Null);
                let follow = {
                    let mut trace = locked(&kept);
                    if !trace.active {
                        return Ok(());
                    }
                    observe(&mut trace, event, &params)
                };
                if let Some(Follow { method, request, row }) = follow {
                    let kept = kept.clone();
                    ask(&own, method, &serde_json::json!({ "requestId": request }).to_string(), move |answer| {
                        let Ok(answer) = answer else { return };
                        let Ok(answer) = serde_json::from_str::<serde_json::Value>(&answer) else { return };
                        let mut trace = locked(&kept);
                        let Some(entry) = trace.entry(row) else { return };
                        if method == "Network.getResponseBody" {
                            entry.response_body = Some(if answer["base64Encoded"].as_bool() == Some(true) {
                                "(binary body not captured)".to_owned()
                            } else {
                                crate::devtools::redact_body(answer["body"].as_str().unwrap_or(""))
                            });
                        } else {
                            entry.request_body = Some(crate::devtools::redact_body(answer["postData"].as_str().unwrap_or("")));
                        }
                    });
                }
                Ok(())
            }));
            let mut token = 0;
            let _ = unsafe { receiver.add_DevToolsProtocolEventReceived(&handler, &mut token) };
        }
        let kept = trace.clone();
        // The dialogs of the page's scripts are heard and answered over the protocol, not through
        // the engine's `ScriptDialogOpening`: on the real application that one was not raised for
        // a page's first dialogs, and a dialog raised there and not answered leaves the page
        // waiting for good. The protocol says every one of them.
        let own = view.clone();
        let handler = DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_sender, args| {
            let Some(args) = args else { return Ok(()) };
            let mut json = PWSTR::null();
            unsafe { args.ParameterObjectAsJson(&mut json)? };
            let params: serde_json::Value = serde_json::from_str(&take_pwstr(json)).unwrap_or(serde_json::Value::Null);
            let kind = match params["type"].as_str() {
                Some("confirm") => 1,
                Some("prompt") => 2,
                Some("beforeunload") => 3,
                _ => super::ALERT,
            };
            let answered = {
                let mut trace = locked(&kept);
                (trace.active && trace.driving).then(|| answer_dialog(&mut trace, kind, params["message"].as_str().unwrap_or("")))
            };
            // A page the agent is not working with keeps the engine's own dialog.
            let Some((accept, reply)) = answered else { return Ok(()) };
            let mut request = serde_json::json!({ "accept": accept });
            if kind == 2 {
                request["promptText"] = reply.clone().into();
            }
            // What came of it is said once the engine says whether it closed the dialog as asked.
            let told = kept.clone();
            ask(&own, "Page.handleJavaScriptDialog", &request.to_string(), move |closed| {
                if kind != super::BEFORE_UNLOAD {
                    dialog_closed(&mut locked(&told), kind, (accept, reply), closed.map(|_| ()));
                }
            });
            Ok(())
        }));
        let mut token = 0;
        if let Ok(receiver) = unsafe { view.GetDevToolsProtocolEventReceiver(&HSTRING::from("Page.javascriptDialogOpening")) } {
            let _ = unsafe { receiver.add_DevToolsProtocolEventReceived(&handler, &mut token) };
        }
    }

    /// The agent starts working with the page `id`: its dialogs are answered for it from now on
    /// and, for a page not heard yet, what it prints and asks for is kept from now on.
    pub async fn attach(app: &AppHandle, id: &str) -> Result<(), String> {
        super::sweep(app);
        let webview = webview_by_id(app, id)?;
        let label = super::label_for(id);
        let (sent, received) = tokio::sync::oneshot::channel::<Result<tokio::sync::oneshot::Receiver<()>, String>>();
        webview
            .with_webview(move |platform| {
                let outcome = unsafe { platform.controller().CoreWebView2() }.map_err(|error| error.to_string()).map(|view| {
                    // The page's scripts do not get the engine's dialogs while the agent works with it.
                    default_dialogs(&view, false);
                    let trace = trace_of(&label).unwrap_or_else(|| {
                        let trace = Arc::new(Mutex::new(Trace { active: true, ..Default::default() }));
                        locked(&TRACES).insert(label.clone(), trace.clone());
                        hear(&view, &trace);
                        trace
                    });
                    // A page an agent opened is heard already (see `hear_made`): the engine is not asked twice.
                    let ask = {
                        let mut kept = locked(&trace);
                        kept.driving = true;
                        let ask = !kept.heard;
                        kept.heard = true;
                        ask
                    };
                    let (enabled, when) = tokio::sync::oneshot::channel::<()>();
                    if ask {
                        ask_each(&view, &["Page.enable", "Runtime.enable", "Log.enable", "Network.enable"], move || {
                            let _ = enabled.send(());
                        });
                    }
                    when
                });
                let _ = sent.send(outcome);
            })
            .map_err(|error| error.to_string())?;
        match tokio::time::timeout(super::ANSWER, received).await {
            Ok(Ok(Ok(enabled))) => {
                let _ = tokio::time::timeout(super::ANSWER, enabled).await;
                Ok(())
            }
            _ => Err("the page could not be reached".to_owned()),
        }
    }

    /// Lets the page be: `forget` ends what is kept of it for good, else only the agent's working
    /// with it — its dialogs are the engine's own again, what it prints and asks for is still kept.
    pub async fn release(app: &AppHandle, id: &str, forget: bool) -> Result<(), String> {
        let label = super::label_for(id);
        let Some(trace) = trace_of(&label) else { return Ok(()) };
        locked(&trace).driving = false;
        locked(&trace).answers.clear();
        if forget {
            locked(&TRACES).remove(&label);
            locked(&trace).active = false;
        }
        let Ok(webview) = webview_by_id(app, id) else { return Ok(()) };
        let _ = webview.with_webview(move |platform| {
            if let Ok(view) = unsafe { platform.controller().CoreWebView2() } {
                default_dialogs(&view, true);
                if forget {
                    ask_each(&view, &["Page.disable", "Runtime.disable", "Log.disable", "Network.disable"], || {});
                }
            }
        });
        Ok(())
    }

    /// Asks `method` of the page, with `params` as JSON, and answers what the engine answers, as
    /// JSON — within `wait`.
    pub async fn call(app: &AppHandle, id: &str, method: &str, params: &str, wait: std::time::Duration) -> Result<String, String> {
        let webview = webview_by_id(app, id)?;
        let (sent, received) = tokio::sync::oneshot::channel::<Result<String, String>>();
        let slot: Arc<Mutex<Option<tokio::sync::oneshot::Sender<Result<String, String>>>>> = Arc::new(Mutex::new(Some(sent)));
        let heard = slot.clone();
        let name = method.to_owned();
        let params = params.to_owned();
        webview
            .with_webview(move |platform| {
                match unsafe { platform.controller().CoreWebView2() } {
                    Ok(view) => ask(&view, &name, &params, move |answer| {
                        if let Some(sent) = locked(&heard).take() {
                            let _ = sent.send(answer);
                        }
                    }),
                    Err(error) => {
                        if let Some(sent) = locked(&heard).take() {
                            let _ = sent.send(Err(error.to_string()));
                        }
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        match tokio::time::timeout(wait, received).await {
            Ok(Ok(answer)) => answer,
            _ => Err(format!("the page did not answer {method}")),
        }
    }
}

/// Where there is no WebView2 the pages cannot be reached this way: their own scripts are all an
/// agent has (the tool falls back to them).
#[cfg(not(windows))]
mod engine {
    use tauri::AppHandle;

    pub async fn attach(_app: &AppHandle, _id: &str) -> Result<(), String> {
        Err("the engine of this system cannot be driven".to_owned())
    }

    pub async fn release(_app: &AppHandle, _id: &str, _forget: bool) -> Result<(), String> {
        Ok(())
    }

    pub async fn call(_app: &AppHandle, _id: &str, method: &str, _params: &str, _wait: std::time::Duration) -> Result<String, String> {
        Err(format!("the engine of this system cannot be driven: {method} is not to be had"))
    }
}

/// The agent starts working with the page `id`.
#[tauri::command]
pub async fn browser_agent_attach(app: AppHandle, id: String) -> Result<(), String> {
    engine::attach(&app, &id).await
}

/// The agent stops working with the page `id`; with `forget`, what was kept of it is let go too.
#[tauri::command]
pub async fn browser_agent_release(app: AppHandle, id: String, forget: Option<bool>) -> Result<(), String> {
    engine::release(&app, &id, forget.unwrap_or(false)).await
}

/// Asks `method` of the DevTools protocol of the page `id`, with `params` as JSON; answers what
/// the engine answers, as JSON.
#[tauri::command]
pub async fn browser_agent_call(app: AppHandle, id: String, method: String, params: Option<String>) -> Result<String, String> {
    let wait = if method.starts_with("Page.capture") || method == "Page.printToPDF" { LONG_ANSWER } else { ANSWER };
    engine::call(&app, &id, &method, params.as_deref().unwrap_or("{}"), wait).await
}

/// Plays input on the page `id` as the user's own — the events `browser_devtools` plays on a test
/// window, in the same JSON. Answers how many were played.
#[tauri::command]
pub async fn browser_agent_input(app: AppHandle, id: String, events: String) -> Result<usize, String> {
    let events: Vec<InputEv> = serde_json::from_str(&events).map_err(|error| format!("bad input events: {error}"))?;
    if events.len() > 4000 {
        return Err("too many input events in one call (max 4000)".to_owned());
    }
    for event in &events {
        let (method, params) = event_call(event);
        engine::call(&app, &id, method, &params.to_string(), ANSWER).await?;
        if event.delay > 0 {
            tokio::time::sleep(Duration::from_millis(event.delay.min(5000))).await;
        }
    }
    Ok(events.len())
}

/// What the page `id` printed (`kind` "console") or requested (`kind` "network") since `since`,
/// counted from its first line or request, as JSON with the cursor for the next time.
#[tauri::command]
pub async fn browser_agent_trace(app: AppHandle, id: String, kind: String, since: Option<usize>) -> Result<String, String> {
    sweep(&app);
    let Some(trace) = trace_of(&label_for(&id)) else {
        return Err("the agent has not worked with this page".to_owned());
    };
    let trace = locked(&trace);
    let from = since.unwrap_or(0);
    let answer = match kind.as_str() {
        "console" => serde_json::to_string(&lines_of(&trace, from)).map_err(|error| error.to_string()),
        "network" => serde_json::to_string(&rows_of(&trace, from)).map_err(|error| error.to_string()),
        other => Err(format!("unknown kind {other}")),
    };
    answer
}

/// Asks how the dialogs of the page `id` are to be answered from now on: the next one — or every
/// one, with `all` — accepted (with `text` for a prompt) or dismissed; `clear` lets go of what was
/// asked. Answers what stands.
#[tauri::command]
pub async fn browser_agent_dialog(
    app: AppHandle,
    id: String,
    accept: Option<bool>,
    text: Option<String>,
    all: Option<bool>,
    clear: Option<bool>,
) -> Result<String, String> {
    sweep(&app);
    let Some(trace) = trace_of(&label_for(&id)) else {
        return Err("the agent has not worked with this page".to_owned());
    };
    let mut trace = locked(&trace);
    if clear == Some(true) {
        trace.answers.clear();
    } else {
        trace.answers.push_back(Answer { accept: accept.unwrap_or(true), text: text.unwrap_or_default(), all: all.unwrap_or(false) });
    }
    serde_json::to_string(&trace.answers).map_err(|error| error.to_string())
}

/// Where a picture or a PDF of a page goes in the workspace at `repo`: where the agent asked — a
/// path of the workspace under `.pigry/` — else the devtools folder, with the time for a name.
/// With it, the path as the workspace names it.
fn evidence(repo: &Path, save_as: Option<&str>, ext: &str) -> Result<(PathBuf, String), String> {
    match save_as.map(str::trim).filter(|value| !value.is_empty()) {
        Some(dest) => Ok((crate::devtools::evidence_path(repo, dest, ext)?, dest.to_owned())),
        None => {
            let dir = crate::project_store::resolve(repo, ".pigry/devtools")?;
            let _ = std::fs::create_dir_all(&dir);
            let name = format!("{}-{}.{ext}", if ext == "pdf" { "page" } else { "shot" }, now_ms());
            Ok((dir.join(&name), format!(".pigry/devtools/{name}")))
        }
    }
}

fn now_ms() -> u128 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|since| since.as_millis()).unwrap_or(0)
}

/// The call of the protocol that takes a picture of a page, with its options: `{"fullPage": true}`
/// or `{"clip": {"x", "y", "width", "height"}}` (page coordinates, CSS px), `{"format": "jpeg",
/// "quality": 60}`. `size` is the whole page, for a picture of all of it.
fn picture_of(options: Option<&str>, size: Option<(f64, f64)>) -> Result<(String, serde_json::Value), String> {
    let mut options: serde_json::Value = match options.map(str::trim).filter(|value| !value.is_empty()) {
        Some(text) => serde_json::from_str(text).map_err(|error| format!("bad picture options: {error}"))?,
        None => serde_json::json!({}),
    };
    let Some(map) = options.as_object_mut() else {
        return Err("bad picture options: an object is expected".to_owned());
    };
    let whole = map.remove("fullPage").and_then(|full| full.as_bool()) == Some(true);
    let format = map.remove("format").and_then(|format| format.as_str().map(str::to_owned));
    let quality = map.remove("quality");
    let clip = map.remove("clip");
    if !map.is_empty() {
        return Err(format!("unknown picture options: {}", serde_json::Value::Object(map.clone())));
    }
    let mut call = serde_json::json!({ "format": "png", "captureBeyondViewport": true });
    if format.as_deref() == Some("jpeg") {
        call["format"] = "jpeg".into();
        call["quality"] = quality.unwrap_or(80.into());
    }
    if whole {
        let Some((width, height)) = size else {
            return Err("the size of the page is not known".to_owned());
        };
        call["clip"] = serde_json::json!({ "x": 0.0, "y": 0.0, "width": width, "height": height, "scale": 1.0 });
    } else if let Some(clip) = clip {
        let side = |key: &str| clip.get(key).and_then(|value| value.as_f64()).unwrap_or(0.0);
        let (width, height) = (side("width").max(side("w")), side("height").max(side("h")));
        if width < 1.0 || height < 1.0 {
            return Err("the clip of the picture needs a width and a height".to_owned());
        }
        call["clip"] = serde_json::json!({ "x": side("x"), "y": side("y"), "width": width, "height": height, "scale": 1.0 });
    }
    Ok(("Page.captureScreenshot".to_owned(), call))
}

/// The call of the protocol that prints a page, with its options: `{"landscape": true, "scale":
/// 0.8, "pageRanges": "1-2", "paperWidth": 8.5, "paperHeight": 11, "preferCSSPageSize": true}`.
fn print_of(options: Option<&str>) -> Result<(String, serde_json::Value), String> {
    let given: serde_json::Value = match options.map(str::trim).filter(|value| !value.is_empty()) {
        Some(text) => serde_json::from_str(text).map_err(|error| format!("bad print options: {error}"))?,
        None => serde_json::json!({}),
    };
    let Some(given) = given.as_object() else {
        return Err("bad print options: an object is expected".to_owned());
    };
    let mut call = serde_json::json!({ "printBackground": true });
    for key in ["landscape", "scale", "pageRanges", "paperWidth", "paperHeight", "preferCSSPageSize", "displayHeaderFooter"] {
        if let Some(value) = given.get(key) {
            call[key] = value.clone();
        }
    }
    Ok(("Page.printToPDF".to_owned(), call))
}

/// Takes a picture of the page `id` (`kind` "screenshot") or prints it (`kind` "pdf"). With a
/// repository open it is written into the workspace (see `evidence`), and `path` with the path
/// from the workspace's folder, `relative`, say where; `data` is what was made (base64), for the
/// agent to see it. Without a repository nothing is written: `data` is all there is.
#[tauri::command]
pub async fn browser_agent_save(
    app: AppHandle,
    state: tauri::State<'_, Mutex<crate::commands::AppState>>,
    id: String,
    kind: String,
    save_as: Option<String>,
    options: Option<String>,
    with_data: Option<bool>,
) -> Result<String, String> {
    let ext = match kind.as_str() {
        "screenshot" => "png",
        "pdf" => "pdf",
        other => return Err(format!("unknown kind {other}")),
    };
    let seen = with_data == Some(true);
    let repo = locked(&state).repo_path.clone();
    let save_as = save_as.as_deref().map(str::trim).filter(|value| !value.is_empty());
    let dest = match (save_as, repo.as_deref()) {
        (Some(dest), repo) => Some(evidence(repo.ok_or("saving into the workspace needs an open repository")?, Some(dest), ext)?),
        (None, Some(repo)) => Some(evidence(repo, None, ext)?),
        (None, None) => None,
    };
    if dest.is_none() && !seen {
        return Err("saving a picture needs an open repository".to_owned());
    }
    let whole = ext == "png"
        && serde_json::from_str::<serde_json::Value>(options.as_deref().unwrap_or("{}")).ok().is_some_and(|options| options["fullPage"].as_bool() == Some(true));
    let size = if whole {
        let metrics = engine::call(&app, &id, "Page.getLayoutMetrics", "{}", ANSWER).await?;
        let metrics: serde_json::Value = serde_json::from_str(&metrics).map_err(|error| error.to_string())?;
        let content = if metrics["cssContentSize"].is_object() { &metrics["cssContentSize"] } else { &metrics["contentSize"] };
        match (content["width"].as_f64(), content["height"].as_f64()) {
            (Some(width), Some(height)) => Some((width, height)),
            _ => None,
        }
    } else {
        None
    };
    let (method, params) = match ext {
        "png" => picture_of(options.as_deref(), size),
        _ => print_of(options.as_deref()),
    }?;
    // A page that is not the one in front is hidden by the application, and the engine draws
    // nothing for a page that is hidden: it is shown aside, outside its window, for the picture.
    let aside = crate::browser::show_aside(&app, &id).await;
    if aside {
        tokio::time::sleep(Duration::from_millis(150)).await;
    }
    let answer = engine::call(&app, &id, &method, &params.to_string(), LONG_ANSWER).await;
    if aside {
        crate::browser::hide_aside(&app, &id);
    }
    let answer = answer?;
    let answer: serde_json::Value = serde_json::from_str(&answer).map_err(|error| error.to_string())?;
    let data = answer["data"].as_str().ok_or("the engine sent nothing to write")?;
    let mut out = serde_json::json!({});
    if let Some((path, relative)) = dest {
        use base64::Engine;
        let bytes = base64::engine::general_purpose::STANDARD.decode(data).map_err(|error| error.to_string())?;
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
        }
        std::fs::write(&path, bytes).map_err(|error| error.to_string())?;
        out["path"] = path.to_string_lossy().into_owned().into();
        out["relative"] = relative.into();
    }
    if seen {
        out["data"] = data.into();
    }
    Ok(out.to_string())
}

#[cfg(test)]
mod tests {
    use super::{answer_dialog, cut, dialog_closed, event_call, lines_of, observe, picture_of, print_of, printed, rows_of, since, Answer, Trace, ALERT};
    use crate::devtools::InputEv;
    use std::collections::VecDeque;

    fn trace() -> Trace {
        Trace { active: true, ..Default::default() }
    }

    #[test]
    fn a_page_is_printed_with_what_was_asked_for_it_and_nothing_else() {
        let (method, call) = print_of(None).unwrap();
        assert_eq!(method, "Page.printToPDF");
        assert_eq!(call, serde_json::json!({ "printBackground": true }));
        let (_, call) = print_of(Some(r#"{"landscape":true,"scale":0.8,"headerTemplate":"<b>x</b>"}"#)).unwrap();
        assert_eq!(call, serde_json::json!({ "printBackground": true, "landscape": true, "scale": 0.8 }));
        assert!(print_of(Some("[1]")).is_err());
    }

    fn event(events: &str) -> Vec<InputEv> {
        serde_json::from_str(events).unwrap()
    }

    #[test]
    fn a_page_printing_lines_keeps_them_in_order_and_lets_the_oldest_go() {
        let mut page = trace();
        page.tell("one".to_owned());
        page.tell("two".to_owned());
        assert_eq!(lines_of(&page, 0).entries, ["one", "two"]);
        assert_eq!(lines_of(&page, 1).entries, ["two"]);
        assert_eq!(lines_of(&page, 1).next, 2);
        for number in 0..super::KEPT_LINES {
            page.tell(format!("line {number}"));
        }
        let all = lines_of(&page, 0);
        assert_eq!(all.entries.len(), super::KEPT_LINES);
        assert_eq!(all.entries[0], "line 0");
        assert_eq!(all.missed, 2, "the two first lines were let go");
        assert_eq!(all.next, super::KEPT_LINES + 2);
        page.tell("last".to_owned());
        let later = lines_of(&page, super::KEPT_LINES + 2);
        assert_eq!(later.entries, ["last"]);
        assert_eq!(later.missed, 0);
    }

    #[test]
    fn what_a_script_printed_is_shown_as_a_line_shows_it() {
        let text = |value: serde_json::Value| printed(&value);
        assert_eq!(text(serde_json::json!({ "type": "string", "value": "hello" })), "hello");
        assert_eq!(text(serde_json::json!({ "type": "number", "value": 42 })), "42");
        assert_eq!(text(serde_json::json!({ "type": "object", "value": { "a": 1 } })), "{\"a\":1}");
        assert_eq!(text(serde_json::json!({ "type": "object", "subtype": "null", "value": null })), "null");
        // An object is not sent by value: its shape is, as the engine tells it.
        assert_eq!(
            text(serde_json::json!({ "type": "object", "description": "Object", "preview": { "properties": [{ "name": "a", "value": "1" }, { "name": "b", "value": "\"x\"" }] } })),
            "{a: 1, b: \"x\"}"
        );
        assert_eq!(
            text(serde_json::json!({ "type": "object", "subtype": "array", "description": "Array(40)", "preview": { "subtype": "array", "overflow": true, "properties": [{ "name": "0", "value": "1" }] } })),
            "[1, …]"
        );
        // A list is known as one by the value itself too.
        assert_eq!(
            text(serde_json::json!({ "type": "object", "subtype": "array", "description": "Array(1)", "preview": { "overflow": false, "properties": [{ "name": "0", "value": "1" }] } })),
            "[1]"
        );
        assert_eq!(text(serde_json::json!({ "type": "function", "description": "function f() { [native code] }" })), "function f() { [native code] }");
        // Nothing, and an error: as the console says it.
        assert_eq!(text(serde_json::json!({ "type": "object", "subtype": "null" })), "null");
        assert_eq!(text(serde_json::json!({ "type": "object", "subtype": "error", "description": "Error: inner", "preview": { "subtype": "error", "properties": [{ "name": "stack", "value": "Error: inner\\n    at f" }] } })), "Error: inner");
        assert_eq!(cut("กาำกาำ", 3), "กาำ…");
    }

    #[test]
    fn what_a_page_prints_and_asks_is_put_away_for_the_agent() {
        let mut page = trace();
        let call = serde_json::json!({ "type": "log", "args": [{ "type": "string", "value": "loaded" }, { "type": "number", "value": 3 }] });
        assert!(observe(&mut page, "Runtime.consoleAPICalled", &call).is_none());
        let thrown = serde_json::json!({ "exceptionDetails": { "text": "Uncaught", "url": "https://a.test/app.js", "lineNumber": 11, "exception": { "description": "TypeError: x is not a function\n    at f (app.js:12:5)" } } });
        observe(&mut page, "Runtime.exceptionThrown", &thrown);
        observe(&mut page, "Log.entryAdded", &serde_json::json!({ "entry": { "level": "error", "source": "network", "text": "Failed to load resource: 404", "url": "https://a.test/none.png" } }));
        // Only the main frame: a frame inside the page is not the page moving.
        observe(&mut page, "Page.frameNavigated", &serde_json::json!({ "frame": { "url": "https://a.test/ad", "parentId": "f1" } }));
        observe(&mut page, "Page.frameNavigated", &serde_json::json!({ "frame": { "url": "https://a.test/next" } }));
        let lines = lines_of(&page, 0).entries;
        assert_eq!(lines[0], "[log] loaded 3");
        assert!(lines[1].starts_with("[error] TypeError: x is not a function"));
        assert!(lines[1].ends_with("(https://a.test/app.js:12)"));
        assert_eq!(lines[2], "[error] [network] Failed to load resource: 404 (https://a.test/none.png)");
        assert_eq!(lines[3], "[page] → https://a.test/next");
        assert_eq!(lines.len(), 4);
    }

    #[test]
    fn the_requests_of_a_page_are_rows_that_its_events_fill_in() {
        let mut page = trace();
        let sent = serde_json::json!({
            "requestId": "r1", "type": "Fetch", "timestamp": 10.0,
            "request": { "method": "POST", "url": "https://a.test/api", "headers": { "Authorization": "Bearer secret", "Accept": "*/*" }, "hasPostData": true, "postData": "{\"password\":\"hunter2\",\"name\":\"ann\"}" },
        });
        let follow = observe(&mut page, "Network.requestWillBeSent", &sent);
        assert!(follow.is_none(), "the body was sent with the event");
        observe(&mut page, "Network.responseReceived", &serde_json::json!({ "requestId": "r1", "type": "Fetch", "response": { "status": 201, "mimeType": "application/json", "headers": { "Set-Cookie": "session=1", "Content-Type": "application/json" } } }));
        let follow = observe(&mut page, "Network.loadingFinished", &serde_json::json!({ "requestId": "r1", "timestamp": 10.25, "encodedDataLength": 321.0 })).unwrap();
        assert_eq!(follow.method, "Network.getResponseBody");
        assert_eq!(follow.row, 0);
        let rows = rows_of(&page, 0);
        assert_eq!(rows.next, 1);
        let row = &rows.entries[0];
        assert_eq!((row.method.as_str(), row.status, row.size, row.time_ms), ("POST", 201, 321.0, 250.0));
        assert_eq!(row.resource, "Fetch");
        assert_eq!(row.request_headers.as_ref().unwrap()["Authorization"], "[redacted]");
        assert_eq!(row.request_headers.as_ref().unwrap()["Accept"], "*/*");
        assert_eq!(row.response_headers.as_ref().unwrap()["Set-Cookie"], "[redacted]");
        // A secret in the body is masked, wherever the key comes in the object.
        let body: serde_json::Value = serde_json::from_str(row.request_body.as_deref().unwrap()).unwrap();
        assert_eq!(body, serde_json::json!({ "password": "[redacted]", "name": "ann" }));
        assert!(row.response_body.is_none(), "the body is asked of the page afterwards");
        // A body that was not sent with the event is asked of the page.
        let late = serde_json::json!({ "requestId": "r2", "timestamp": 11.0, "request": { "method": "POST", "url": "https://a.test/big", "headers": {}, "hasPostData": true } });
        let follow = observe(&mut page, "Network.requestWillBeSent", &late).unwrap();
        assert_eq!((follow.method, follow.row), ("Network.getRequestPostData", 1));
        // A redirect keeps its row, with the new place and the status it was sent on with.
        observe(&mut page, "Network.requestWillBeSent", &serde_json::json!({ "requestId": "r1", "request": { "url": "https://a.test/moved" }, "redirectResponse": { "status": 302 } }));
        observe(&mut page, "Network.loadingFailed", &serde_json::json!({ "requestId": "r2", "timestamp": 11.5 }));
        let rows = rows_of(&page, 0);
        assert_eq!(rows.entries[0].url, "https://a.test/moved");
        assert_eq!(rows.entries[0].status, 302);
        assert!(rows.entries[1].failed);
        assert_eq!(rows.entries[1].time_ms, 500.0);
        // A picture or a document is not asked for its body.
        observe(&mut page, "Network.requestWillBeSent", &serde_json::json!({ "requestId": "r3", "type": "Image", "request": { "method": "GET", "url": "https://a.test/a.png", "headers": {} } }));
        observe(&mut page, "Network.responseReceived", &serde_json::json!({ "requestId": "r3", "type": "Image", "response": { "status": 200, "mimeType": "image/png", "headers": {} } }));
        assert!(observe(&mut page, "Network.loadingFinished", &serde_json::json!({ "requestId": "r3", "timestamp": 12.0, "encodedDataLength": 99999.0 })).is_none());
        assert!(observe(&mut page, "Network.loadingFinished", &serde_json::json!({ "requestId": "unknown" })).is_none());
    }

    #[test]
    fn the_oldest_requests_are_let_go_and_the_cursor_says_how_many() {
        let mut page = trace();
        for number in 0..super::KEPT_REQUESTS + 5 {
            observe(&mut page, "Network.requestWillBeSent", &serde_json::json!({ "requestId": format!("r{number}"), "request": { "method": "GET", "url": format!("https://a.test/{number}"), "headers": {} } }));
        }
        let rows = rows_of(&page, 0);
        assert_eq!(rows.entries.len(), super::KEPT_REQUESTS);
        assert_eq!(rows.missed, 5);
        assert_eq!(rows.entries[0].url, "https://a.test/5");
        assert_eq!(rows.next, super::KEPT_REQUESTS + 5);
        // A row still kept is found by its request, after the others went: the 300th is the first
        // from the cursor that stands before it.
        observe(&mut page, "Network.responseReceived", &serde_json::json!({ "requestId": "r300", "response": { "status": 404, "mimeType": "text/html", "headers": {} } }));
        let rows = rows_of(&page, 300);
        assert_eq!((rows.entries.len(), rows.entries[0].url.as_str(), rows.entries[0].status), (5, "https://a.test/300", 404));
        observe(&mut page, "Network.responseReceived", &serde_json::json!({ "requestId": "r0", "response": { "status": 500, "mimeType": "", "headers": {} } }));
        assert!(rows_of(&page, 0).entries.iter().all(|row| row.status != 500), "a row that was let go is not brought back");
    }

    #[test]
    fn the_dialogs_of_a_page_are_answered_for_the_agent_and_said_of_in_its_console() {
        // As the engine closes each one as asked.
        let asked = |page: &mut Trace, kind: i32, message: &str| {
            let decided = answer_dialog(page, kind, message);
            if kind != 3 {
                dialog_closed(page, kind, decided.clone(), Ok(()));
            }
            decided
        };
        let mut page = trace();
        // Without a word from the agent: an alert is acknowledged, a confirm or a prompt dismissed.
        assert_eq!(asked(&mut page, ALERT, "Saved"), (true, String::new()));
        assert_eq!(asked(&mut page, 1, "Delete?"), (false, String::new()));
        assert_eq!(asked(&mut page, 2, "Your name?"), (false, String::new()));
        // A page asking to be left is left, and nothing is said of it.
        assert_eq!(asked(&mut page, 3, ""), (true, String::new()));
        // As the agent asked: the next one only, unless it is for all of them.
        page.answers.push_back(Answer { accept: true, text: String::new(), all: false });
        assert_eq!(asked(&mut page, 1, "Delete?"), (true, String::new()));
        assert_eq!(asked(&mut page, 1, "Really?"), (false, String::new()));
        page.answers.push_back(Answer { accept: true, text: "Ann".to_owned(), all: true });
        assert_eq!(asked(&mut page, 2, "Your name?"), (true, "Ann".to_owned()));
        assert_eq!(asked(&mut page, 2, "Again?"), (true, "Ann".to_owned()));
        let lines = lines_of(&page, 0).entries;
        assert_eq!(
            lines,
            [
                "[dialog] alert: Saved",
                "[dialog] → OK",
                "[dialog] confirm: Delete?",
                "[dialog] → dismissed",
                "[dialog] prompt: Your name?",
                "[dialog] → dismissed",
                "[dialog] confirm: Delete?",
                "[dialog] → OK",
                "[dialog] confirm: Really?",
                "[dialog] → dismissed",
                "[dialog] prompt: Your name?",
                "[dialog] → answered \"Ann\"",
                "[dialog] prompt: Again?",
                "[dialog] → answered \"Ann\"",
            ]
        );
        // A dialog the engine would not close is said so: what was asked is not what came of it.
        let decided = answer_dialog(&mut page, 1, "Leave?");
        dialog_closed(&mut page, 1, decided, Err("No dialog is showing".to_owned()));
        assert_eq!(lines_of(&page, lines.len()).entries, ["[dialog] confirm: Leave?", "[dialog] → not closed: No dialog is showing"]);
    }

    #[test]
    fn input_is_played_with_the_calls_the_engine_knows() {
        let (method, call) = event_call(&event(r#"[{"t":"down","x":10.0,"y":20.0}]"#)[0]);
        assert_eq!(method, "Input.dispatchMouseEvent");
        assert_eq!(call, serde_json::json!({ "type": "mousePressed", "x": 10.0, "y": 20.0, "button": "left", "clickCount": 1, "modifiers": 0 }));
        let (method, call) = event_call(&event(r#"[{"t":"wheel","x":1.0,"y":2.0,"dy":600.0,"dx":0.0}]"#)[0]);
        assert_eq!(method, "Input.dispatchMouseEvent");
        assert_eq!(call["type"], "mouseWheel");
        assert_eq!(call["deltaY"], 600.0);
        assert_eq!(call["button"], "left");
        let (method, call) = event_call(&event(r#"[{"t":"move","x":1.0,"y":2.0,"button":"none"}]"#)[0]);
        assert_eq!((method, call["type"].as_str(), call["button"].as_str()), ("Input.dispatchMouseEvent", Some("mouseMoved"), Some("none")));
        let (method, call) = event_call(&event(r#"[{"t":"keydown","key":"Enter","code":"Enter","vk":13,"text":"\r"},{"t":"keyup","key":"Enter","code":"Enter","vk":13}]"#)[0]);
        assert_eq!(method, "Input.dispatchKeyEvent");
        assert_eq!(call, serde_json::json!({ "type": "keyDown", "modifiers": 0, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13, "text": "\r", "unmodifiedText": "\r" }));
        let (_, call) = event_call(&event(r#"[{"t":"keyup","key":"Enter","code":"Enter","vk":13}]"#)[0]);
        assert_eq!(call, serde_json::json!({ "type": "keyUp", "modifiers": 0, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, "nativeVirtualKeyCode": 13 }));
        // A key with nothing to type is a raw key: it rings no bell of an unknown character.
        let (_, call) = event_call(&event(r#"[{"t":"keydown","key":"ArrowDown","code":"ArrowDown","vk":40}]"#)[0]);
        assert_eq!(call["type"], "rawKeyDown");
        let (method, call) = event_call(&event(r#"[{"t":"text","text":"สวัสดี"}]"#)[0]);
        assert_eq!((method, call["text"].as_str()), ("Input.insertText", Some("สวัสดี")));
    }

    #[test]
    fn a_picture_of_a_page_is_asked_as_its_options_say() {
        let (method, call) = picture_of(None, None).unwrap();
        assert_eq!(method, "Page.captureScreenshot");
        assert_eq!(call, serde_json::json!({ "format": "png", "captureBeyondViewport": true }));
        let (_, call) = picture_of(Some(r#"{"fullPage":true}"#), Some((1280.0, 4200.0))).unwrap();
        assert_eq!(call["clip"], serde_json::json!({ "x": 0.0, "y": 0.0, "width": 1280.0, "height": 4200.0, "scale": 1.0 }));
        assert!(picture_of(Some(r#"{"fullPage":true}"#), None).is_err());
        let (_, call) = picture_of(Some(r#"{"clip":{"x":1,"y":2,"w":30,"h":40}}"#), None).unwrap();
        assert_eq!(call["clip"], serde_json::json!({ "x": 1.0, "y": 2.0, "width": 30.0, "height": 40.0, "scale": 1.0 }));
        assert!(picture_of(Some(r#"{"clip":{"w":0,"h":40}}"#), None).is_err());
        let (_, call) = picture_of(Some(r#"{"format":"jpeg","quality":60}"#), None).unwrap();
        assert_eq!((call["format"].as_str(), call["quality"].as_i64()), (Some("jpeg"), Some(60)));
        assert!(picture_of(Some(r#"{"nope":1}"#), None).is_err(), "what is not known is said, not dropped");
        assert!(picture_of(Some("not json"), None).is_err());
        let kept: VecDeque<i32> = [1, 2, 3].into_iter().collect();
        assert_eq!(since(&kept, 10, 0), (vec![1, 2, 3], 13, 10));
        assert_eq!(since(&kept, 10, 12), (vec![3], 13, 0));
    }
}
