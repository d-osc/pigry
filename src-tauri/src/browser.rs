//! In-app browser pages: native child webviews positioned inside a window of the app (Tauri
//! multiwebview, behind the `unstable` feature), so that sites render in a real browser engine
//! and not in an iframe. The Browser application opens one page per webview and lays it over
//! its own page area; a page reports what goes on in it to the window it belongs to.

use std::collections::{HashMap, HashSet};
use std::sync::{LazyLock, Mutex};

use serde::Serialize;
use tauri::{
    webview::{Color, DownloadEvent, NewWindowResponse, PageLoadEvent},
    Emitter, LogicalPosition, LogicalSize, Manager, Position, Rect, Size, WebviewUrl, WebviewBuilder,
};

/// Told to the window a page belongs to.
pub const EVENT: &str = "browser-event";

/// The scheme of the address a page opens to ask its host for something,
/// `pigry-browser://<action>/<n>?d=<data>`. The window it asks for is refused and never shown.
const ACTION_SCHEME: &str = "pigry-browser";

pub(crate) fn label_for(id: &str) -> String {
    format!("browser-{id}")
}

/// Last known bounds of every page webview. The window's Moved event re-applies them — WebView2
/// controllers track an interactive window drag late, so the webviews visibly trail behind the
/// moving window without this nudge.
static WEBVIEW_BOUNDS: LazyLock<Mutex<HashMap<String, Rect>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// The window every page webview belongs to, by webview label: where its events go.
static HOSTS: LazyLock<Mutex<HashMap<String, String>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn remember_bounds(label: &str, bounds: Rect) {
    WEBVIEW_BOUNDS
        .lock()
        .expect("browser bounds poisoned")
        .insert(label.to_string(), bounds);
}

fn remember_host(label: &str, window: &str) {
    HOSTS
        .lock()
        .expect("browser hosts poisoned")
        .insert(label.to_string(), window.to_string());
}

/// Re-applies the stored bounds to every page webview (throttled by the caller) — called while
/// a window is being dragged.
pub fn reposition_all(app: &tauri::AppHandle) {
    let map = WEBVIEW_BOUNDS.lock().expect("browser bounds poisoned").clone();
    for (label, bounds) in map {
        // A page shown aside for a picture stays where it is until it is put back.
        #[cfg(windows)]
        if ASIDE.lock().expect("browser pages poisoned").contains_key(&label) {
            continue;
        }
        if let Some(webview) = app.get_webview(&label) {
            let _ = webview.set_bounds(bounds);
        }
    }
}

/// Re-applies the stored child-webview bounds while `window` is being dragged, throttled to
/// ~30 fps. Attach it to every window that can host page webviews.
pub fn keep_webviews_attached(window: &tauri::Window) {
    let handle = window.app_handle().clone();
    let last_move = std::sync::Mutex::new(std::time::Instant::now() - std::time::Duration::from_secs(1));
    window.on_window_event(move |event| {
        if let tauri::WindowEvent::Moved(_) = event {
            let mut last = last_move.lock().expect("drag throttle poisoned");
            if last.elapsed() >= std::time::Duration::from_millis(33) {
                *last = std::time::Instant::now();
                reposition_all(&handle);
            }
        }
    });
}

/// What a page tells the window it belongs to.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum PageEvent {
    /// A document started or finished loading: `started` tells which.
    #[serde(rename = "load")]
    Load { id: String, started: bool, url: String },
    /// The document has another title.
    #[serde(rename = "title")]
    Title { id: String, title: String },
    /// The page asks for something: `open` a link that asked for a window of its own (its
    /// address), `open-bg` one to open behind the page in front, `popup` one a script asked for
    /// without the user — refused, and left to the window to say —, `url` — it moved inside its
    /// own history —, `key` — a shortcut of the host was pressed in it —, `search` for a text,
    /// `inspect`. And what it downloads: `download` — it asked for a file (its name) —,
    /// `downloaded` — a file arrived (where) —, `download-failed`.
    #[serde(rename = "action")]
    Action { id: String, action: String, data: String },
}

fn announce(app: &tauri::AppHandle, label: &str, event: PageEvent) {
    let host = HOSTS.lock().ok().and_then(|hosts| hosts.get(label).cloned());
    if let Some(host) = host {
        let _ = app.emit_to(host, EVENT, event);
    }
}

