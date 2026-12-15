//! Click-through switching for the stage window.

use serde::Deserialize;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// A buddy's clickable area, in CSS pixels relative to the stage window.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[derive(Default)]
pub struct HitState {
    pub rects: Vec<Rect>,
    pub dragging: bool,
}

pub type SharedHits = Arc<Mutex<HitState>>;

/// About 60 checks a second; cheap, and fast enough that grabbing feels instant.
const POLL: Duration = Duration::from_millis(16);

pub fn spawn_watcher(app: AppHandle, hits: SharedHits) {
    std::thread::spawn(move || {
        let mut ignoring = true;
        loop {
            std::thread::sleep(POLL);
            let Some(stage) = app.get_webview_window("stage") else {
                continue;
            };
            let (Ok(cursor), Ok(origin), Ok(scale)) = (
                stage.cursor_position(),
                stage.inner_position(),
                stage.scale_factor(),
            ) else {
                continue;
            };

            // Global physical pixels -> stage-local CSS pixels.
            let x = (cursor.x - origin.x as f64) / scale;
            let y = (cursor.y - origin.y as f64) / scale;

            let over_buddy = {
                let state = hits.lock().unwrap();
                state.dragging
                    || state
                        .rects
                        .iter()
                        .any(|r| x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
            };

            let should_ignore = !over_buddy;
            if should_ignore != ignoring && stage.set_ignore_cursor_events(should_ignore).is_ok() {
                ignoring = should_ignore;
            }
        }
    });
}
