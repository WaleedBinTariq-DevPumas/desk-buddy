//! The Studio window: make new buddies and manage saved ones.
//!
//! Desk Buddy normally lives only in the menu bar. While the Studio is open
//! it also gets a Dock icon and an app menu, so ⌘-Tab, ⌘C/⌘V and ⌘W work.

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

pub fn open(app: &AppHandle) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Regular)?;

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

/// Back to menu-bar-only once the Studio closes.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if window.label() == "studio" && matches!(event, WindowEvent::Destroyed) {
        #[cfg(target_os = "macos")]
        let _ = window
            .app_handle()
            .set_activation_policy(tauri::ActivationPolicy::Accessory);
    }
}

#[tauri::command]
pub fn open_studio(app: AppHandle) -> Result<(), String> {
    open(&app).map_err(|e| e.to_string())
}