/// Runs in every page before its own scripts. A page is not given the bridge to the application
/// (it is someone else's site), so it asks through `window.open` of an action address, which the
/// backend refuses and reads. `open` is taken at once, before a page can replace it.
const PAGE_INIT: &str = r#"
(function () {
  if (window.__pigryBrowserPage) return;
  window.__pigryBrowserPage = true;
  var open = window.open;
  var seq = 0;
  function tell(action, data) {
    seq += 1;
    try {
      var asked = open.call(window, 'pigry-browser://' + action + '/' + seq + '?d=' + encodeURIComponent(data || ''), '_blank');
      if (asked) asked.close();
    } catch (error) {}
  }
  // What the application left in the page. The engine is given the application's scripts for a
  // page before the page can be had without them (own_scripts, below); when it made the page
  // before they were taken back, the bridge to the application and its `alert` and `confirm` are
  // in the page. Said at once: the application takes them back and loads the page again.
  if (window.isTauri || window.__TAURI_INTERNALS__) tell('scripts', '');

  // When the user's own hand last touched the page: a key, the mouse or the pen going down, or
  // a touch ending. The engine's own notion of it is not to be had here — it calls a page
  // activated as soon as it is made.
  var touched = 0;
  function touch(event) { if (event.isTrusted) touched = Date.now(); }
  window.addEventListener('pointerdown', touch, true);
  window.addEventListener('touchend', touch, true);
  window.addEventListener('keydown', touch, true);
  // Whether a click comes from the user's hand: the event is the engine's own, or the page was
  // touched within five seconds — as long as a browser lets a click open a window.
  function byHand(event) {
    return event.isTrusted || Boolean(touched && Date.now() - touched < 5000);
  }

  // A window of its own is asked of the application and never made by the engine: what the engine
  // would make is not the application's to show as a page. Asked with the hand of the user behind
  // it, it opens; by a script alone it is refused, and told of, as a browser blocks a popup — the
  // user decides. One touch opens one.
  window.open = function (url) {
    // What the page asked for, as an address of its own: it may be relative to the page.
    var target = String(url || '');
    if (target) {
      try { target = new URL(target, location.href).href; } catch (error) {}
    }
    var opened = Boolean(touched && Date.now() - touched < 5000);
    if (opened) touched = 0;
    tell(opened ? 'open' : 'popup', target);
    return null;
  };

  // Where the page is, also when it moves inside its own history — and how it moved, which
  // only the page can know: a step it took, the step it stands on given another address, or a
  // step beside the one it stood on (a frame of it is not the page).
  var href = location.href;
  function moved(how) {
    if (window.top !== window || location.href === href) return;
    href = location.href;
    tell('url', JSON.stringify([href, how]));
  }
  ['pushState', 'replaceState'].forEach(function (name) {
    var original = history[name];
    if (typeof original !== 'function') return;
    history[name] = function () {
      var result = original.apply(this, arguments);
      moved(name === 'pushState' ? 'push' : 'replace');
      return result;
    };
  });
  window.addEventListener('popstate', function () { moved('move'); });
  window.addEventListener('hashchange', function () { moved('move'); });

  // The shortcuts of the host, which belong to its window and not to the page.
  document.addEventListener('keydown', function (event) {
    // Back and forward with Alt+the arrows, as in a browser (AltGr is Ctrl+Alt, and stays the page's).
    if (!event.defaultPrevented && event.altKey && !event.ctrlKey && !event.shiftKey && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      if (event.key === 'ArrowLeft') history.back(); else history.forward();
      return;
    }
    if (event.defaultPrevented || event.altKey) return;
    var key = event.key;
    var letter = key.length === 1 ? key.toLowerCase() : key;
    var control = event.ctrlKey || event.metaKey;
    var shift = event.shiftKey;
    var digit = key >= '1' && key <= '9';
    var name = null;
    if (control && !shift && (letter === 't' || letter === 'w' || letter === 'l' || letter === 'k' || letter === 'd' || digit)) {
      name = 'ctrl+' + letter;
    } else if (control && shift && (key === 'Tab' || letter === 't')) {
      name = 'ctrl+shift+' + letter.toLowerCase();
    } else if (control && key === 'Tab') {
      name = 'ctrl+tab';
    } else if (!control && !shift && key === 'Escape') {
      // Left to the page as well: Escape closes what the page has open, and stops a loading page.
      tell('key', 'escape');
      return;
    }
    if (!name) return;
    event.preventDefault();
    tell('key', name);
  }, true);

  // A link that asks for a page of its own — by its target, by Ctrl or the middle button (a page
  // behind the one in front), by Shift (one in front) — is asked of the application the same way,
  // and never left to the engine. A link made for a window, clicked by a script with no hand
  // behind it, is refused, and told of. A file to download and what is not of the web are left
  // to the page and the engine. What the page itself does with the click it still does.
  function linkOf(target) {
    var element = target;
    while (element && element.nodeType === 1 && element !== document.documentElement) {
      if (element.tagName === 'A' && element.href) return element;
      element = element.parentNode;
    }
    return null;
  }
  function ask(event, action, address) {
    event.preventDefault();
    tell(action, address);
  }
  function behind(event) {
    var link = linkOf(event.target);
    if (!link || link.hasAttribute('download') || !/^https?:/i.test(link.href)) return;
    var target = link.target ? link.target.toLowerCase() : '';
    var own = Boolean(target) && target !== '_self';
    var button = event.button;
    if (!byHand(event)) {
      // Clicked by a script: a link of the page itself is left alone, one for a window is refused.
      if (own && button === 0) ask(event, 'popup', link.href);
      return;
    }
    // The right button is the menu's.
    if (button === 1) ask(event, 'open-bg', link.href);
    else if (button !== 0) return;
    else if (event.ctrlKey || event.metaKey) ask(event, event.shiftKey ? 'open' : 'open-bg', link.href);
    else if (event.shiftKey || own) ask(event, 'open', link.href);
  }
  document.addEventListener('click', behind, true);
  document.addEventListener('auxclick', behind, true);

  // The menu of the right button, unless the page brings one of its own or it is a field to type in.
  var menu = null;
  function closeMenu() {
    if (!menu) return;
    if (menu.parentNode) menu.parentNode.removeChild(menu);
    menu = null;
  }
  function outside(event) {
    if (menu && !menu.contains(event.target)) closeMenu();
  }
  function item(list, label, enabled, run) {
    var button = document.createElement('div');
    button.style.cssText = 'display:flex;align-items:center;gap:10px;padding:6px 14px;font:12px/1.4 system-ui,sans-serif;color:#e8eaf0;white-space:nowrap;user-select:none;overflow:hidden;text-overflow:ellipsis;' + (enabled ? 'cursor:pointer;' : 'opacity:.4;cursor:default;');
    button.textContent = label;
    if (enabled) {
      button.addEventListener('mouseenter', function () { button.style.background = 'rgba(255,255,255,.09)'; });
      button.addEventListener('mouseleave', function () { button.style.background = 'none'; });
      button.addEventListener('click', function (event) { event.stopPropagation(); closeMenu(); run(); });
    }
    list.appendChild(button);
  }
  function rule(list) {
    var line = document.createElement('div');
    line.style.cssText = 'height:1px;margin:4px 6px;background:#3a3f4b;';
    list.appendChild(line);
  }
  function copy(text) {
    // The clipboard of the engine when the page has it (a page that is not of the web has not).
    try {
      if (window.isSecureContext && navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).catch(function () { copyByTextarea(text); });
        return;
      }
    } catch (error) {}
    copyByTextarea(text);
  }
  function copyByTextarea(text) {
    var focused = document.activeElement;
    try {
      var area = document.createElement('textarea');
      area.value = text;
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.documentElement.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.parentNode.removeChild(area);
    } catch (error) {}
    // The focus of the page is where it was.
    try { if (focused && focused.focus) focused.focus({ preventScroll: true }); } catch (error) {}
  }
  function short(text) {
    return text.length > 24 ? text.slice(0, 24) + '\u2026' : text;
  }
  window.addEventListener('contextmenu', function (event) {
    if (event.defaultPrevented) return;
    if (event.target && event.target.closest && event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    event.preventDefault();
    closeMenu();
    menu = document.createElement('div');
    menu.style.cssText = 'position:fixed;z-index:2147483647;min-width:190px;max-width:' + Math.min(window.innerWidth - 8, 320) + 'px;padding:4px;background:#1c2028;border:1px solid #3a3f4b;border-radius:8px;box-shadow:0 12px 32px rgba(0,0,0,.55);left:0;top:0;user-select:none;box-sizing:border-box;';
    var link = linkOf(event.target);
    var image = event.target && event.target.tagName === 'IMG' ? event.target : null;
    var text = String(window.getSelection ? window.getSelection() : '');
    if (link) {
      // A link of the web opens in a tab of its own; what is not of the web is only copied.
      if (/^https?:/i.test(link.href)) item(menu, 'Open link in new tab', true, function () { tell('open-bg', link.href); });
      item(menu, 'Copy link address', true, function () { copy(link.href); });
      rule(menu);
    }
    if (image && /^https?:/i.test(image.src)) {
      item(menu, 'Open image in new tab', true, function () { tell('open-bg', image.src); });
      item(menu, 'Copy image address', true, function () { copy(image.src); });
      rule(menu);
    }
    if (text) {
      item(menu, 'Copy', true, function () { document.execCommand('copy'); });
      item(menu, 'Search for \u201C' + short(text) + '\u201D', true, function () { tell('search', text); });
      rule(menu);
    }
    item(menu, 'Back', history.length > 1, function () { history.back(); });
    item(menu, 'Forward', true, function () { history.forward(); });
    item(menu, 'Reload', true, function () { location.reload(); });
    rule(menu);
    item(menu, 'Select all', true, function () { document.execCommand('selectall'); });
    item(menu, 'Print\u2026', true, function () { window.print(); });
    rule(menu);
    item(menu, 'Copy page URL', true, function () { copy(location.href); });
    // Of development builds, which have developer tools to open (PAGE_DEVTOOLS says so).
    if (window.__pigryBrowserDevtools) item(menu, 'Inspect', true, function () { tell('inspect', ''); });
    (document.body || document.documentElement).appendChild(menu);
    // Pressed, the menu keeps the focus where it was: a field of the page does not lose it.
    menu.addEventListener('mousedown', function (event) { event.preventDefault(); });
    var box = menu.getBoundingClientRect();
    menu.style.left = Math.max(4, Math.min(event.clientX, window.innerWidth - box.width - 4)) + 'px';
    menu.style.top = Math.max(4, Math.min(event.clientY, window.innerHeight - box.height - 4)) + 'px';
    setTimeout(function () { document.addEventListener('mousedown', outside, true); }, 0);
    setTimeout(closeMenu, 20000);
  });
  // Only the window's own blur closes the menu: a field of the page losing the focus is not it.
  window.addEventListener('blur', function () { closeMenu(); });
  window.addEventListener('keydown', function (event) { if (event.key === 'Escape') closeMenu(); }, true);
  window.addEventListener('resize', closeMenu);
})();
"#;

