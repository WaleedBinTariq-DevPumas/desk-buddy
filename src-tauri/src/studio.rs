//! The Studio window: make new buddies and manage saved ones.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

pub fn open(app: &AppHandle) -> tauri::Result<()> {
    if let Some(win) = app.get_webview_window("studio") {
        win.unminimize()?;
        win.show()?;
        win.set_focus()?;
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(app, "studio", WebviewUrl::App("studio.html".into()))
        .title("Desk Buddy Studio")
        .inner_size(880.0, 640.0)
        .min_inner_size(720.0, 560.0)
        .center()
        // Let the page handle dropped files itself (HTML drag and drop).
        .disable_drag_drop_handler()
        .build()?;
    win.set_focus()?;
    Ok(())
}

#[tauri::command]
pub fn open_studio(app: AppHandle) -> Result<(), String> {
    open(&app).map_err(|e| e.to_string())
}
