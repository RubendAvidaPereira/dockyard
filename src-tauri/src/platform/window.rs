use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WebviewWindow};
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

/// Applies the application icon natively to the main window for both title bar and taskbar.
///
/// On Windows, `tao` leaves the window class `hIcon`/`hIconSm` null, omits `ICON_BIG`,
/// and passes a malformed 1-byte-per-pixel mask to `CreateIcon` for `ICON_SMALL`.
/// Loading directly from the embedded Win32 icon resource (`32512`) fixes both.
pub fn apply_window_icon(window: &WebviewWindow) {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::HWND;
        use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GCLP_HICON, GCLP_HICONSM, GetSystemMetrics, ICON_BIG, ICON_SMALL, IMAGE_ICON,
            LR_DEFAULTCOLOR, LR_SHARED, LoadImageW, SM_CXICON, SM_CXSMICON, SM_CYICON,
            SM_CYSMICON, SendMessageW, WM_SETICON,
        };
        #[cfg(target_pointer_width = "64")]
        use windows_sys::Win32::UI::WindowsAndMessaging::SetClassLongPtrW;
        #[cfg(target_pointer_width = "32")]
        use windows_sys::Win32::UI::WindowsAndMessaging::SetClassLongW;

        const WINDOWS_APP_ICON_RESOURCE_ID: usize = 32512;

        let Ok(raw_hwnd) = window.hwnd() else {
            return;
        };
        let hwnd: HWND = raw_hwnd.0 as HWND;

        unsafe {
            let hinstance = GetModuleHandleW(std::ptr::null());
            let big_w = match GetSystemMetrics(SM_CXICON) {
                n if n > 0 => n,
                _ => 48,
            };
            let big_h = match GetSystemMetrics(SM_CYICON) {
                n if n > 0 => n,
                _ => 48,
            };
            let small_w = match GetSystemMetrics(SM_CXSMICON) {
                n if n > 0 => n,
                _ => 16,
            };
            let small_h = match GetSystemMetrics(SM_CYSMICON) {
                n if n > 0 => n,
                _ => 16,
            };

            let res_id = WINDOWS_APP_ICON_RESOURCE_ID as *const u16;
            let hicon_big = LoadImageW(
                hinstance,
                res_id,
                IMAGE_ICON,
                big_w,
                big_h,
                LR_DEFAULTCOLOR | LR_SHARED,
            );
            let hicon_small = LoadImageW(
                hinstance,
                res_id,
                IMAGE_ICON,
                small_w,
                small_h,
                LR_DEFAULTCOLOR | LR_SHARED,
            );

            if !hicon_big.is_null() {
                SendMessageW(hwnd, WM_SETICON, ICON_BIG as usize, hicon_big as isize);
                #[cfg(target_pointer_width = "64")]
                SetClassLongPtrW(hwnd, GCLP_HICON, hicon_big as isize);
                #[cfg(target_pointer_width = "32")]
                SetClassLongW(hwnd, GCLP_HICON, hicon_big as i32);
            }
            if !hicon_small.is_null() {
                SendMessageW(hwnd, WM_SETICON, ICON_SMALL as usize, hicon_small as isize);
                #[cfg(target_pointer_width = "64")]
                SetClassLongPtrW(hwnd, GCLP_HICONSM, hicon_small as isize);
                #[cfg(target_pointer_width = "32")]
                SetClassLongW(hwnd, GCLP_HICONSM, hicon_small as i32);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(icon) = window.app_handle().default_window_icon().cloned() {
            let _ = window.set_icon(icon);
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