/// Said to a page of a development build after PAGE_INIT: the developer tools can be asked for.
#[cfg(debug_assertions)]
const PAGE_DEVTOOLS: &str = "window.__pigryBrowserDevtools = true;";
/// Nothing in a release build, which has no developer tools to open.
#[cfg(not(debug_assertions))]
const PAGE_DEVTOOLS: &str = "";

fn rect(x: f64, y: f64, width: f64, height: f64) -> Rect {
    Rect {
        position: Position::Logical(LogicalPosition::new(x, y)),
        size: Size::Logical(LogicalSize::new(width, height)),
    }
}

fn parse_url(url: &str) -> Result<tauri::Url, String> {
    let trimmed = url.trim();
    let filled = if trimmed.contains("://") || trimmed.starts_with("about:") {
        trimmed.to_string()
    } else {
        format!("https://{trimmed}")
    };
    filled
        .parse::<tauri::Url>()
        .map_err(|e| format!("invalid url: {e}"))
}

/// What a page asked for with an action address: its name and the data it sent.
fn action_of(url: &tauri::Url) -> Option<(String, String)> {
    if url.scheme() != ACTION_SCHEME {
        return None;
    }
    let action = url.host_str()?.to_owned();
    let data = url
        .query()
        .and_then(|query| query.strip_prefix("d="))
        .map(percent_decode)
        .unwrap_or_default();
    Some((action, data))
}

