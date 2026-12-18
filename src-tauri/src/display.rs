//! One stage window per display, so buddies can walk from screen to screen.
//!
//! The stage labelled "stage" sits on the home display, where new buddies
//! appear (chosen with "Move to Next Display"). Every other display gets its
//! own "stage-…" window. Each stage is told the whole layout ("screens"), so
//! a buddy walking off an edge that touches another display can be handed
//! over to that display's stage.
//!
//! A watcher re-checks every two seconds, so plugging displays in or out,
//! changing resolution or moving the Dock keeps every stage fitted.

use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;
use tauri::menu::MenuItem;
use tauri::{
    AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Monitor, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, Wry,
};

/// The tray's "Move to Next Display" item, greyed out with one display.
pub struct NextItem(pub MenuItem<Wry>);

/// A display's work area (screen minus menu bar and Dock), in global logical
/// pixels, and the stage window that covers it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Screen {
    pub label: String,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

static LAYOUT: Mutex<Vec<Screen>> = Mutex::new(Vec::new());
static HIDDEN: AtomicBool = AtomicBool::new(false);

pub fn is_stage(label: &str) -> bool {
    label == "stage" || label.starts_with("stage-")
}

/// Every stage window, home first.
pub fn stages(app: &AppHandle) -> Vec<WebviewWindow> {
    let mut all: Vec<WebviewWindow> = app
        .webview_windows()
        .into_values()
        .filter(|w| is_stage(w.label()))
        .collect();
    all.sort_by_key(|w| w.label() != "stage");
    all
}

fn pref_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("display.txt"))
}

fn saved(app: &AppHandle) -> Option<String> {
    let name = fs::read_to_string(pref_path(app)?).ok()?;
    let name = name.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

fn save(app: &AppHandle, name: &str) {
    if let Some(path) = pref_path(app) {
        if let Some(dir) = path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        let _ = fs::write(path, name);
    }
}

fn name_of(m: &Monitor) -> String {
    m.name().cloned().unwrap_or_default()
}

/// Index of the home display: the chosen one if connected, else the main one.
fn home_index(app: &AppHandle, monitors: &[Monitor]) -> usize {
    if let Some(name) = saved(app) {
        if let Some(i) = monitors.iter().position(|m| name_of(m) == name) {
            return i;
        }
    }
    let primary = app.primary_monitor().ok().flatten();
    primary
        .and_then(|p| monitors.iter().position(|m| m.position() == p.position()))
        .unwrap_or(0)
}

fn layout_now(app: &AppHandle) -> Option<Vec<Screen>> {
    let monitors = app.available_monitors().ok()?;
    if monitors.is_empty() {
        return None;
    }
    let home = home_index(app, &monitors);
    let mut used = HashSet::new();
    let mut screens = Vec::new();
    for (i, m) in monitors.iter().enumerate() {
        let label = if i == home {
            "stage".to_owned()
        } else {
            let base: String = name_of(m)
                .chars()
                .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
                .collect();
            let base = format!("stage-{}", base.trim_matches('-'));
            let mut label = base.clone();
            let mut n = 2;
            while used.contains(&label) {
                label = format!("{base}-{n}");
                n += 1;
            }
            label
        };
        used.insert(label.clone());
        // Logical units with each display's own scale, so Retina and
        // non-Retina displays line up.
        let scale = m.scale_factor();
        let area = m.work_area();
        let pos: LogicalPosition<f64> = area.position.to_logical(scale);
        let size: LogicalSize<f64> = area.size.to_logical(scale);
        screens.push(Screen {
            label,
            x: pos.x.round(),
            y: pos.y.round(),
            w: size.width.round(),
            h: size.height.round(),
        });
    }
    Some(screens)
}

fn create(app: &AppHandle, s: &Screen) -> tauri::Result<WebviewWindow> {
    let win = WebviewWindowBuilder::new(app, &s.label, WebviewUrl::App("index.html".into()))
        .title("Desk Buddy")
        .visible(false)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .focused(false)
        .visible_on_all_workspaces(true)
        .accept_first_mouse(true)
        .position(s.x, s.y)
        .inner_size(s.w, s.h)
        .build()?;
    win.set_ignore_cursor_events(true)?;
    if !HIDDEN.load(Ordering::Relaxed) {
        win.show()?;
    }
    Ok(win)
}

/// Makes the stage windows match the displays. Cheap when nothing changed.
pub fn sync(app: &AppHandle) {
    let Some(screens) = layout_now(app) else { return };
    let mut layout = LAYOUT.lock().unwrap();
    let windows_ok = screens.iter().all(|s| app.get_webview_window(&s.label).is_some());
    if *layout == screens && windows_ok {
        return;
    }
    println!("[display] {} display(s): {:?}", screens.len(), screens.iter().map(|s| &s.label).collect::<Vec<_>>());
    for s in &screens {
        match app.get_webview_window(&s.label) {
            Some(win) => {
                let _ = win.set_position(LogicalPosition::new(s.x, s.y));
                let _ = win.set_size(LogicalSize::new(s.w, s.h));
            }
            None => {
                if let Err(e) = create(app, s) {
                    println!("[display] couldn't open a stage for {}: {e}", s.label);
                }
            }
        }
    }
    *layout = screens.clone();
    drop(layout);
    let _ = app.emit("screens", &screens);

    // Stages whose display is gone: send their buddies home-screen, then close.
    for win in stages(app) {
        if screens.iter().any(|s| s.label == win.label()) {
            continue;
        }
        let _ = win.emit_to(win.label(), "evacuate", ());
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(1500));
            let _ = win.close();
        });
    }
}

/// The current layout, for a stage that just loaded.
#[tauri::command]
pub fn get_screens() -> Vec<Screen> {
    LAYOUT.lock().unwrap().clone()
}

/// Makes the next display the home one and remembers it. Buddies on the home
/// stage come along.
pub fn next(app: &AppHandle) {
    let Ok(monitors) = app.available_monitors() else { return };
    if monitors.len() < 2 {
        return;
    }
    let i = home_index(app, &monitors);
    save(app, &name_of(&monitors[(i + 1) % monitors.len()]));
    // Not on the menu's (main) thread: sync may open windows.
    let app = app.clone();
    thread::spawn(move || sync(&app));
}

/// Hides or shows every stage. Returns true if now hidden.
pub fn toggle_hidden(app: &AppHandle) -> bool {
    let hide = !HIDDEN.load(Ordering::Relaxed);
    HIDDEN.store(hide, Ordering::Relaxed);
    for win in stages(app) {
        let _ = if hide { win.hide() } else { win.show() };
    }
    hide
}

pub fn spawn_watcher(app: AppHandle) {
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(2));
            sync(&app);
            let count = app.available_monitors().map(|m| m.len()).unwrap_or(1);
            if let Some(item) = app.try_state::<NextItem>() {
                let _ = item.0.set_enabled(count > 1);
            }
        }
    });
}
