//! Where are the other apps' windows? Their top edges become floors buddies
//! can walk on.
//!
//! A watcher thread asks the OS for on-screen windows ~20 times a second and
//! sends the list (front-to-back, in stage-local CSS pixels) to the stage
//! whenever it changes.

use serde::Serialize;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct WinRect {
    pub id: u32,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

const POLL: Duration = Duration::from_millis(50);

/// On-screen windows, front to back, relative to the stage window.
pub fn visible_windows(stage: &WebviewWindow) -> Vec<WinRect> {
    let (Ok(origin), Ok(scale)) = (stage.inner_position(), stage.scale_factor()) else {
        return Vec::new();
    };
    let ox = origin.x as f64 / scale;
    let oy = origin.y as f64 / scale;
    platform::list_windows()
        .into_iter()
        .map(|mut r| {
            r.x -= ox;
            r.y -= oy;
            r
        })
        .collect()
}

#[tauri::command]
pub fn get_windows(app: AppHandle) -> Vec<WinRect> {
    app.get_webview_window("stage")
        .map(|s| visible_windows(&s))
        .unwrap_or_default()
}

pub fn spawn_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let mut last: Vec<WinRect> = Vec::new();
        loop {
            std::thread::sleep(POLL);
            let Some(stage) = app.get_webview_window("stage") else {
                continue;
            };
            let now = visible_windows(&stage);
            if now != last {
                let _ = app.emit_to("stage", "windows", &now);
                last = now;
            }
        }
    });
}

#[cfg(target_os = "macos")]
mod platform {
    use super::WinRect;
    use core_foundation::array::CFArray;
    use core_foundation::base::{CFType, TCFType};
    use core_foundation::dictionary::CFDictionary;
    use core_foundation::number::CFNumber;
    use core_foundation::string::CFString;
    use core_graphics::geometry::CGRect;
    use core_graphics::window::{
        CGWindowListCopyWindowInfo, kCGNullWindowID, kCGWindowListExcludeDesktopElements,
        kCGWindowListOptionOnScreenOnly,
    };

    /// Window bounds don't need Screen Recording permission (only titles do).
    pub fn list_windows() -> Vec<WinRect> {
        let own_pid = std::process::id() as i64;
        let raw = unsafe {
            CGWindowListCopyWindowInfo(
                kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
                kCGNullWindowID,
            )
        };
        if raw.is_null() {
            return Vec::new();
        }
        let list: CFArray<CFDictionary<CFString, CFType>> =
            unsafe { CFArray::wrap_under_create_rule(raw) };

        let mut out = Vec::new();
        for info in list.iter() {
            let get = |key: &'static str| info.find(CFString::from_static_string(key));
            let int = |key| get(key).and_then(|v| v.downcast::<CFNumber>()).and_then(|n| n.to_i64());

            // Layer 0 = ordinary app windows (not menus, the Dock, overlays...).
            if int("kCGWindowLayer") != Some(0) || int("kCGWindowOwnerPID") == Some(own_pid) {
                continue;
            }
            let alpha = get("kCGWindowAlpha")
                .and_then(|v| v.downcast::<CFNumber>())
                .and_then(|n| n.to_f64())
                .unwrap_or(1.0);
            if alpha < 0.1 {
                continue;
            }
            let Some(bounds) = get("kCGWindowBounds").and_then(|v| v.downcast::<CFDictionary>()) else {
                continue;
            };
            let Some(rect) = CGRect::from_dict_representation(&bounds) else {
                continue;
            };
            if rect.size.width < 80.0 || rect.size.height < 40.0 {
                continue;
            }
            out.push(WinRect {
                id: int("kCGWindowNumber").unwrap_or(0) as u32,
                x: rect.origin.x,
                y: rect.origin.y,
                w: rect.size.width,
                h: rect.size.height,
            });
        }
        out
    }
}

#[cfg(not(target_os = "macos"))]
mod platform {
    // TODO: Windows (EnumWindows + DwmGetWindowAttribute). Linux/Wayland can't
    // see other windows, so buddies stay on the bottom of the screen there.
    pub fn list_windows() -> Vec<super::WinRect> {
        Vec::new()
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn lists_other_apps_windows() {
        let windows = super::platform::list_windows();
        for w in &windows {
            println!("window {:>6}: x={:.0} y={:.0} w={:.0} h={:.0}", w.id, w.x, w.y, w.w, w.h);
        }
        assert!(windows.iter().all(|w| w.w >= 80.0 && w.h >= 40.0));
    }
}