/// What `encodeURIComponent` wrote: every `%XX` is one byte of UTF-8, the rest stays.
fn percent_decode(value: &str) -> String {
    let source = value.as_bytes();
    let mut bytes = Vec::with_capacity(source.len());
    let mut at = 0;
    while at < source.len() {
        let hex = || u8::from_str_radix(std::str::from_utf8(&source[at + 1..at + 3]).unwrap_or(""), 16).ok();
        if source[at] == b'%' && at + 2 < source.len() {
            if let Some(byte) = hex() {
                bytes.push(byte);
                at += 3;
                continue;
            }
        }
        bytes.push(source[at]);
        at += 1;
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

/// `#rrggbb`, as the page area is painted behind a page that is still loading; white when it
/// is not written that way.
fn color_of(color: Option<&str>) -> Color {
    let Some(color) = color.and_then(|color| color.strip_prefix('#')) else {
        return Color(255, 255, 255, 255);
    };
    let part = |from: usize| u8::from_str_radix(color.get(from..from + 2).unwrap_or(""), 16).unwrap_or(255);
    if color.len() == 6 {
        Color(part(0), part(2), part(4), 255)
    } else {
        Color(255, 255, 255, 255)
    }
}

/// Where the pages keep what sites store in them (cookies, what they save locally): a profile
/// of their own, so a site never shares storage with the application and clearing what the
/// pages keep touches nothing of the application's. Windows keeps it; elsewhere the pages use
/// the profile of the application.
#[cfg(windows)]
fn browser_profile(app: &tauri::AppHandle) -> Option<std::path::PathBuf> {
    app.path().app_local_data_dir().ok().map(|dir| dir.join("browser"))
}

pub(crate) fn webview_by_id(app: &tauri::AppHandle, id: &str) -> Result<tauri::Webview, String> {
    app.get_webview(&label_for(&id))
        .ok_or_else(|| format!("browser webview '{id}' not found"))
}

/// Windows: the pages made blank first (see `page_builder`), which have not begun a document of
/// their own address yet: what they load meanwhile is not said of.
#[cfg(windows)]
static FIRST: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Windows: the pages whose scripts are being taken back, by webview label.
#[cfg(windows)]
static TAKING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// Windows: what is done with a page once the scripts of the application are taken back from
/// its engine.
#[cfg(windows)]
#[derive(Debug)]
enum Then {
    /// Nothing: it is left as it is.
    Stay,
    /// It is loaded again: a document of it was made with them, and said so.
    Again,
    /// It is taken to its address: the page was made blank, so that its first document is its own
    /// — heard from the moment it is taken there when an agent opened it, so that nothing it asks
    /// for or prints while loading is missed.
    Go { address: String, hear: bool },
}

/// Windows: the engine's view of a page.
#[cfg(windows)]
type View = webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2;

/// Windows: the scripts of the application are taken back from the engine of the page `webview`
/// (see `own_of`), on the main thread — which is not waited for: `then` happens when the engine
/// has the page's scripts again. One taking at a time for a page; false when none was started.
#[cfg(windows)]
fn own_scripts(webview: &tauri::Webview, then: Then) -> bool {
    let label = webview.label().to_owned();
    if !TAKING.lock().expect("browser scripts poisoned").insert(label.clone()) {
        return false;
    }
    let (unasked, unheard, unsent) = (label.clone(), label.clone(), label.clone());
    // SAFETY: the engine is called on the main thread, as it must be.
    let sent = webview.with_webview(move |platform| {
        // The page's scripts are its own from now on.
        let done = move |then: Then, view: &View| settle(&label, then, Some(view));
        // SAFETY: as above.
        match unsafe { platform.controller().CoreWebView2() } {
            Ok(own) => match own_of(&own, then, Box::new(done)) {
                // Nothing was under the numbers tried: the page keeps what it has, and is not
                // loaded again for it — only taken to its address, when it was made blank for one.
                Some(then) => {
                    // Only a page made blank for an address is taken there; one is not loaded again.
                    let blank = matches!(then, Then::Go { .. });
                    settle(&unasked, then, blank.then_some(&own));
                }
                None => {}
            },
            Err(_) => settle(&unheard, Then::Stay, None),
        }
    });
    if sent.is_err() {
        // Not even asked.
        TAKING.lock().expect("browser scripts poisoned").remove(&unsent);
    }
    sent.is_ok()
}

/// Windows: what was asked of the page `label` is done — `view` is the engine's view of it, or
/// none when the engine could not be asked.
#[cfg(windows)]
fn settle(label: &str, then: Then, view: Option<&View>) {
    use windows_core::HSTRING;
    TAKING.lock().expect("browser scripts poisoned").remove(label);
    match (then, view) {
        (Then::Again, Some(view)) => {
            // SAFETY: as above.
            let _ = unsafe { view.Reload() };
        }
        (Then::Go { address, hear }, Some(view)) => {
            let own = view.clone();
            let go = move || {
                // SAFETY: as above.
                let _ = unsafe { own.Navigate(&HSTRING::from(address.as_str())) };
            };
            // An agent opened the page: it is heard first, and what it asks for while loading is kept.
            if hear {
                crate::browser_agent::engine::hear_made(view, label, go);
            } else {
                go();
            }
        }
        _ => {}
    }
}

/// Windows: wry gives the engine every script of the application for a page — in its frames too,
/// as the engine cannot be told the main frame only — and among them what the dialog plugin puts
/// in the place of `alert` and `confirm`: calls to the application, which a page is not given.
/// So a page's alerts did nothing and its confirms failed. The engine keeps the scripts under
/// numbers, in the order they were added, and gives them back by number: those of a page are
/// taken back once the engine made the page, and PAGE_INIT given again — each script is added
/// when the engine has the one before, and `then` is called on the main thread once they are all
/// in place. `then` is given back when there was nothing under the numbers tried, and `done` is
/// not called.
#[cfg(windows)]
fn own_of(view: &View, then: Then, done: Box<dyn FnOnce(Then, &View)>) -> Option<Then> {
    use webview2_com::AddScriptToExecuteOnDocumentCreatedCompletedHandler;
    use windows_core::HSTRING;
    // SAFETY: the engine is called on the main thread, as it must be.
    // SAFETY: the engine is called on the main thread, as it must be.
    let taken: usize = unsafe {
        (0..64)
            .map(|number| usize::from(view.RemoveScriptToExecuteOnDocumentCreated(&HSTRING::from(number.to_string())).is_ok()))
            .sum()
    };
    if taken == 0 {
        return Some(then);
    }
    let own = view.clone();
    let mut next: Box<dyn FnOnce()> = Box::new(move || done(then, &own));
    for script in [PAGE_INIT, PAGE_DEVTOOLS].into_iter().rev().filter(|script| !script.is_empty()) {
        let own = view.clone();
        let after = next;
        let handler = AddScriptToExecuteOnDocumentCreatedCompletedHandler::create(Box::new(move |_, _| {
            after();
            Ok(())
        }));
        next = Box::new(move || {
            // SAFETY: as above.
            let _ = unsafe { own.AddScriptToExecuteOnDocumentCreated(&HSTRING::from(script), &handler) };
        });
    }
    next();
    None
}

/// A page webview to be added to a window: on its own profile, with what a page tells its host
/// wired to the window it will belong to. Windows makes it blank and takes it to `url` afterwards
/// (see below), so the address is not the builder's there.
#[cfg_attr(windows, allow(unused_variables))]
fn page_builder(app: &tauri::AppHandle, id: &str, url: &str, background: Option<&str>) -> Result<WebviewBuilder<tauri::Wry>, String> {
    let label = label_for(id);
    // Windows: made blank — the application's scripts are taken back before the page's first
    // document (own_scripts, after the engine made it), and the page is taken to its address then.
    #[cfg(windows)]
    let first = "about:blank";
    #[cfg(not(windows))]
    let first = url;
    let mut builder = WebviewBuilder::new(label.clone(), WebviewUrl::External(parse_url(first)?))
        // Opaque background — WebView2's first composition can come out black otherwise.
        .background_color(color_of(background))
        .initialization_script(PAGE_INIT)
        .initialization_script(PAGE_DEVTOOLS)
        // A site takes what is dropped on it itself, and its shortcuts for the clipboard work.
        .disable_drag_drop_handler()
        .enable_clipboard_access()
        .zoom_hotkeys_enabled(true);
    #[cfg(windows)]
    if let Some(profile) = browser_profile(app) {
        builder = builder.data_directory(profile);
    }
    // Development: a DevTools port of the pages' own (the application's webview has 9222), so
    // that a test can drive a page as a user would. Never in a release build.
    #[cfg(debug_assertions)]
    if let Ok(port) = std::env::var("PIGRY_BROWSER_DEBUG_PORT") {
        builder = builder.additional_browser_args(&format!(
            "--remote-debugging-port={port} --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection"
        ));
    }
    let told = app.clone();
    let told_id = id.to_owned();
    let builder = builder
        .on_page_load(move |page, payload| {
            let label = page.label();
            #[cfg(windows)]
            {
                let mut first = FIRST.lock().expect("browser pages poisoned");
                if first.contains(label) {
                    if payload.url().as_str() == "about:blank" {
                        return;
                    }
                    first.remove(label);
                }
            }
            announce(
                &told,
                label,
                PageEvent::Load {
                    id: told_id.clone(),
                    started: matches!(payload.event(), PageLoadEvent::Started),
                    url: payload.url().to_string(),
                },
            );
        })
        .on_document_title_changed({
            let told = app.clone();
            let told_id = id.to_owned();
            move |page, title| announce(&told, page.label(), PageEvent::Title { id: told_id.clone(), title })
        });
    // A link that asks for a window of its own gets a page instead — and what a page asks
    // its host through an action address is read here and refused.
    let told_label = label.clone();
    let builder = builder.on_new_window({
        let told = app.clone();
        let told_id = id.to_owned();
        move |url, _features| {
            let (action, data) = action_of(&url).unwrap_or_else(|| ("open".to_owned(), url.to_string()));
            // The page was made before its scripts could be had without the application's: they
            // are taken back now that the page is there to be asked, and the page loaded again.
            if action == "scripts" {
                // Windows: the page was made before its scripts could be had without the
                // application's, and they are taken back now that the page is there to be asked
                // (the page is loaded again then). Elsewhere a page is never without them: the
                // application's scripts are its main frame's there, as they always were, and
                // nothing is asked of the window.
                #[cfg(windows)]
                if let Some(page) = told.get_webview(&told_label) {
                    own_scripts(&page, Then::Again);
                }
                return NewWindowResponse::Deny;
            }
            announce(&told, &told_label, PageEvent::Action { id: told_id.clone(), action, data });
            NewWindowResponse::Deny
        }
    });
    // What a page downloads goes where the engine puts it by default, and the window says so
    // itself: taking the request is what the engine shows of it.
    Ok(builder.on_download({
        let told = app.clone();
        let told_id = id.to_owned();
        move |_, event| {
            let (action, data) = match event {
                DownloadEvent::Requested { destination, .. } => ("download", destination.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()),
                DownloadEvent::Finished { path, success, .. } => (
                    if success { "downloaded" } else { "download-failed" },
                    path.as_ref().map(|path| path.to_string_lossy().into_owned()).unwrap_or_default(),
                ),
                _ => return true,
            };
            announce(&told, &label, PageEvent::Action { id: told_id.clone(), action: action.to_owned(), data });
            true
        }
    }))
}

/// Creates a page webview in the window that asks, over the given bounds — or brings the one
/// `id` already has back to those bounds. Shown, unless `visible` is false (a page opened
/// behind the one in front). An agent opened the page when `hear` is true: what it prints and
/// asks for is kept from its first document, and its dialogs are answered for the agent.
#[tauri::command]
#[cfg_attr(not(windows), allow(unused_variables))]
pub async fn browser_create(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    background: Option<String>,
    visible: Option<bool>,
    hear: Option<bool>,
) -> Result<(), String> {
    let label = label_for(&id);
    let bounds = rect(x, y, width, height);
    remember_bounds(&label, bounds);
    let window = webview.window_ref().clone();
    remember_host(&label, window.label());
    let show = |webview: &tauri::Webview| {
        if visible.unwrap_or(true) {
            webview.show().map_err(|e| e.to_string())
        } else {
            webview.hide().map_err(|e| e.to_string())
        }
    };
    if let Some(existing) = app.get_webview(&label) {
        existing.set_bounds(bounds).map_err(|e| e.to_string())?;
        return show(&existing);
    }
    let builder = page_builder(&app, &id, &url, background.as_deref())?;
    // Development only (PIGRY_BROWSER_DEBUG_PORT set): the pages' profile is made here, for the
    // first page. The browser engine appends WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS to what a
    // webview asks for itself, and the debugging port of the application's webview would win
    // over the pages' own — so it looks away while the profile is made.
    #[cfg(debug_assertions)]
    let looked_away = if std::env::var_os("PIGRY_BROWSER_DEBUG_PORT").is_some() {
        let arguments = std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
        // A test setting that variable runs nothing else of the application meanwhile.
        unsafe {
            std::env::remove_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS");
        }
        arguments
    } else {
        None
    };
    let webview = window
        .add_child(builder, LogicalPosition::new(x, y), LogicalSize::new(width, height))
        .map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        // The page was made blank: it is taken to its address once its scripts are its own.
        FIRST.lock().expect("browser pages poisoned").insert(label.clone());
        if !own_scripts(&webview, Then::Go { address: url.clone(), hear: hear.unwrap_or(false) }) {
            // Not even asked: the page is taken there as it is.
            FIRST.lock().expect("browser pages poisoned").remove(&label);
            webview.navigate(parse_url(&url)?).map_err(|e| e.to_string())?;
        }
    }
    // The engine not saying when the page's scripts are its own would leave the page blank: it is
    // taken to its address all the same after a while.
    #[cfg(windows)]
    {
        let (app, label, address) = (app.clone(), label.clone(), url.clone());
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(3));
            if FIRST.lock().expect("browser pages poisoned").remove(&label) {
                if let (Some(page), Ok(address)) = (app.get_webview(&label), parse_url(&address)) {
                    let _ = page.navigate(address);
                }
            }
        });
    }
    #[cfg(debug_assertions)]
    if let Some(arguments) = looked_away {
        unsafe {
            std::env::set_var("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", arguments);
        }
    }
    webview.set_bounds(bounds).map_err(|e| e.to_string())?;
    if visible == Some(false) {
        webview.hide().map_err(|e| e.to_string())?;
    } else {
        let _ = webview.set_focus();
    }

    // Windows/WebView2: the first composition can stay black until the controller is nudged —
    // re-apply the bounds shortly after it was made.
    {
        let app = app.clone();
        let label = label.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(150));
            if let Some(webview) = app.get_webview(&label) {
                let _ = webview.set_bounds(bounds);
            }
        });
    }
    Ok(())
}

