use rand::RngCore;
use std::fs;
use std::path::PathBuf;

use crate::config::paths::get_user_data_dir;
use dockyard_domain::{
    AppSettings, AppSettingsPatch, ConnectionMode, DockerConnectionConfig, McpSettings, ThemeMode,
};

pub const DEFAULT_MCP_PORT: u16 = 47832;

fn get_settings_path() -> PathBuf {
    get_user_data_dir().join("settings.json")
}

pub fn generate_mcp_auth_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub fn default_settings() -> AppSettings {
    AppSettings::default()
}

pub fn load_settings() -> AppSettings {
    let file_path = get_settings_path();
    let Ok(raw) = fs::read_to_string(&file_path) else {
        return default_settings();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return default_settings();
    };
    let mut settings = default_settings();

    if let Some(conn) = val.get("connection") {
        if let Ok(parsed_conn) = serde_json::from_value::<DockerConnectionConfig>(conn.clone()) {
            settings.connection = parsed_conn;
        } else if let Some(mode_str) = conn.get("mode").and_then(|v| v.as_str()) {
            settings.connection.mode = match mode_str {
                "windows" => ConnectionMode::Windows,
                "wsl" => ConnectionMode::Wsl,
                "unix" => ConnectionMode::Unix,
                "custom" => ConnectionMode::Custom,
                _ => ConnectionMode::Auto,
            };
        }
    }

    if let Some(theme_val) = val.get("theme") {
        if let Ok(parsed_theme) = serde_json::from_value::<ThemeMode>(theme_val.clone()) {
            settings.theme = parsed_theme;
        }
    }

    if let Some(limit) = val.get("logBufferLimit").and_then(|v| v.as_u64()) {
        if limit >= 200 {
            settings.log_buffer_limit = limit as u32;
        }
    }

    if let Some(mcp) = val.get("mcp") {
        let enabled = mcp
            .get("enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let port = mcp
            .get("port")
            .and_then(|v| v.as_u64())
            .filter(|&p| (1024..=65535).contains(&p))
            .map(|p| p as u16)
            .unwrap_or(DEFAULT_MCP_PORT);
        let auth_token = mcp
            .get("authToken")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .filter(|s| !s.is_empty());
        settings.mcp = McpSettings {
            enabled,
            port,
            auth_token,
        };
    }

    if let Some(v) = val.get("launchAtStartup").and_then(|v| v.as_bool()) {
        settings.launch_at_startup = v;
    }
    if let Some(v) = val.get("startMinimized").and_then(|v| v.as_bool()) {
        settings.start_minimized = v;
    }
    if let Some(v) = val.get("minimizeToTrayOnClose").and_then(|v| v.as_bool()) {
        settings.minimize_to_tray_on_close = Some(v);
    }
    if let Some(v) = val.get("trayNotifications").and_then(|v| v.as_bool()) {
        settings.tray_notifications = Some(v);
    }
    if let Some(v) = val.get("volumeHelperImage").and_then(|v| v.as_str()) {
        let trimmed = v.trim();
        if !trimmed.is_empty() {
            settings.volume_helper_image = Some(trimmed.to_string());
        }
    }
    if let Some(v) = val.get("autoCheckUpdates").and_then(|v| v.as_bool()) {
        settings.auto_check_updates = Some(v);
    }

    settings
}

pub fn save_settings(partial: AppSettingsPatch) -> Result<AppSettings, String> {
    let mut next = load_settings();

    if let Some(conn) = partial.connection {
        next.connection = DockerConnectionConfig {
            mode: conn.mode.unwrap_or(next.connection.mode),
            wsl_distro: conn.wsl_distro.or(next.connection.wsl_distro),
            custom_host: conn.custom_host.or(next.connection.custom_host),
        };
    }
    if let Some(theme) = partial.theme {
        next.theme = theme;
    }
    if let Some(limit) = partial.log_buffer_limit {
        next.log_buffer_limit = limit.max(200);
    }
    if let Some(mcp) = partial.mcp {
        next.mcp = McpSettings {
            enabled: mcp.enabled.unwrap_or(next.mcp.enabled),
            port: mcp
                .port
                .filter(|&p| p >= 1024)
                .unwrap_or(next.mcp.port),
            auth_token: match mcp.auth_token {
                Some(t) if t.trim().is_empty() => None,
                Some(t) => Some(t),
                None => next.mcp.auth_token,
            },
        };
    }
    if let Some(v) = partial.launch_at_startup {
        next.launch_at_startup = v;
    }
    if let Some(v) = partial.start_minimized {
        next.start_minimized = v;
    }
    if let Some(v) = partial.minimize_to_tray_on_close {
        next.minimize_to_tray_on_close = Some(v);
    }
    if let Some(v) = partial.tray_notifications {
        next.tray_notifications = Some(v);
    }
    if let Some(v) = partial.volume_helper_image {
        let trimmed = v.trim();
        next.volume_helper_image = if trimmed.is_empty() {
            Some("auto".to_string())
        } else {
            Some(trimmed.to_string())
        };
    }
    if let Some(v) = partial.auto_check_updates {
        next.auto_check_updates = Some(v);
    }

    let file_path = get_settings_path();
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create settings dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&next)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&file_path, json).map_err(|e| format!("Failed to write settings: {e}"))?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::paths::{clear_user_data_dir, set_user_data_dir};

    #[test]
    fn settings_roundtrip_and_token_generation() {
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());

        let initial = load_settings();
        assert_eq!(initial.log_buffer_limit, 2000);
        assert!(initial.mcp.enabled);
        assert_eq!(initial.mcp.port, DEFAULT_MCP_PORT);
        assert!(!initial.launch_at_startup);
        assert!(!initial.start_minimized);
        assert_eq!(initial.minimize_to_tray_on_close, Some(true));
        assert_eq!(initial.tray_notifications, Some(true));
        assert_eq!(initial.auto_check_updates, Some(true));

        let token = generate_mcp_auth_token();
        assert_eq!(token.len(), 48);

        let updated = save_settings(AppSettingsPatch {
            launch_at_startup: Some(true),
            start_minimized: Some(true),
            minimize_to_tray_on_close: Some(false),
            auto_check_updates: Some(false),
            ..Default::default()
        })
        .unwrap();
        assert!(updated.launch_at_startup);
        assert!(updated.start_minimized);
        assert_eq!(updated.minimize_to_tray_on_close, Some(false));
        assert_eq!(updated.auto_check_updates, Some(false));

        let reloaded = load_settings();
        assert!(reloaded.launch_at_startup);
        assert!(reloaded.start_minimized);
        assert_eq!(reloaded.minimize_to_tray_on_close, Some(false));
        assert_eq!(reloaded.auto_check_updates, Some(false));

        clear_user_data_dir();
    }
}
