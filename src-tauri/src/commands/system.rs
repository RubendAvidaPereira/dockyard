use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

use dockyard_core::config::settings::{generate_mcp_auth_token, load_settings, save_settings};
use dockyard_core::infrastructure::external_terminal::{
    get_cli_command_info, open_external_terminal, resolve_host_open_path,
};
use dockyard_domain::{
    AppSettings, AppSettingsPatch, CliCommandInfo, ExternalTerminalRequest, McpApprovalRequest,
    McpApprovalResolution, McpServerStatus, PlatformInfo,
};

use crate::platform::startup::apply_launch_at_startup;
use crate::platform::tray::refresh_tray_menu;
use crate::state::AppState;

// --- Settings, MCP & Window ---
#[tauri::command]
pub async fn settings_get() -> Result<AppSettings, String> {
    Ok(load_settings())
}

#[tauri::command]
pub async fn settings_update(
    app: AppHandle,
    state: State<'_, AppState>,
    partial: AppSettingsPatch,
) -> Result<AppSettings, String> {
    let had_startup = partial.launch_at_startup.is_some() || partial.start_minimized.is_some();
    let had_mcp = partial.mcp.is_some();
    let updated = save_settings(partial)?;
    if had_startup {
        apply_launch_at_startup(updated.launch_at_startup, updated.start_minimized);
    }
    if had_mcp {
        let _ = state.mcp.apply_settings(updated.mcp.clone()).await;
    }
    refresh_tray_menu(&app, &state).await;
    Ok(updated)
}

#[tauri::command]
pub async fn mcp_status(state: State<'_, AppState>) -> Result<McpServerStatus, String> {
    Ok(state.mcp.get_status().await)
}

#[tauri::command]
pub async fn mcp_generate_token() -> Result<String, String> {
    Ok(generate_mcp_auth_token())
}

#[tauri::command]
pub async fn mcp_approvals_list(
    state: State<'_, AppState>,
) -> Result<Vec<McpApprovalRequest>, String> {
    Ok(state.mcp.list_pending_approvals().await)
}

#[tauri::command]
pub async fn mcp_approval_respond(
    state: State<'_, AppState>,
    id: String,
    approved: bool,
    reason: Option<String>,
) -> Result<McpApprovalResolution, String> {
    state.mcp.resolve_approval(&id, approved, reason).await
}

#[tauri::command]
pub async fn window_theme_changed(_resolved_theme: String) -> Result<(), String> {
    Ok(())
}

#[tauri::command]
pub async fn window_open_external(app: AppHandle, url: String) -> Result<(), String> {
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn system_platform_info() -> Result<PlatformInfo, String> {
    #[cfg(target_os = "linux")]
    let display_server = {
        let wayland = std::env::var("WAYLAND_DISPLAY").ok();
        let x11 = std::env::var("DISPLAY").ok();
        if wayland.as_deref().is_some_and(|v| !v.trim().is_empty()) {
            Some("wayland".to_string())
        } else if x11.as_deref().is_some_and(|v| !v.trim().is_empty()) {
            Some("x11".to_string())
        } else {
            None
        }
    };
    #[cfg(not(target_os = "linux"))]
    let display_server = None;

    Ok(PlatformInfo {
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        supports_wsl: cfg!(target_os = "windows"),
        display_server,
    })
}

// --- External CLI & Host Explorer ---
#[tauri::command]
pub async fn cli_open_external_terminal(
    state: State<'_, AppState>,
    req: ExternalTerminalRequest,
) -> Result<CliCommandInfo, String> {
    open_external_terminal(&state.docker, &req).await
}

#[tauri::command]
pub async fn cli_get_command(
    state: State<'_, AppState>,
    req: ExternalTerminalRequest,
) -> Result<CliCommandInfo, String> {
    get_cli_command_info(&state.docker, &req).await
}

#[tauri::command]
pub async fn host_reveal_path(
    app: AppHandle,
    state: State<'_, AppState>,
    host_path: String,
) -> Result<(), String> {
    let status = state.docker.get_status().await;
    let resolved = resolve_host_open_path(&host_path, &status).ok_or_else(|| {
        if cfg!(target_os = "windows") {
            "Cannot map this mount path to a local Windows folder.".to_string()
        } else {
            "Cannot map this mount path to a local folder.".to_string()
        }
    })?;
    app.opener()
        .open_path(resolved, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn host_pick_upload_file(
    app: AppHandle,
    allow_directory: bool,
) -> Result<Option<String>, String> {
    let title = if allow_directory {
        "Select File or Folder to Upload"
    } else {
        "Select File to Upload"
    };
    let builder = app.dialog().file().set_title(title);
    let picked = if allow_directory {
        builder.blocking_pick_folder()
    } else {
        builder.blocking_pick_file()
    };
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn host_pick_save_path(
    app: AppHandle,
    default_name: String,
) -> Result<Option<String>, String> {
    let picked = app
        .dialog()
        .file()
        .set_title("Save File")
        .set_file_name(&default_name)
        .blocking_save_file();
    Ok(picked.map(|p| p.to_string()))
}

#[tauri::command]
pub async fn host_save_text_file(
    host_dest_path: String,
    content: String,
) -> Result<u64, String> {
    let trimmed = host_dest_path.trim();
    if trimmed.is_empty() {
        return Err("Destination path is empty.".to_string());
    }
    let dest = std::path::Path::new(trimmed);
    if let Some(parent) = dest.parent().filter(|p| !p.as_os_str().is_empty()) {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let bytes = content.as_bytes();
    std::fs::write(dest, bytes).map_err(|e| e.to_string())?;
    Ok(bytes.len() as u64)
}

#[tauri::command]
pub async fn host_pick_ssh_key_file(app: AppHandle) -> Result<Option<String>, String> {
    let mut builder = app.dialog().file().set_title("Select SSH Private Key");
    if let Some(ssh_dir) =
        dockyard_core::infrastructure::ssh::user_ssh_dir().filter(|p| p.is_dir())
    {
        builder = builder.set_directory(ssh_dir);
    }
    let picked = builder.blocking_pick_file();
    Ok(picked.map(|p| p.to_string()))
}