/// Moves/resizes a page webview (called while its area changes).
#[tauri::command]
pub async fn browser_position(
    app: tauri::AppHandle,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let label = label_for(&id);
    let bounds = rect(x, y, width, height);
    remember_bounds(&label, bounds);
    // A page shown aside for a picture is put there when it is put back.
    #[cfg(windows)]
    if let Some(aside) = ASIDE.lock().expect("browser pages poisoned").get_mut(&label) {
        aside.0 = bounds;
        return Ok(());
    }
    let webview = webview_by_id(&app, &id)?;
    webview.set_bounds(bounds).map_err(|e| e.to_string())?;
    Ok(())
}

/// Shows or hides a page webview (another application tab is in front, something is drawn over it).
#[tauri::command]
pub async fn browser_set_visible(app: tauri::AppHandle, id: String, visible: bool) -> Result<(), String> {
    // A page shown aside for a picture is shown when it is put back, if that is asked of it then.
    #[cfg(windows)]
    if let Some(aside) = ASIDE.lock().expect("browser pages poisoned").get_mut(&label_for(&id)) {
        aside.1 = visible;
        return Ok(());
    }
    let webview = webview_by_id(&app, &id)?;
    if visible {
        webview.show().map_err(|e| e.to_string())?;
    } else {
        webview.hide().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Windows: the pages shown aside for a picture, by id: where they are to be put back, and
/// whether they were asked to be shown meanwhile.
#[cfg(windows)]
static ASIDE: LazyLock<Mutex<HashMap<String, (Rect, bool)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

/// Windows: shows the page `id` where its window does not show it — outside it — so that a
/// picture can be taken of a page that is not the one in front (the engine draws nothing for a
/// page that is hidden). Answers whether the page was hidden and is now shown aside; what is
/// asked of the page meanwhile (a place, to be shown) is done when it is put back (`hide_aside`).
#[cfg(windows)]
pub(crate) async fn show_aside(app: &tauri::AppHandle, id: &str) -> bool {
    let label = label_for(id);
    let put = WEBVIEW_BOUNDS.lock().expect("browser bounds poisoned").get(&label).copied();
    let (Some(webview), Some(put)) = (app.get_webview(&label), put) else { return false };
    let (sent, heard) = tokio::sync::oneshot::channel();
    // SAFETY: the engine is called on the main thread, as it must be.
    let asked = webview.with_webview(move |platform| {
        // SAFETY: as above.
        let aside = unsafe {
            let controller = platform.controller();
            let mut shown = windows_core::BOOL::default();
            let mut place: windows::Win32::Foundation::RECT = std::mem::zeroed();
            let hidden = controller.IsVisible(&mut shown).is_ok() && !shown.as_bool();
            if hidden && controller.Bounds(&mut place).is_ok() {
                // Its own width and more to the left of the window: nothing of it is in the window.
                let shift = 2 * (place.right - place.left) + 40;
                let outside = windows::Win32::Foundation::RECT { left: place.left - shift, top: place.top, right: place.right - shift, bottom: place.bottom };
                ASIDE.lock().expect("browser pages poisoned").insert(label.clone(), (put, false));
                let _ = controller.SetBounds(outside);
                let _ = controller.SetIsVisible(true);
            }
            hidden
        };
        let _ = sent.send(aside);
    });
    if asked.is_err() {
        return false;
    }
    tokio::time::timeout(std::time::Duration::from_secs(2), heard).await.ok().and_then(Result::ok).unwrap_or(false)
}

/// Windows: puts the page `id` back where it was, shown if it was asked to be meanwhile.
#[cfg(windows)]
pub(crate) fn hide_aside(app: &tauri::AppHandle, id: &str) {
    let label = label_for(id);
    let aside = ASIDE.lock().expect("browser pages poisoned").remove(&label);
    if let (Some((put, wanted)), Some(webview)) = (aside, app.get_webview(&label)) {
        let _ = webview.set_bounds(put);
        let _ = if wanted { webview.show() } else { webview.hide() };
    }
}

/// No page is hidden by its window elsewhere: there the pages are drawn in the window itself.
#[cfg(not(windows))]
pub(crate) async fn show_aside(_app: &tauri::AppHandle, _id: &str) -> bool {
    false
}

/// Nothing to put back elsewhere.
#[cfg(not(windows))]
pub(crate) fn hide_aside(_app: &tauri::AppHandle, _id: &str) {}

/// Loads another address in a page webview and gives it the focus.
#[tauri::command]
pub async fn browser_navigate(app: tauri::AppHandle, id: String, url: String) -> Result<(), String> {
    let webview = webview_by_id(&app, &id)?;
    let parsed = parse_url(&url)?;
    webview.navigate(parsed).map_err(|e| e.to_string())?;
    let _ = webview.set_focus();
    Ok(())
}

/// Stops a page loading — the document on its way, and what the one shown is still fetching.
#[tauri::command]
pub async fn browser_stop(app: tauri::AppHandle, id: String) -> Result<(), String> {
    let webview = webview_by_id(&app, &id)?;
    #[cfg(windows)]
    {
        // The engine's own stop: a document still on its way is not the page's to stop.
        webview
            .with_webview(|platform| {
                if let Ok(view) = unsafe { platform.controller().CoreWebView2() } {
                    let _ = unsafe { view.Stop() };
                }
            })
            .map_err(|e| e.to_string())?;
    }
    webview.eval("window.stop()").map_err(|e| e.to_string())
}

/// Destroys a page webview (its page or the window was closed).
#[tauri::command]
pub async fn browser_close(app: tauri::AppHandle, id: String) -> Result<(), String> {
    if let Some(webview) = app.get_webview(&label_for(&id)) {
        // A page closed while it was still blank is waited for no longer, and one closed while
        // it was shown aside for a picture is not put back.
        #[cfg(windows)]
        {
            FIRST.lock().expect("browser pages poisoned").remove(webview.label());
            ASIDE.lock().expect("browser pages poisoned").remove(webview.label());
        }
        webview.close().map_err(|e| e.to_string())?;
    }
    // What an agent kept of the page goes with it.
    crate::browser_agent::forget(&id);
    Ok(())
}

/// Evaluates JavaScript in a page webview — fire-and-forget (Tauri's eval carries no return
/// value): `history.back()`, `window.stop()`, a script an agent wants to run there.
#[tauri::command]
pub async fn browser_eval(app: tauri::AppHandle, id: String, js: String) -> Result<(), String> {
    let webview = webview_by_id(&app, &id)?;
    webview.eval(&js).map_err(|e| e.to_string())
}

/// What a page answered, from what the engine wrote of it — the value of the script as JSON. A
/// string of the page's own comes written as JSON inside that: it is answered as it was written.
fn answered(value: String) -> String {
    match serde_json::from_str::<serde_json::Value>(&value) {
        Ok(serde_json::Value::String(text)) => text,
        _ => value,
    }
}

/// Evaluates JavaScript in a page webview and answers what it comes back with, as JSON — or, when
/// the page answered a string of its own (`LANDED` writes JSON in it), that string itself.
#[tauri::command]
pub async fn browser_eval_read(app: tauri::AppHandle, id: String, js: String) -> Result<String, String> {
    let webview = webview_by_id(&app, &id)?;
    let (sent, received) = tokio::sync::oneshot::channel();
    let sent = Mutex::new(Some(sent));
    webview
        .eval_with_callback(js, move |value| {
            let value = answered(value);
            // The page may answer more than once; the first answer is the one waited for.
            if let Ok(mut slot) = sent.lock() {
                if let Some(sent) = slot.take() {
                    let _ = sent.send(value);
                }
            }
        })
        .map_err(|e| e.to_string())?;
    // The page answers on its main frame's script queue: one that navigates away while the script
    // waits may never answer, and the caller must not be left waiting for it.
    match tokio::time::timeout(std::time::Duration::from_secs(3), received).await {
        Ok(Ok(value)) => Ok(value),
        Ok(Err(_)) | Err(_) => Err("the page did not answer".to_owned()),
    }
}

/// Opens the developer tools of a page webview. False where this build has none (a release
/// build).
#[tauri::command]
pub async fn browser_inspect(app: tauri::AppHandle, id: String) -> Result<bool, String> {
    let webview = webview_by_id(&app, &id)?;
    #[cfg(debug_assertions)]
    {
        webview.open_devtools();
        Ok(true)
    }
    #[cfg(not(debug_assertions))]
    Ok(false)
}

/// Gives a page webview the focus (an address was just loaded in it).
#[tauri::command]
pub async fn browser_focus(app: tauri::AppHandle, id: String) -> Result<(), String> {
    webview_by_id(&app, &id)?.set_focus().map_err(|e| e.to_string())
}

/// Gives the focus back to the application from one of its pages.
#[tauri::command]
pub async fn browser_focus_host(webview: tauri::Webview) -> Result<(), String> {
    webview.set_focus().map_err(|e| e.to_string())
}

/// The webview made for a moment to clear what the pages keep when no page is open.
const SWEEP: &str = "sweep";

/// Clears what the pages keep of the sites that were opened in them (cookies, what they
/// saved): the page webview `id` does it for the profile they all share. Without a page (`id`
/// null), a hidden one is made in the window that asks, and closed once it has done it.
#[tauri::command]
pub async fn browser_clear_data(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    id: Option<String>,
) -> Result<(), String> {
    if let Some(id) = id {
        return webview_by_id(&app, &id)?.clear_all_browsing_data().map_err(|e| e.to_string());
    }
    if app.get_webview(&label_for(SWEEP)).is_some() {
        return Ok(());
    }
    let window = webview.window_ref().clone();
    let made = window
        .add_child(
            page_builder(&app, SWEEP, "about:blank", None)?,
            LogicalPosition::new(0.0, 0.0),
            LogicalSize::new(1.0, 1.0),
        )
        .map_err(|e| e.to_string())?;
    made.hide().map_err(|e| e.to_string())?;
    made.clear_all_browsing_data().map_err(|e| e.to_string())?;
    // The clearing is the browser process's own doing and is not waited for by the call above:
    // the webview keeps its profile alive for it for a moment.
    tokio::time::sleep(std::time::Duration::from_millis(2500)).await;
    let _ = made.close();
    Ok(())
}

/// Current address of a page webview.
#[tauri::command]
pub async fn browser_url(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let webview = webview_by_id(&app, &id)?;
    Ok(webview.url().map_err(|e| e.to_string())?.to_string())
}

/// Shows a file a page downloaded in the file manager of the system, the file selected.
#[tauri::command]
pub async fn browser_reveal(path: String) -> Result<(), String> {
    let file = std::path::PathBuf::from(&path);
    let name = file.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    #[cfg(windows)]
    let shown = {
        use crate::CommandNoWindow;
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer.exe").no_window().raw_arg(format!("/select,\"{}\"", file.display())).spawn()
    };
    #[cfg(target_os = "macos")]
    let shown = {
        use crate::CommandNoWindow;
        std::process::Command::new("open").args(["-R", &path]).no_window().spawn()
    };
    #[cfg(not(any(windows, target_os = "macos")))]
    let shown = {
        use crate::CommandNoWindow;
        std::process::Command::new("xdg-open").arg(file.parent().unwrap_or(std::path::Path::new("/"))).no_window().spawn()
    };
    shown.map(|_| ()).map_err(|e| format!("failed to show {name}: {e}"))
}

