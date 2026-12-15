//! Menu bar (macOS) / system tray (Windows, Linux) menu.

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter};

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let studio = MenuItem::with_id(app, "studio", "New buddy…", true, None::<&str>)?;
    let clear = MenuItem::with_id(app, "clear", "Send buddies home", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Desk Buddy", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&studio, &clear, &sep, &quit])?;

    let mut tray = TrayIconBuilder::with_id("main")
        .tooltip("Desk Buddy")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "studio" => {
                let _ = crate::studio::open(app);
            }
            "clear" => {
                let _ = app.emit("clear-buddies", ());
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}
