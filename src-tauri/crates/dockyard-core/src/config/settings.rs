use rand::RngCore;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;

use crate::config::paths::get_user_data_dir;
use crate::config::ssh_secrets;
use dockyard_domain::{
    AppSettings, AppSettingsPatch, ConnectionMode, DockerConnectionConfig, McpSettings,
    SshAuthMethod, SshEngineTarget, ThemeColor, ThemeMode, ThemeStyle,
};

pub const DEFAULT_MCP_PORT: u16 = 47832;
pub const DEFAULT_MCP_APPROVAL_TIMEOUT_SECS: u64 = 120;
pub const MIN_MCP_APPROVAL_TIMEOUT_SECS: u64 = 15;
pub const MAX_MCP_APPROVAL_TIMEOUT_SECS: u64 = 600;

fn clamp_approval_timeout(secs: u64) -> u64 {
    secs.clamp(MIN_MCP_APPROVAL_TIMEOUT_SECS, MAX_MCP_APPROVAL_TIMEOUT_SECS)
}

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
                "ssh" => ConnectionMode::Ssh,
                "custom" => ConnectionMode::Custom,
                _ => ConnectionMode::Auto,
            };
        }
    }

    if let Some(targets_val) = val.get("sshTargets") {
        if let Ok(parsed_targets) = serde_json::from_value::<Vec<SshEngineTarget>>(targets_val.clone()) {
            settings.ssh_targets = enrich_ssh_targets(normalize_ssh_targets(parsed_targets));
        }
    }

    if let Some(theme_val) = val.get("theme") {
        if let Ok(parsed_theme) = serde_json::from_value::<ThemeMode>(theme_val.clone()) {
            settings.theme = parsed_theme;
        }
    }

    if let Some(style_val) = val.get("themeStyle") {
        if let Ok(parsed_style) = serde_json::from_value::<ThemeStyle>(style_val.clone()) {
            settings.theme_style = parsed_style;
        }
    }

    if let Some(color_val) = val.get("themeColor") {
        if let Ok(parsed_color) = serde_json::from_value::<ThemeColor>(color_val.clone()) {
            settings.theme_color = parsed_color;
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
        let safe_mode = mcp
            .get("safeMode")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let redact_secrets = mcp
            .get("redactSecrets")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        let approval_timeout_secs = mcp
            .get("approvalTimeoutSecs")
            .and_then(|v| v.as_u64())
            .map(clamp_approval_timeout)
            .unwrap_or(DEFAULT_MCP_APPROVAL_TIMEOUT_SECS);
        settings.mcp = McpSettings {
            enabled,
            port,
            auth_token,
            safe_mode,
            redact_secrets,
            approval_timeout_secs,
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
    if let Some(v) = val.get("autoCheckEngineUpdates").and_then(|v| v.as_bool()) {
        settings.auto_check_engine_updates = Some(v);
    }
    if let Some(v) = val.get("autoUpdateEngine").and_then(|v| v.as_bool()) {
        settings.auto_update_engine = Some(v);
    }
    if let Some(map_val) = val.get("dismissedEngineVersions") {
        if let Ok(parsed) = serde_json::from_value::<HashMap<String, String>>(map_val.clone()) {
            settings.dismissed_engine_versions = normalize_dismissed_engine_versions(parsed);
        }
    }
    if let Some(v) = val.get("redactSecretsInUi").and_then(|v| v.as_bool()) {
        settings.redact_secrets_in_ui = Some(v);
    }

    settings
}

fn normalize_dismissed_engine_versions(
    map: HashMap<String, String>,
) -> HashMap<String, String> {
    map.into_iter()
        .filter_map(|(k, v)| {
            let key = k.trim().to_string();
            let val = v.trim().to_string();
            if key.is_empty() || val.is_empty() {
                None
            } else {
                Some((key, val))
            }
        })
        .collect()
}

fn clean_opt(val: Option<String>) -> Option<String> {
    val.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

fn normalize_ssh_targets(targets: Vec<SshEngineTarget>) -> Vec<SshEngineTarget> {
    targets
        .into_iter()
        .filter_map(|t| {
            let id = t.id.trim().to_string();
            let url = t.url.trim().to_string();
            if id.is_empty() || url.is_empty() {
                return None;
            }
            let name = {
                let n = t.name.trim();
                if n.is_empty() { url.clone() } else { n.to_string() }
            };
            Some(SshEngineTarget {
                id,
                name,
                url,
                auth_method: t.auth_method,
                identity_file: clean_opt(t.identity_file),
                remote_socket: clean_opt(t.remote_socket),
                has_saved_password: None,
                has_saved_passphrase: None,
            })
        })
        .collect()
}

fn enrich_ssh_targets(targets: Vec<SshEngineTarget>) -> Vec<SshEngineTarget> {
    targets
        .into_iter()
        .map(|mut t| {
            t.has_saved_password = Some(ssh_secrets::has_password(&t.id));
            t.has_saved_passphrase = Some(ssh_secrets::has_passphrase(&t.id));
            t
        })
        .collect()
}

pub fn save_settings(partial: AppSettingsPatch) -> Result<AppSettings, String> {
    let mut next = load_settings();

    if let Some(conn) = partial.connection {
        let is_ssh_switch = conn.mode == Some(ConnectionMode::Ssh);
        next.connection = DockerConnectionConfig {
            mode: conn.mode.unwrap_or(next.connection.mode),
            wsl_distro: conn.wsl_distro.or(next.connection.wsl_distro),
            custom_host: conn.custom_host.or(next.connection.custom_host),
            ssh_target_id: if is_ssh_switch {
                clean_opt(conn.ssh_target_id)
            } else {
                conn.ssh_target_id.or(next.connection.ssh_target_id)
            },
            ssh_host: if is_ssh_switch {
                clean_opt(conn.ssh_host)
            } else {
                conn.ssh_host.or(next.connection.ssh_host)
            },
            ssh_auth_method: if is_ssh_switch {
                conn.ssh_auth_method
            } else {
                conn.ssh_auth_method.or(next.connection.ssh_auth_method)
            },
            ssh_identity_file: if is_ssh_switch {
                clean_opt(conn.ssh_identity_file)
            } else {
                conn.ssh_identity_file.or(next.connection.ssh_identity_file)
            },
            ssh_remote_socket: if is_ssh_switch {
                clean_opt(conn.ssh_remote_socket)
            } else {
                conn.ssh_remote_socket.or(next.connection.ssh_remote_socket)
            },
            ssh_password: None,
            ssh_passphrase: None,
        };
    }
    if let Some(targets) = partial.ssh_targets {
        let normalized = normalize_ssh_targets(targets);
        let valid_ids: HashSet<String> = normalized.iter().map(|t| t.id.clone()).collect();
        let _ = ssh_secrets::prune_orphaned_passwords(&valid_ids);
        for target in &normalized {
            match target.auth_method {
                SshAuthMethod::Key => {
                    let _ = ssh_secrets::delete_password(&target.id);
                }
                SshAuthMethod::Password => {
                    let _ = ssh_secrets::delete_passphrase(&target.id);
                }
            }
        }
        next.ssh_targets = normalized;
    } else {
        // Strip runtime-only flags before persisting settings.json
        next.ssh_targets = normalize_ssh_targets(next.ssh_targets);
    }
    if let Some(theme) = partial.theme {
        next.theme = theme;
    }
    if let Some(theme_style) = partial.theme_style {
        next.theme_style = theme_style;
    }
    if let Some(theme_color) = partial.theme_color {
        next.theme_color = theme_color;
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
            safe_mode: mcp.safe_mode.unwrap_or(next.mcp.safe_mode),
            redact_secrets: mcp.redact_secrets.unwrap_or(next.mcp.redact_secrets),
            approval_timeout_secs: mcp
                .approval_timeout_secs
                .map(clamp_approval_timeout)
                .unwrap_or(next.mcp.approval_timeout_secs),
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
    if let Some(v) = partial.auto_check_engine_updates {
        next.auto_check_engine_updates = Some(v);
    }
    if let Some(v) = partial.auto_update_engine {
        next.auto_update_engine = Some(v);
    }
    if let Some(map) = partial.dismissed_engine_versions {
        next.dismissed_engine_versions = normalize_dismissed_engine_versions(map);
    }
    if let Some(v) = partial.redact_secrets_in_ui {
        next.redact_secrets_in_ui = Some(v);
    }

    let file_path = get_settings_path();
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create settings dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&next)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&file_path, json).map_err(|e| format!("Failed to write settings: {e}"))?;
    next.ssh_targets = enrich_ssh_targets(next.ssh_targets);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::paths::{USER_DATA_DIR_TEST_LOCK, clear_user_data_dir, set_user_data_dir};

    #[test]
    fn settings_roundtrip_and_token_generation() {
        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());

        let initial = load_settings();
        assert_eq!(initial.log_buffer_limit, 2000);
        assert!(initial.mcp.enabled);
        assert_eq!(initial.mcp.port, DEFAULT_MCP_PORT);
        assert!(initial.mcp.safe_mode);
        assert!(initial.mcp.redact_secrets);
        assert_eq!(initial.mcp.approval_timeout_secs, DEFAULT_MCP_APPROVAL_TIMEOUT_SECS);
        assert_eq!(initial.redact_secrets_in_ui, Some(true));
        assert!(!initial.launch_at_startup);
        assert!(!initial.start_minimized);
        assert_eq!(initial.minimize_to_tray_on_close, Some(true));
        assert_eq!(initial.tray_notifications, Some(true));
        assert_eq!(initial.auto_check_updates, Some(true));
        assert_eq!(initial.auto_check_engine_updates, Some(true));
        assert_eq!(initial.auto_update_engine, Some(false));
        assert!(initial.dismissed_engine_versions.is_empty());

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

    #[test]
    fn ssh_targets_roundtrip_and_non_sticky_switching() {
        use dockyard_domain::DockerConnectionConfigPatch;

        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());
        ssh_secrets::clear_session_passwords();

        let saved = save_settings(AppSettingsPatch {
            ssh_targets: Some(vec![
                SshEngineTarget {
                    id: " vps-1 ".into(),
                    name: " Prod VPS ".into(),
                    url: " ssh://deploy@1.2.3.4 ".into(),
                    auth_method: SshAuthMethod::Password,
                    identity_file: Some("  ".into()),
                    remote_socket: Some(" /var/run/docker.sock ".into()),
                    has_saved_password: None,
                    has_saved_passphrase: None,
                },
                SshEngineTarget {
                    id: "".into(),
                    name: "Invalid".into(),
                    url: "ssh://bad".into(),
                    auth_method: SshAuthMethod::Key,
                    identity_file: None,
                    remote_socket: None,
                    has_saved_password: None,
                    has_saved_passphrase: None,
                },
            ]),
            connection: Some(DockerConnectionConfigPatch {
                mode: Some(ConnectionMode::Ssh),
                ssh_target_id: Some("vps-1".into()),
                ssh_auth_method: Some(SshAuthMethod::Password),
                ..Default::default()
            }),
            ..Default::default()
        })
        .unwrap();

        assert_eq!(saved.ssh_targets.len(), 1);
        assert_eq!(saved.ssh_targets[0].id, "vps-1");
        assert_eq!(saved.ssh_targets[0].name, "Prod VPS");
        assert_eq!(saved.ssh_targets[0].auth_method, SshAuthMethod::Password);
        assert_eq!(saved.ssh_targets[0].has_saved_password, Some(false));
        assert_eq!(saved.ssh_targets[0].has_saved_passphrase, Some(false));
        assert_eq!(saved.ssh_targets[0].identity_file, None);
        assert_eq!(saved.connection.mode, ConnectionMode::Ssh);
        assert_eq!(saved.connection.ssh_target_id.as_deref(), Some("vps-1"));
        assert_eq!(saved.connection.ssh_auth_method, Some(SshAuthMethod::Password));

        ssh_secrets::set_password("vps-1", "pw-123", true).unwrap();
        assert_eq!(load_settings().ssh_targets[0].has_saved_password, Some(true));

        // Switching a key target preserves its passphrase; switching it to password clears the passphrase
        ssh_secrets::set_passphrase("vps-key", "pp-456", true).unwrap();
        let with_key = save_settings(AppSettingsPatch {
            ssh_targets: Some(vec![
                SshEngineTarget {
                    id: "vps-1".into(),
                    name: "Prod VPS".into(),
                    url: "ssh://deploy@1.2.3.4".into(),
                    auth_method: SshAuthMethod::Password,
                    identity_file: None,
                    remote_socket: Some("/var/run/docker.sock".into()),
                    has_saved_password: None,
                    has_saved_passphrase: None,
                },
                SshEngineTarget {
                    id: "vps-key".into(),
                    name: "Key VPS".into(),
                    url: "ssh://deploy@5.6.7.8".into(),
                    auth_method: SshAuthMethod::Key,
                    identity_file: Some("~/.ssh/id_ed25519".into()),
                    remote_socket: None,
                    has_saved_password: None,
                    has_saved_passphrase: None,
                },
            ]),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(with_key.ssh_targets[1].has_saved_passphrase, Some(true));
        assert!(ssh_secrets::has_passphrase("vps-key"));

        let switched_to_pw = save_settings(AppSettingsPatch {
            ssh_targets: Some(vec![SshEngineTarget {
                id: "vps-key".into(),
                name: "Key VPS".into(),
                url: "ssh://deploy@5.6.7.8".into(),
                auth_method: SshAuthMethod::Password,
                identity_file: None,
                remote_socket: None,
                has_saved_password: None,
                has_saved_passphrase: None,
            }]),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(switched_to_pw.ssh_targets[0].has_saved_passphrase, Some(false));
        assert!(!ssh_secrets::has_passphrase("vps-key"));

        // Switching to ad-hoc SSH clears prior ssh_target_id
        let ad_hoc = save_settings(AppSettingsPatch {
            connection: Some(DockerConnectionConfigPatch {
                mode: Some(ConnectionMode::Ssh),
                ssh_host: Some("ssh://ops@other-vps".into()),
                ..Default::default()
            }),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(ad_hoc.connection.ssh_target_id, None);
        assert_eq!(ad_hoc.connection.ssh_auth_method, None);
        assert_eq!(ad_hoc.connection.ssh_host.as_deref(), Some("ssh://ops@other-vps"));

        // Switching to WSL does not erase saved ssh_targets
        let wsl = save_settings(AppSettingsPatch {
            connection: Some(DockerConnectionConfigPatch {
                mode: Some(ConnectionMode::Wsl),
                wsl_distro: Some("Ubuntu".into()),
                ..Default::default()
            }),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(wsl.connection.mode, ConnectionMode::Wsl);
        assert_eq!(wsl.connection.wsl_distro.as_deref(), Some("Ubuntu"));
        assert_eq!(load_settings().ssh_targets.len(), 1);

        ssh_secrets::clear_session_passwords();
        clear_user_data_dir();
    }

    #[test]
    fn mcp_safety_and_redaction_settings_roundtrip_and_clamp() {
        use dockyard_domain::McpSettingsPatch;

        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());

        let updated = save_settings(AppSettingsPatch {
            redact_secrets_in_ui: Some(false),
            mcp: Some(McpSettingsPatch {
                safe_mode: Some(false),
                redact_secrets: Some(false),
                approval_timeout_secs: Some(9999),
                ..Default::default()
            }),
            ..Default::default()
        })
        .unwrap();

        assert_eq!(updated.redact_secrets_in_ui, Some(false));
        assert!(!updated.mcp.safe_mode);
        assert!(!updated.mcp.redact_secrets);
        assert_eq!(updated.mcp.approval_timeout_secs, MAX_MCP_APPROVAL_TIMEOUT_SECS);

        let clamped_low = save_settings(AppSettingsPatch {
            mcp: Some(McpSettingsPatch {
                approval_timeout_secs: Some(2),
                ..Default::default()
            }),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(clamped_low.mcp.approval_timeout_secs, MIN_MCP_APPROVAL_TIMEOUT_SECS);

        let reloaded = load_settings();
        assert_eq!(reloaded.redact_secrets_in_ui, Some(false));
        assert!(!reloaded.mcp.safe_mode);
        assert!(!reloaded.mcp.redact_secrets);
        assert_eq!(reloaded.mcp.approval_timeout_secs, MIN_MCP_APPROVAL_TIMEOUT_SECS);

        clear_user_data_dir();
    }

    #[test]
    fn engine_update_settings_roundtrip_and_normalization() {
        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());

        let mut dismissed = HashMap::new();
        dismissed.insert(" wsl:Ubuntu ".to_string(), " 28.1.0 ".to_string());
        dismissed.insert("   ".to_string(), "28.1.0".to_string());
        dismissed.insert("ssh:prod".to_string(), "  ".to_string());

        let saved = save_settings(AppSettingsPatch {
            auto_check_engine_updates: Some(false),
            auto_update_engine: Some(true),
            dismissed_engine_versions: Some(dismissed),
            ..Default::default()
        })
        .unwrap();

        assert_eq!(saved.auto_check_engine_updates, Some(false));
        assert_eq!(saved.auto_update_engine, Some(true));
        assert_eq!(saved.dismissed_engine_versions.len(), 1);
        assert_eq!(
            saved.dismissed_engine_versions.get("wsl:Ubuntu").map(String::as_str),
            Some("28.1.0")
        );

        let reloaded = load_settings();
        assert_eq!(reloaded.auto_check_engine_updates, Some(false));
        assert_eq!(reloaded.auto_update_engine, Some(true));
        assert_eq!(reloaded.dismissed_engine_versions.len(), 1);
        assert_eq!(
            reloaded.dismissed_engine_versions.get("wsl:Ubuntu").map(String::as_str),
            Some("28.1.0")
        );

        clear_user_data_dir();
    }

    #[test]
    fn theme_style_and_color_roundtrip_and_defaults() {
        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());

        let defaults = load_settings();
        assert_eq!(defaults.theme, ThemeMode::Dark);
        assert_eq!(defaults.theme_style, ThemeStyle::Aesthetic);
        assert_eq!(defaults.theme_color, ThemeColor::PastelBlue);

        // Legacy settings.json without themeStyle/themeColor falls back to defaults
        let settings_file = tmp.path().join("settings.json");
        fs::write(&settings_file, r#"{"theme":"light","logBufferLimit":1500}"#).unwrap();
        let legacy = load_settings();
        assert_eq!(legacy.theme, ThemeMode::Light);
        assert_eq!(legacy.theme_style, ThemeStyle::Aesthetic);
        assert_eq!(legacy.theme_color, ThemeColor::PastelBlue);

        // Saving Retro + ArcadeRose persists across reloads and unrelated patches
        let saved = save_settings(AppSettingsPatch {
            theme: Some(ThemeMode::Dark),
            theme_style: Some(ThemeStyle::Retro),
            theme_color: Some(ThemeColor::ArcadeRose),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(saved.theme_style, ThemeStyle::Retro);
        assert_eq!(saved.theme_color, ThemeColor::ArcadeRose);

        let after_unrelated = save_settings(AppSettingsPatch {
            log_buffer_limit: Some(3000),
            ..Default::default()
        })
        .unwrap();
        assert_eq!(after_unrelated.theme_style, ThemeStyle::Retro);
        assert_eq!(after_unrelated.theme_color, ThemeColor::ArcadeRose);

        let reloaded = load_settings();
        assert_eq!(reloaded.theme, ThemeMode::Dark);
        assert_eq!(reloaded.theme_style, ThemeStyle::Retro);
        assert_eq!(reloaded.theme_color, ThemeColor::ArcadeRose);
        assert_eq!(reloaded.log_buffer_limit, 3000);

        clear_user_data_dir();
    }
}
