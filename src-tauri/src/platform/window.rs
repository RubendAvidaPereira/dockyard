use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt;

use dockyard_core::config::settings::load_settings;

static NOTIFIED_CLOSE_TO_TRAY: AtomicBool = AtomicBool::new(false);

pub fn set_windows_app_user_model_id() {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
        let wide: Vec<u16> = "com.dockyard.app\0".encode_utf16().collect();
        unsafe {
            let _ = SetCurrentProcessExplicitAppUserModelID(wide.as_ptr());
        }
    }
}

pub fn notify_tray(app: &AppHandle, title: &str, body: &str) {
    let settings = load_settings();
    if !settings.tray_notifications.unwrap_or(true) {
        return;
    }
    let _ = app.notification().builder().title(title).body(body).show();
}

pub fn notify_close_to_tray_once(app: &AppHandle) {
    if !NOTIFIED_CLOSE_TO_TRAY.swap(true, Ordering::SeqCst) {
        notify_tray(
            app,
            "Dockyard is running in the background",
            "Right-click the tray icon to switch engines, manage MCP, or quit.",
        );
    }
}

pub fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = win.hide();
        } else {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}
