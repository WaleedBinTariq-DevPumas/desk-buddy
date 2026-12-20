//! Menu bar (macOS) / system tray (Windows, Linux) menu.

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_autostart::ManagerExt;

pub fn build(app: &AppHandle) -> tauri::Result<()> {
    let studio = MenuItem::with_id(app, "studio", "Open Studio…", true, Some("CmdOrCtrl+N"))?;
    let wake = MenuItem::with_id(app, "wake", "Wake Everyone Up", true, None::<&str>)?;
    let hide = MenuItem::with_id(app, "hide", "Hide Buddies", true, None::<&str>)?;
    let home = MenuItem::with_id(app, "home", "Send Buddies Home", true, None::<&str>)?;
    let displays = app.available_monitors().map(|m| m.len()).unwrap_or(1);
    let next = MenuItem::with_id(app, "display", "Move to Next Display", displays > 1, None::<&str>)?;
    app.manage(crate::display::NextItem(next.clone()));
    let login_on = app.autolaunch().is_enabled().unwrap_or(false);
    let login = CheckMenuItem::with_id(app, "login", "Start at Login", true, login_on, None::<&str>)?;
    let coffee = MenuItem::with_id(app, "coffee", "Buy Me a Coffee ☕", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Desk Buddy", true, Some("CmdOrCtrl+Q"))?;
    let menu = Menu::with_items(
        app,
        &[
            &studio,
            &PredefinedMenuItem::separator(app)?,
            &wake,
            &hide,
            &home,
            &next,
            &PredefinedMenuItem::separator(app)?,
            &login,
            &PredefinedMenuItem::separator(app)?,
            &coffee,
            &quit,
        ],
    )?;

    let hide_item = hide.clone();
    let login_item = login.clone();
    let paw = paw_pixels();
    TrayIconBuilder::with_id("main")
        // Template icon: macOS tints it to match a light or dark menu bar.
        .icon_templated(Image::new(&paw, PAW_SIZE, PAW_SIZE))
        .tooltip("Desk Buddy")
        .menu(&menu)
        .on_menu_event(move |app, event| match event.id.as_ref() {
            "studio" => {
                let _ = crate::studio::open(app);
            }
            "wake" => {
                let _ = app.emit("wake-all", ());
            }
            "hide" => {
                let hidden = crate::display::toggle_hidden(app);
                let _ = hide_item.set_text(if hidden { "Show Buddies" } else { "Hide Buddies" });
            }
            "display" => crate::display::next(app),
            "home" => {
                let _ = app.emit("clear-buddies", ());
            }
            "login" => {
                let launcher = app.autolaunch();
                let on = launcher.is_enabled().unwrap_or(false);
                let _ = if on { launcher.disable() } else { launcher.enable() };
                let _ = login_item.set_checked(launcher.is_enabled().unwrap_or(!on));
            }
            "coffee" => {
                let _ = crate::links::open(crate::links::COFFEE);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;
    Ok(())
}

const PAW_SIZE: u32 = 36; // 18pt @2x

/// A paw print as RGBA pixels, drawn in code so no image file is needed.
fn paw_pixels() -> Vec<u8> {
    const SIZE: u32 = PAW_SIZE;
    const SS: u32 = 4; // supersampling for smooth edges
    // (cx, cy, rx, ry) in a 36x36 box.
    let blobs: [(f32, f32, f32, f32); 5] = [
        (18.0, 24.5, 8.0, 6.8), // main pad
        (7.5, 15.0, 3.4, 4.2),  // toes, left to right
        (13.5, 8.5, 3.6, 4.6),
        (22.5, 8.5, 3.6, 4.6),
        (28.5, 15.0, 3.4, 4.2),
    ];
    let mut rgba = vec![0u8; (SIZE * SIZE * 4) as usize];
    for y in 0..SIZE {
        for x in 0..SIZE {
            let mut hits = 0;
            for sy in 0..SS {
                for sx in 0..SS {
                    let px = x as f32 + (sx as f32 + 0.5) / SS as f32;
                    let py = y as f32 + (sy as f32 + 0.5) / SS as f32;
                    if blobs.iter().any(|&(cx, cy, rx, ry)| {
                        let dx = (px - cx) / rx;
                        let dy = (py - cy) / ry;
                        dx * dx + dy * dy <= 1.0
                    }) {
                        hits += 1;
                    }
                }
            }
            let i = ((y * SIZE + x) * 4) as usize;
            rgba[i + 3] = (hits * 255 / (SS * SS)) as u8;
        }
    }
    rgba
}
