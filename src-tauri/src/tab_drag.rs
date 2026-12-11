//! A tab dragged from one window to another. Once a tab is outside its strip the backend follows
//! the pointer while the button is held and tells every window where it is, so each strip can show
//! where the tab would land. Where the button is let go decides what becomes of the tab: the window
//! under the pointer takes it, a place over no window of the app opens one, and the strip the tab
//! came from keeps it.
//!
//! The window that takes a tab answers for it, and only then does the window it came from let it
//! go — a drag that comes to nothing anywhere never loses a tab.
//!
//! The pointer can be followed on Windows only. Elsewhere `begin_tab_drag` declines, and the
//! window the drag started in opens a new window when the button is let go, as it always did.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{Emitter, Manager};

use crate::tabs;

/// The pointer moved: once per window, in that window's own pixels.
pub const EVENT_MOVE: &str = "tab-drag-move";
/// To the window a dragged tab came from: the button was let go.
pub const EVENT_RELEASE: &str = "tab-drag-release";
/// To the window under the pointer: it is asked to take the tab.
pub const EVENT_DROPPED: &str = "tab-dropped";
/// To the window a dragged tab came from: another window took it.
pub const EVENT_TAKEN: &str = "tab-drag-taken";
/// To every window: nothing is dragged any more.
pub const EVENT_END: &str = "tab-drag-end";

/// How often the pointer is read while a tab is dragged.
const TICK: Duration = Duration::from_millis(30);
/// How long the window under the pointer has to say whether it takes the tab before the drag
/// ends on its own.
const TARGET_TIMEOUT: Duration = Duration::from_secs(5);
/// The same for the window the tab came from, which may first ask about unsaved files.
const SOURCE_TIMEOUT: Duration = Duration::from_secs(60);

const STATE_ERROR: &str = "The tab being dragged cannot be tracked.";
const UNSUPPORTED: &str = "Dragging a tab to another window is not supported on this platform.";

/// The pointer for one window: in its content, in that window's logical pixels — or not over it.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Move {
    x: f64,
    y: f64,
    inside: bool,
    /// Where the pointer holds the tab, from the tab's top-left corner.
    grab_x: f64,
    grab_y: f64,
    /// The tab, as a detached window's `tab=` value.
    payload: String,
}

/// The button was let go, told to the window the tab came from.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Release {
    /// The window under the pointer: another one, or the one the tab came from. None over every
    /// other program and the desktop.
    target: Option<String>,
    /// The pointer is over the window the tab came from.
    own: bool,
}

#[derive(Clone, Serialize)]
struct Dropped {
    payload: String,
}

/// A window's place on the screen while a tab is dragged: its content's top-left corner and
/// size in physical pixels, and its scale factor.
#[derive(Clone)]
struct Placed {
    label: String,
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    scale: f64,
}

/// Who is still to answer for a tab whose drag ended.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Waiting {
    /// The window the tab came from says what becomes of it.
    Source,
    /// The window under the pointer says whether it takes the tab.
    Target,
}

struct Flight {
    payload: String,
    /// Where the pointer holds the tab, from the tab's top-left corner, in logical pixels.
    grab: (f64, f64),
    /// The window the tab came from, and its scale factor.
    source: String,
    scale: f64,
    /// The pointer in physical pixels.
    cursor: (i32, i32),
    windows: Vec<Placed>,
    /// The button was let go: the window under the pointer, and who is still to answer since when.
    waiting: Option<(Option<String>, Waiting, Instant)>,
}

static FLIGHT: Mutex<Option<Flight>> = Mutex::new(None);

/// Whether the backend can follow the pointer outside every window.
fn tracked() -> bool {
    cfg!(windows)
}

/// The pointer relative to the top-left of a window's content, in that window's logical pixels.
/// None when the pointer is not over the window.
fn relative(cursor: (i32, i32), window: &Placed) -> Option<(f64, f64)> {
    let dx = cursor.0 - window.x;
    let dy = cursor.1 - window.y;
    if dx < 0 || dy < 0 || dx >= window.width || dy >= window.height || !(window.scale > 0.0) {
        return None;
    }
    Some((f64::from(dx) / window.scale, f64::from(dy) / window.scale))
}

