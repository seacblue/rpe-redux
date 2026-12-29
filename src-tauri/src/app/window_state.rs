//! Restores and persists the main window's size, position, and maximized state.
//!
//! The window manager owns the platform behavior; this module only remembers the
//! last user-chosen geometry so a restart does not reset a 16:9 working window or
//! move it back to the primary monitor.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewWindow};

const STATE_FILE: &str = "window-state.json";
const MIN_WIDTH: u32 = 1000;
const MIN_HEIGHT: u32 = 680;
const MIN_VISIBLE_WIDTH: i64 = 100;
const MIN_VISIBLE_HEIGHT: i64 = 60;

/// Persisted window geometry. Older files may still carry a removed `enabled`
/// field; serde ignores it and geometry restoration is always on.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
struct WindowState {
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    maximized: bool,
}

/// Durable state file under the application data root.
fn state_path(app: &AppHandle) -> Option<PathBuf> {
    crate::storage::data_dir(app)
        .ok()
        .map(|dir| dir.join(STATE_FILE))
}

/// Previous platform data directory, read only when the durable file is absent.
fn legacy_state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(STATE_FILE))
}

/// Read the durable state file, falling back to the previous location.
fn read_any_state(app: &AppHandle) -> Option<WindowState> {
    let path = state_path(app)?;
    read_state(&path).or_else(|| legacy_state_path(app).and_then(|legacy| read_state(&legacy)))
}

/// Reject implausible geometry.
fn valid_state(state: WindowState) -> Option<WindowState> {
    if state.width < MIN_WIDTH
        || state.height < MIN_HEIGHT
        || state.width > 10_000
        || state.height > 10_000
    {
        return None;
    }
    Some(state)
}

#[cfg(test)]
/// Parse state bytes through the same validation as the startup path.
fn parse_state(bytes: &[u8]) -> Option<WindowState> {
    valid_state(serde_json::from_slice(bytes).ok()?)
}

/// Read and validate one state file.
fn read_state(path: &Path) -> Option<WindowState> {
    valid_state(crate::storage::read_json(path)?)
}

/// Write one state file, creating the data directory when needed.
fn write_state(path: &Path, state: WindowState) -> Result<(), String> {
    crate::storage::write_json(path, &state)
}

/// Current outer size, position, and maximized flag, with the minimum size applied.
fn current_geometry(window: &WebviewWindow) -> Result<(u32, u32, i32, i32, bool), String> {
    let size = window.outer_size().map_err(|error| error.to_string())?;
    let position = window.outer_position().map_err(|error| error.to_string())?;
    Ok((
        size.width.max(MIN_WIDTH),
        size.height.max(MIN_HEIGHT),
        position.x,
        position.y,
        window.is_maximized().unwrap_or(false),
    ))
}

/// Whether a window rectangle shares at least the minimum reachable area with a
/// monitor work area.
fn rect_overlaps_work_area(window: (i32, i32, u32, u32), work_area: (i32, i32, u32, u32)) -> bool {
    let (wx, wy, ww, wh) = window;
    let (ax, ay, aw, ah) = work_area;
    let w_left = i64::from(wx);
    let w_top = i64::from(wy);
    let w_right = w_left + i64::from(ww);
    let w_bottom = w_top + i64::from(wh);
    let a_left = i64::from(ax);
    let a_top = i64::from(ay);
    let a_right = a_left + i64::from(aw);
    let a_bottom = a_top + i64::from(ah);
    let overlap_w = w_right.min(a_right) - w_left.max(a_left);
    let overlap_h = w_bottom.min(a_bottom) - w_top.max(a_top);
    overlap_w >= MIN_VISIBLE_WIDTH && overlap_h >= MIN_VISIBLE_HEIGHT
}

