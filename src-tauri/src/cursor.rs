//! Click-through switching for the stage windows (one per display).

use serde::Deserialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::AppHandle;

/// A buddy's clickable area, in CSS pixels relative to the stage window.
#[derive(Debug, Clone, Copy, Deserialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

/// Each stage window's buddies, and whether one of them is being dragged.
#[derive(Default)]
pub struct Hits {
    pub rects: Vec<Rect>,
    pub dragging: bool,
}

/// Keyed by stage window label.
#[derive(Default)]
pub struct HitState(pub HashMap<String, Hits>);

pub type SharedHits = Arc<Mutex<HitState>>;

/// About 60 checks a second; cheap, and fast enough that grabbing feels instant.
const POLL: Duration = Duration::from_millis(16);

pub fn spawn_watcher(app: AppHandle, hits: SharedHits) {
    std::thread::spawn(move || {
        // Stages that currently let clicks through.
        let mut ignoring: HashMap<String, bool> = HashMap::new();
        loop {
            std::thread::sleep(POLL);
            for stage in crate::display::stages(&app) {
                let label = stage.label().to_owned();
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

                let over_buddy = hits.lock().unwrap().0.get(&label).is_some_and(|h| {
                    h.dragging
                        || h.rects
                            .iter()
                            .any(|r| x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h)
                });

                let should_ignore = !over_buddy;
                let was = ignoring.get(&label).copied().unwrap_or(true);
                if should_ignore != was && stage.set_ignore_cursor_events(should_ignore).is_ok() {
                    ignoring.insert(label, should_ignore);
                }
            }
        }
    });
}