/// Tells every window where the pointer is.
fn publish(app: &tauri::AppHandle, flight: &Flight) {
    for window in &flight.windows {
        let (x, y, inside) = match relative(flight.cursor, window) {
            Some((x, y)) => (x, y, true),
            None => (0.0, 0.0, false),
        };
        let _ = app.emit_to(
            window.label.as_str(),
            EVENT_MOVE,
            Move {
                x,
                y,
                inside,
                grab_x: flight.grab.0,
                grab_y: flight.grab.1,
                payload: flight.payload.clone(),
            },
        );
    }
}

fn places(app: &tauri::AppHandle) -> Vec<Placed> {
    app.webview_windows()
        .into_iter()
        .filter_map(|(label, window)| {
            let origin = window.inner_position().ok()?;
            let size = window.inner_size().ok()?;
            Some(Placed {
                label,
                x: origin.x,
                y: origin.y,
                width: size.width as i32,
                height: size.height as i32,
                scale: window.scale_factor().ok()?,
            })
        })
        .collect()
}

/// Ends the drag for every window. The tab stays wherever it is.
fn end(app: &tauri::AppHandle) -> Result<(), String> {
    FLIGHT.lock().map_err(|_| STATE_ERROR.to_string())?.take();
    let _ = app.emit(EVENT_END, ());
    Ok(())
}

enum Step {
    Going,
    Waiting,
    Over,
}

fn tick(app: &tauri::AppHandle) -> Step {
    // Nothing can be followed this time round; the next reading may work.
    let Some((cursor, held)) = pointer() else {
        return Step::Going;
    };
    let mut guard = match FLIGHT.lock() {
        Ok(guard) => guard,
        Err(_) => return Step::Over,
    };
    let expired = {
        let Some(flight) = guard.as_mut() else {
            return Step::Over;
        };
        match &flight.waiting {
            Some((_, waiting, since)) => {
                let limit = match waiting {
                    Waiting::Source => SOURCE_TIMEOUT,
                    Waiting::Target => TARGET_TIMEOUT,
                };
                if since.elapsed() < limit {
                    return Step::Waiting;
                }
                true
            }
            None => false,
        }
    };
    if expired {
        // Nobody answered in time: the drag ends, and the tab stays where it is.
        guard.take();
        let _ = app.emit(EVENT_END, ());
        return Step::Over;
    }
    let flight = guard.as_mut().expect("the drag is still going on");
    flight.cursor = cursor;
    publish(app, flight);
    if !held {
        let target = window_at(app, cursor);
        let own = target.as_deref() == Some(flight.source.as_str());
        let _ = app.emit_to(
            flight.source.as_str(),
            EVENT_RELEASE,
            Release { target: target.clone(), own },
        );
        flight.waiting = Some((target, Waiting::Source, Instant::now()));
    }
    Step::Going
}

/// Reads the pointer until the drag is over.
fn follow(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(TICK).await;
            if matches!(tick(&app), Step::Over) {
                return;
            }
        }
    });
}

/// A window for the dragged tab, with the tab's corner where the pointer holds it.
fn open_window(app: &tauri::AppHandle, flight: &Flight) -> Result<String, String> {
    let scale = if flight.scale > 0.0 { flight.scale } else { 1.0 };
    let x = f64::from(flight.cursor.0) / scale - flight.grab.0;
    let y = f64::from(flight.cursor.1) / scale - flight.grab.1;
    tabs::create_window(app, &flight.payload, Some(x), Some(y), None, None)
}