/// Whether the stored rectangle overlaps at least one connected monitor's work
/// area by a usable region.
fn visible_on_monitor(window: &WebviewWindow, state: WindowState) -> bool {
    let Ok(monitors) = window.available_monitors() else {
        return false;
    };
    monitors.iter().any(|monitor| {
        let area = monitor.work_area();
        rect_overlaps_work_area(
            (state.x, state.y, state.width, state.height),
            (
                area.position.x,
                area.position.y,
                area.size.width,
                area.size.height,
            ),
        )
    })
}

/// Apply the stored position, size, and maximized state.
///
/// The position is applied before the size so Windows moves the window to its
/// target monitor DPI before resizing, and only when the stored rectangle is
/// still reachable inside a connected monitor's work area.
pub fn restore(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let Some(state) = read_any_state(&app) else {
        return;
    };
    if visible_on_monitor(window, state) {
        let _ = window.set_position(PhysicalPosition::new(state.x, state.y));
    }
    let _ = window.set_size(PhysicalSize::new(state.width, state.height));
    if state.maximized {
        let _ = window.maximize();
    }
}

/// Persist the current geometry unless the window is hidden, minimized, or
/// maximized.
pub fn save(app: &AppHandle, window: &WebviewWindow) {
    if !window.is_visible().unwrap_or(false)
        || window.is_minimized().unwrap_or(true)
        || window.is_maximized().unwrap_or(true)
    {
        return;
    }
    let Some(path) = state_path(app) else {
        return;
    };
    let Ok((width, height, x, y, maximized)) = current_geometry(window) else {
        return;
    };
    let _ = write_state(
        &path,
        WindowState {
            width,
            height,
            x,
            y,
            maximized,
        },
    );
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_state_ignores_the_removed_enabled_field() {
        let state = parse_state(
            br#"{"width":1440,"height":810,"x":20,"y":30,"maximized":false,"enabled":false}"#,
        )
        .expect("legacy state");
        assert_eq!(state.width, 1440);
        assert_eq!(state.height, 810);
    }

    #[test]
    fn removed_enabled_field_does_not_bypass_geometry_validation() {
        assert!(parse_state(
            br#"{"width":500,"height":400,"x":0,"y":0,"maximized":false,"enabled":false}"#,
        )
        .is_none());
    }

    #[test]
    fn too_small_geometry_is_rejected() {
        assert!(
            parse_state(br#"{"width":500,"height":400,"x":0,"y":0,"maximized":false}"#,).is_none()
        );
    }

    #[test]
    fn work_area_overlap_requires_minimum_usable_intersection() {
        let work_area = (0, 0, 1920, 1040);
        // Exactly at the 100x60 threshold is accepted.
        assert!(rect_overlaps_work_area((1820, 980, 1200, 800), work_area));
        // Narrower than 100px or shorter than 60px is rejected.
        assert!(!rect_overlaps_work_area((1821, 980, 1200, 800), work_area));
        assert!(!rect_overlaps_work_area((1820, 981, 1200, 800), work_area));
        // Thin sliver (6000x1 area equivalent) is rejected because height < 60.
        assert!(!rect_overlaps_work_area((0, 1039, 1920, 800), work_area));
        // Entirely inside the taskbar band below the work area is rejected.
        assert!(!rect_overlaps_work_area((100, 1040, 1200, 800), work_area));
    }

    #[test]
    fn work_area_overlap_handles_negative_secondary_monitors_and_extremes() {
        let left_monitor = (-1920, 0, 1920, 1040);
        assert!(rect_overlaps_work_area(
            (-1800, 100, 1280, 720),
            left_monitor
        ));
        assert!(!rect_overlaps_work_area(
            (-3200, 100, 1200, 720),
            left_monitor
        ));
        // Large i32 + u32 coordinates must not overflow.
        assert!(rect_overlaps_work_area(
            (i32::MAX - 50, 0, 1200, 720),
            (i32::MAX - 200, 0, 1920, 1040)
        ));
        assert!(!rect_overlaps_work_area(
            (i32::MIN, i32::MIN, 1200, 720),
            (0, 0, 1920, 1040)
        ));
    }
}
