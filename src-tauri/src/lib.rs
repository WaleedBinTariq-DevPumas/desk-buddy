//! Desk Buddy — native side.
//!
//! Each display gets a stage: a transparent, always-on-top window covering its
//! work area (see display.rs). Mouse clicks normally pass straight through it. A watcher thread
//! follows the cursor and turns clicks back on only while the cursor is over a
//! buddy (or a buddy is being dragged), so you can grab buddies without the
//! overlay ever blocking your desktop.

mod ai;
mod cursor;
mod cutout;
mod display;
mod links;
mod store;
mod studio;
mod tray;
mod windows;

use cursor::{HitState, SharedHits};
use std::sync::{Arc, Mutex};
use tauri::Manager;

#[tauri::command]
fn set_hit_rects(window: tauri::Window, state: tauri::State<SharedHits>, rects: Vec<cursor::Rect>) {
    state.lock().unwrap().0.entry(window.label().to_owned()).or_default().rects = rects;
}

#[tauri::command]
fn set_dragging(window: tauri::Window, state: tauri::State<SharedHits>, dragging: bool) {
    state.lock().unwrap().0.entry(window.label().to_owned()).or_default().dragging = dragging;
}

/// Lets the web side print to the terminal (handy for debugging the Studio).
#[tauri::command]
fn log(message: String) {
    println!("[web] {message}");
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let hits: SharedHits = Arc::new(Mutex::new(HitState::default()));

    tauri::Builder::default()
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(hits.clone())
        .on_window_event(studio::on_window_event)
        .invoke_handler(tauri::generate_handler![
            log,
            set_hit_rects,
            set_dragging,
            windows::get_windows,
            display::get_screens,
            store::save_pet,
            store::list_pets,
            store::update_pet,
            store::delete_pet,
            store::export_pet,
            store::import_pet,
            studio::open_studio,
            cutout::remove_background,
            ai::set_api_key,
            ai::has_api_key,
            ai::forget_api_key,
            ai::draw_sheet,
            links::open_link
        ])
        .setup(move |app| {
            // Menu bar app: no Dock icon.
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            let stage = app
                .get_webview_window("stage")
                .expect("stage window is defined in tauri.conf.json");

            // Cover the chosen display's work area (screen minus menu bar and
            // Dock), so the bottom of the window is the top of the Dock.
            display::sync(app.handle());
            stage.set_ignore_cursor_events(true)?;
            stage.show()?;

            // App menu (Edit, Window): gives the Studio ⌘C/⌘V/⌘A/⌘W.
            app.set_menu(tauri::menu::Menu::default(app.handle())?)?;
            tray::build(app.handle())?;
            cursor::spawn_watcher(app.handle().clone(), hits.clone());
            windows::spawn_watcher(app.handle().clone());
            display::spawn_watcher(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Desk Buddy");
}
