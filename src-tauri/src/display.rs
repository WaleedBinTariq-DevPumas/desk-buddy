//! Which display the buddies live on, and keeping the stage fitted to it when
//! displays are plugged in or out, or the resolution or Dock changes.

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::thread;
use std::time::Duration;
use tauri::menu::MenuItem;
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, Monitor, Wry};

/// The tray's "Move to Next Display" item, greyed out with one display.
pub struct NextItem(pub MenuItem<Wry>);

/// What the stage was last fitted to: display name and work area (logical).
static FITTED: Mutex<Option<(String, [i64; 4])>> = Mutex::new(None);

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

/// The chosen display if it's connected, otherwise the main one.
fn target(app: &AppHandle) -> Option<Monitor> {
    let monitors = app.available_monitors().ok()?;
    if let Some(name) = saved(app) {
        if let Some(m) = monitors.iter().find(|m| name_of(m) == name) {
            return Some(m.clone());
        }
    }
    app.primary_monitor().ok().flatten().or_else(|| monitors.into_iter().next())
}

/// Fits the stage to the target display's work area (screen minus menu bar
/// and Dock, so the Dock's top is the floor). Does nothing if already fitted.
pub fn fit(app: &AppHandle) {
    let (Some(stage), Some(m)) = (app.get_webview_window("stage"), target(app)) else {
        return;
    };
    // Logical units, using the target display's own scale, so moving between
    // a Retina and a non-Retina display lands in the right place.
    let scale = m.scale_factor();
    let area = m.work_area();
    let pos: LogicalPosition<f64> = area.position.to_logical(scale);
    let size: LogicalSize<f64> = area.size.to_logical(scale);
    let key = (
        name_of(&m),
        [pos.x as i64, pos.y as i64, size.width as i64, size.height as i64],
    );
    let mut fitted = FITTED.lock().unwrap();
    if fitted.as_ref() == Some(&key) {
        return;
    }
    println!("[display] stage on {:?} at {:?}", key.0, key.1);
    let _ = stage.set_position(pos);
    let _ = stage.set_size(size);
    *fitted = Some(key);
}

/// Moves the buddies to the next display and remembers the choice.
pub fn next(app: &AppHandle) {
    let Ok(monitors) = app.available_monitors() else { return };
    if monitors.len() < 2 {
        return;
    }
    let current = target(app).map(|m| name_of(&m)).unwrap_or_default();
    let i = monitors.iter().position(|m| name_of(m) == current).unwrap_or(0);
    save(app, &name_of(&monitors[(i + 1) % monitors.len()]));
    fit(app);
}

/// Every two seconds: refit if displays changed, and grey out
/// "Move to Next Display" when there's only one.
pub fn spawn_watcher(app: AppHandle) {
    thread::spawn(move || {
        loop {
            thread::sleep(Duration::from_secs(2));
            fit(&app);
            let count = app.available_monitors().map(|m| m.len()).unwrap_or(1);
            if let Some(item) = app.try_state::<NextItem>() {
                let _ = item.0.set_enabled(count > 1);
            }
        }
    });
}