/// Destroys every page webview of the window that asks whose id is NOT in `keep`. A page of the
/// application that reloaded (development, F5) starts without its tab state: the webviews of the
/// page before would stay as orphans nobody closes or moves, above every element.
#[tauri::command]
pub async fn browser_prune(window: tauri::Window, keep: Vec<String>) -> Result<(), String> {
    let keep: Vec<String> = keep.iter().map(|id| label_for(id)).collect();
    for webview in window.webviews() {
        let label = webview.label().to_owned();
        if label.starts_with("browser-") && !keep.contains(&label) {
            let _ = webview.close();
            crate::browser_agent::forget_label(&label);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{action_of, answered, color_of, percent_decode};

    #[test]
    fn a_string_a_page_answers_comes_as_it_wrote_it_and_anything_else_as_the_engine_did() {
        assert_eq!(answered("\"[\\\"https://a.test/\\\",\\\"navigate\\\"]\"".to_owned()), "[\"https://a.test/\",\"navigate\"]");
        assert_eq!(answered("\"plain\"".to_owned()), "plain");
        assert_eq!(answered("42".to_owned()), "42");
        assert_eq!(answered("null".to_owned()), "null");
        assert_eq!(answered("{\"a\":1}".to_owned()), "{\"a\":1}");
        assert_eq!(answered("not json".to_owned()), "not json");
    }

    #[test]
    fn an_action_address_names_what_a_page_asked_for_and_what_it_sent() {
        let asked = action_of(&"pigry-browser://open/3?d=https%3A%2F%2Fexample.com%2Fa%3Fb%3Dc".parse().unwrap()).unwrap();
        assert_eq!(asked, ("open".to_owned(), "https://example.com/a?b=c".to_owned()));
        let key = action_of(&"pigry-browser://key/1?d=ctrl%2Bshift%2Btab".parse().unwrap()).unwrap();
        assert_eq!(key.0, "key");
        assert_eq!(key.1, "ctrl+shift+tab");
        // A page that wants a window is not an action: it is a link.
        assert!(action_of(&"https://example.com/".parse().unwrap()).is_none());
        // How a page says it moved inside its own history: the address and the way, as JSON.
        let moved = action_of(&"pigry-browser://url/13?d=%5B%22http%3A%2F%2F127.0.0.1%3A4317%2Fseen-1%22%2C%22push%22%5D".parse().unwrap()).unwrap();
        assert_eq!(moved, ("url".to_owned(), "[\"http://127.0.0.1:4317/seen-1\",\"push\"]".to_owned()));
        // As the engine writes it back, brackets and quotes in the query not encoded.
        let raw: Result<tauri::Url, _> = "pigry-browser://url/13?d=[\"http%3A%2F%2F127.0.0.1%3A4317%2Fseen-1\",\"push\"]".parse();
        let raw = action_of(&raw.unwrap()).unwrap();
        assert_eq!(raw, moved);
    }

    #[test]
    fn what_a_page_sends_is_decoded_as_utf8_and_left_alone_when_malformed() {
        assert_eq!(percent_decode("https%3A%2F%2Fexample.com%2Fa%3Fb%3Dc"), "https://example.com/a?b=c");
        assert_eq!(percent_decode("%E0%B8%81%E0%B8%B2%E0%B8%B3"), "กาำ");
        assert_eq!(percent_decode("a+b%20c"), "a+b c");
        // `%25` is the percent sign itself; what is not an escape is left as it came.
        assert_eq!(percent_decode("100%25%zz%"), "100%%zz%");
        assert_eq!(percent_decode(""), "");
    }

    #[test]
    fn the_color_behind_a_loading_page_is_white_unless_written_as_rgb() {
        assert_eq!(color_of(Some("#1c2028")), tauri::webview::Color(28, 32, 40, 255));
        assert_eq!(color_of(Some("1c2028")), tauri::webview::Color(255, 255, 255, 255));
        assert_eq!(color_of(None), tauri::webview::Color(255, 255, 255, 255));
    }
}
