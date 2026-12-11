//! Detached tabs. A tab dragged out of its window (or moved through its
//! context menu) becomes its own frameless window running the same frontend
//! with `?tab=<payload>` in its URL — the shell there boots with that single
//! tab instead of the saved session.

use std::sync::atomic::{AtomicU32, Ordering};

use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

/// Window labels must stay unique for the lifetime of the process, so the
/// counter never repeats — not even after windows are closed.
static WINDOW_SEQ: AtomicU32 = AtomicU32::new(1);

/// Same window geometry as the configured main window (tauri.conf.json).
const MIN_WIDTH: f64 = 1024.0;
const MIN_HEIGHT: f64 = 680.0;
const DEFAULT_WIDTH: f64 = 1280.0;
const DEFAULT_HEIGHT: f64 = 860.0;

/// Everything `encodeURIComponent` can leave in a query string. Anything
/// else (a path separator, `#`, whitespace…) would change which document
/// the window loads.
fn is_query_char(ch: char) -> bool {
    ch.is_ascii_alphanumeric() || "-_.!~*'()%&=".contains(ch)
}

/// The URL query that tells the frontend which tab this window shows.
/// `payload` is an already percent-encoded value.
fn tab_query(payload: &str) -> Result<String, String> {
    if payload.is_empty() || !payload.chars().all(is_query_char) {
        return Err("invalid tab payload".into());
    }
    Ok(format!("tab={payload}"))
}

/// Whether `payload` can travel in a `tab=` query: it must be percent-encoded.
pub fn check_payload(payload: &str) -> Result<(), String> {
    tab_query(payload).map(|_| ())
}

/// Creates the window for a detached tab and returns its label. Without
/// `x`/`y` the window is centered; without a size it copies the main
/// window's inner size.
///
/// Not from the main thread: a webview window built there, while that
/// thread runs a synchronous command, deadlocks on Windows.
pub fn create_window(
    app: &tauri::AppHandle,
    payload: &str,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<String, String> {
    let query = tab_query(payload)?;
    let label = format!("tab-{}", WINDOW_SEQ.fetch_add(1, Ordering::Relaxed));
    let main = app.get_window("main");
    let scale = main
        .as_ref()
        .and_then(|window| window.scale_factor().ok())
        .filter(|scale| *scale > 0.0)
        .unwrap_or(1.0);
    let main_size = main.as_ref().and_then(|window| window.inner_size().ok());
    let width = width
        .or_else(|| main_size.map(|size| f64::from(size.width) / scale))
        .unwrap_or(DEFAULT_WIDTH)
        .max(MIN_WIDTH);
    let height = height
        .or_else(|| main_size.map(|size| f64::from(size.height) / scale))
        .unwrap_or(DEFAULT_HEIGHT)
        .max(MIN_HEIGHT);

    let mut builder = WebviewWindowBuilder::new(
        app,
        label.clone(),
        WebviewUrl::App(format!("index.html?{query}").into()),
    )
    .title("pigry")
    .decorations(false)
    .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
    .inner_size(width, height);
    builder = match (x, y) {
        (Some(x), Some(y)) => builder.position(x.max(0.0), y.max(0.0)),
        _ => builder.center(),
    };
    builder.build().map_err(|e| e.to_string())?;
    if let Some(window) = app.get_window(&label) {
        crate::browser::keep_webviews_attached(&window);
    }
    Ok(label)
}

/// Moves a tab to a window of its own (the tab menu, or the browser preview
/// of a drag).
///
/// Async on purpose: a webview window built from a synchronous command
/// deadlocks on Windows, where the main thread is busy running that command.
#[tauri::command]
pub async fn open_tab_window(
    app: tauri::AppHandle,
    payload: String,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
) -> Result<String, String> {
    create_window(&app, &payload, x, y, width, height)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn query_wraps_an_encoded_payload() {
        assert_eq!(
            tab_query("editor").unwrap(),
            "tab=editor"
        );
        assert_eq!(
            tab_query("%7B%22app%22%3A%22github%22%7D").unwrap(),
            "tab=%7B%22app%22%3A%22github%22%7D"
        );
    }

    #[test]
    fn query_rejects_anything_that_could_change_the_document() {
        for payload in [
            "",
            "a b",
            "a/b",
            "a\\b",
            "a#b",
            "a?b",
            "a\nb",
            "แท็บ",
            "a+b",
        ] {
            assert!(tab_query(payload).is_err(), "{payload:?} should be rejected");
        }
    }
}