/// The window starts dragging its tab `payload` out of its strip: the backend follows the pointer
/// until the button is let go.
#[tauri::command]
pub fn begin_tab_drag(
    window: tauri::WebviewWindow,
    payload: String,
    grab_x: f64,
    grab_y: f64,
) -> Result<(), String> {
    if !tracked() {
        return Err(UNSUPPORTED.to_string());
    }
    tabs::check_payload(&payload)?;
    let app = window.app_handle().clone();
    let mut guard = FLIGHT.lock().map_err(|_| STATE_ERROR.to_string())?;
    if guard.is_some() {
        return Err("Another tab is already being dragged.".to_string());
    }
    *guard = Some(Flight {
        payload,
        grab: (grab_x, grab_y),
        source: window.label().to_owned(),
        scale: window.scale_factor().unwrap_or(1.0),
        cursor: (0, 0),
        windows: places(&app),
        waiting: None,
    });
    drop(guard);
    follow(app);
    Ok(())
}

/// The window a dragged tab came from says what became of it once the button was let go:
/// `cancel` — it stays in its window; `merge` — the window under the pointer is asked to take
/// it; `window` — it gets a window of its own where it was let go.
#[tauri::command]
pub async fn resolve_tab_drag(app: tauri::AppHandle, outcome: String) -> Result<(), String> {
    let over = {
        let mut guard = FLIGHT.lock().map_err(|_| STATE_ERROR.to_string())?;
        let flight = guard.as_mut().ok_or("No tab is being dragged.")?;
        match outcome.as_str() {
            "cancel" => Ok(true),
            "merge" => {
                let target = flight
                    .waiting
                    .as_ref()
                    .and_then(|(target, _, _)| target.clone())
                    .ok_or("The tab was let go over no window of this app.")?;
                app.emit_to(
                    target.as_str(),
                    EVENT_DROPPED,
                    Dropped { payload: flight.payload.clone() },
                )
                .map_err(|error| error.to_string())?;
                flight.waiting = Some((Some(target), Waiting::Target, Instant::now()));
                Ok(false)
            }
            "window" => open_window(&app, flight).map(|_| true),
            other => return Err(format!("Unknown outcome for a dragged tab: {other}.")),
        }
    };
    // Whatever went wrong, the drag is over once the answer is given: nothing stays half-done,
    // and the tab is where it was.
    match over {
        Ok(true) => end(&app),
        Ok(false) => Ok(()),
        Err(error) => {
            let _ = end(&app);
            Err(error)
        }
    }
}

/// The window a tab was let go over says whether it took the tab. When it did, the window the tab
/// came from lets it go; when it did not, the tab simply stays there.
#[tauri::command]
pub fn answer_tab_drop(window: tauri::WebviewWindow, accepted: bool) -> Result<(), String> {
    let app = window.app_handle().clone();
    let source = {
        let mut guard = FLIGHT.lock().map_err(|_| STATE_ERROR.to_string())?;
        let flight = guard.as_mut().ok_or("No tab is being dragged.")?;
        let asked = matches!(
            &flight.waiting,
            Some((Some(target), Waiting::Target, _)) if target == window.label()
        );
        if !asked {
            return Err("The tab was not let go over this window.".to_string());
        }
        if !accepted {
            guard.take();
            None
        } else {
            Some(flight.source.clone())
        }
    };
    if let Some(source) = source {
        let _ = app.emit_to(source.as_str(), EVENT_TAKEN, ());
    }
    end(&app)
}

// ---- Reading the pointer and finding the window under it -------------------

/// The pointer in physical pixels, and whether the main button is held.
#[cfg(windows)]
fn pointer() -> Option<((i32, i32), bool)> {
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos;

    let mut point = POINT { x: 0, y: 0 };
    // SAFETY: `point` is a valid, writable POINT; the function only writes to it.
    if unsafe { GetCursorPos(&mut point) } == 0 {
        return None;
    }
    // SAFETY: reads the state of one virtual key; safe from any thread.
    let held = unsafe { GetAsyncKeyState(i32::from(VK_LBUTTON)) } as u16 & 0x8000 != 0;
    Some(((point.x, point.y), held))
}

#[cfg(not(windows))]
fn pointer() -> Option<((i32, i32), bool)> {
    None
}

/// The app's window whose content is under the pointer, physical pixels.
#[cfg(windows)]
fn window_at(app: &tauri::AppHandle, cursor: (i32, i32)) -> Option<String> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    use windows_sys::Win32::Foundation::POINT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, GA_ROOT, WindowFromPoint};

    // SAFETY: reads which window is under a point; touches nothing else.
    let hit = unsafe { WindowFromPoint(POINT { x: cursor.0, y: cursor.1 }) };
    if hit.is_null() {
        return None;
    }
    // SAFETY: `hit` is a window handle the system just returned.
    let root = unsafe { GetAncestor(hit, GA_ROOT) };
    if root.is_null() {
        return None;
    }
    app.webview_windows()
        .into_iter()
        .find(|(_, window)| {
            matches!(
                window.window_handle().map(|handle| handle.as_raw()),
                Ok(RawWindowHandle::Win32(native)) if native.hwnd.get() == root as isize
            )
        })
        .map(|(label, _)| label)
}

#[cfg(not(windows))]
fn window_at(_app: &tauri::AppHandle, _cursor: (i32, i32)) -> Option<String> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn placed(label: &str, x: i32, y: i32, width: i32, height: i32, scale: f64) -> Placed {
        Placed { label: label.to_owned(), x, y, width, height, scale }
    }

    #[test]
    fn the_pointer_is_read_in_the_pixels_of_the_window_it_is_over() {
        let window = placed("main", 1000, 500, 1600, 1000, 1.5);
        // Inside: from the content's top-left, in logical pixels.
        assert_eq!(relative((1000, 500), &window), Some((0.0, 0.0)));
        assert_eq!(relative((2500, 1250), &window), Some((1000.0, 500.0)));
        // The last pixel inside, and the first outside.
        assert_eq!(relative((2599, 1499), &window), Some((1066.0, 666.0)));
        assert_eq!(relative((2600, 500), &window), None);
        assert_eq!(relative((1000, 1500), &window), None);
        assert_eq!(relative((999, 500), &window), None);
        assert_eq!(relative((1000, 499), &window), None);
    }

    #[test]
    fn a_window_nobody_can_measure_is_nowhere() {
        assert_eq!(relative((10, 10), &placed("main", 0, 0, 100, 100, 0.0)), None);
    }

    #[test]
    fn events_are_named_for_every_window() {
        let flight = Flight {
            payload: "%7B%22newtab%22%3Atrue%7D".to_owned(),
            grab: (12.0, 9.0),
            source: "main".to_owned(),
            scale: 1.0,
            cursor: (150, 40),
            windows: vec![placed("main", 0, 0, 800, 600, 2.0), placed("tab-1", 900, 0, 400, 300, 1.0)],
            waiting: None,
        };
        let inside = Move { x: 75.0, y: 20.0, inside: true, grab_x: 12.0, grab_y: 9.0, payload: flight.payload.clone() };
        let outside = Move { x: 0.0, y: 0.0, inside: false, grab_x: 12.0, grab_y: 9.0, payload: flight.payload.clone() };
        let json = |value: &Move| serde_json::to_string(value).unwrap();
        assert!(json(&inside).contains("\"grabX\":12.0,\"grabY\":9.0"));
        assert!(json(&inside).contains("%7B%22newtab%22%3Atrue%7D"));
        assert_eq!(json(&outside).contains("\"inside\":false"), true);
        let release = serde_json::to_string(&Release { target: Some("tab-1".to_owned()), own: false }).unwrap();
        assert_eq!(release, "{\"target\":\"tab-1\",\"own\":false}");
    }

    #[test]
    fn the_drag_is_followed_only_where_the_pointer_can_be_read() {
        if cfg!(windows) {
            assert!(pointer().is_some());
        } else {
            assert_eq!(tracked(), false);
            assert!(pointer().is_none());
        }
    }
}
