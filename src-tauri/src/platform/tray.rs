use std::sync::atomic::Ordering;
use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, SubmenuBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager};

use dockyard_core::config::settings::{load_settings, save_settings};
#[cfg(target_os = "windows")]
use dockyard_core::infrastructure::wsl::list_wsl_distros;
use dockyard_core::services::containers::list_containers;
use dockyard_domain::{
    AppSettingsPatch, ConnectionMode, ContainerState, DockerConnectionConfig,
    DockerConnectionConfigPatch, McpSettingsPatch,
};

use crate::events;
use crate::platform::startup::apply_launch_at_startup;
use crate::platform::window::{notify_tray, show_main_window, toggle_main_window};
use crate::state::AppState;

pub const TRAY_ID: &str = "dockyard-tray";

pub async fn build_tray_menu(
    app: &AppHandle,
    state: &AppState,
) -> Result<tauri::menu::Menu<tauri::Wry>, tauri::Error> {
    let status = state.docker.get_status().await;
    let settings = load_settings();
    let mcp_status = state.mcp.get_status().await;

    let running_count = if status.connected {
        list_containers(&state.docker, false)
            .await
            .map(|c| c.iter().filter(|x| x.state == ContainerState::Running).count())
            .unwrap_or(0)
    } else {
        0
    };

    let status_text = if status.connected {
        format!(
            "● Connected · {} ({running_count} running)",
            status.target_label
        )
    } else if status.connecting.unwrap_or(false) {
        format!("◌ {}", status.target_label)
    } else {
        format!("○ {}", status.target_label)
    };

    let win_visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(false);
    let show_label = if win_visible {
        "Hide Dockyard"
    } else {
        "Show Dockyard"
    };

    let status_item = MenuItemBuilder::with_id("tray:status", &status_text)
        .enabled(false)
        .build(app)?;
    let toggle_item = MenuItemBuilder::with_id("tray:toggle", show_label).build(app)?;

    let nav_sub = SubmenuBuilder::new(app, "Open Page")
        .item(&MenuItemBuilder::with_id("nav:dashboard", "Dashboard").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:hosts", "Hosts").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:containers", "Containers").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:stacks", "Stacks").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:logs", "Logs").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:images", "Images").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:volumes", "Volumes").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:networks", "Networks").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:terminal", "Host Terminal").build(app)?)
        .item(&MenuItemBuilder::with_id("nav:settings", "Settings").build(app)?)
        .build()?;

    #[allow(unused_mut)]
    let mut engine_sub = SubmenuBuilder::new(app, "Switch Engine").item(
        &CheckMenuItemBuilder::with_id("engine:auto", "Auto-Detect")
            .checked(status.mode == ConnectionMode::Auto)
            .build(app)?,
    );

    #[cfg(target_os = "windows")]
    {
        engine_sub = engine_sub.item(
            &CheckMenuItemBuilder::with_id("engine:windows", "Windows (docker_engine)")
                .checked(status.mode == ConnectionMode::Windows)
                .build(app)?,
        );

        let distros = list_wsl_distros().await;
        if !distros.is_empty() {
            engine_sub = engine_sub.separator();
            for d in distros {
                let tag = if d.state.as_deref() == Some("Stopped") {
                    "stopped"
                } else if d.has_docker_socket {
                    "ready"
                } else {
                    "no sock"
                };
                let checked = status.mode == ConnectionMode::Wsl
                    && status.wsl_distro.as_deref() == Some(d.name.as_str());
                let item = CheckMenuItemBuilder::with_id(
                    format!("engine:wsl:{}", d.name),
                    format!("WSL · {} ({tag})", d.name),
                )
                .checked(checked)
                .build(app)?;
                engine_sub = engine_sub.item(&item);
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        engine_sub = engine_sub.item(
            &CheckMenuItemBuilder::with_id("engine:unix", "Local Socket (docker.sock)")
                .checked(status.mode == ConnectionMode::Unix)
                .build(app)?,
        );
    }

    if !settings.ssh_targets.is_empty() {
        engine_sub = engine_sub.separator();
        for target in &settings.ssh_targets {
            let checked = status.mode == ConnectionMode::Ssh
                && status.ssh_target_id.as_deref() == Some(target.id.as_str());
            let item = CheckMenuItemBuilder::with_id(
                format!("engine:ssh:{}", target.id),
                format!("SSH · {}", target.name),
            )
            .checked(checked)
            .build(app)?;
            engine_sub = engine_sub.item(&item);
        }
    }

    let engine_submenu = engine_sub.build()?;

    let reconnect_item = MenuItemBuilder::with_id("tray:reconnect", "Reconnect Engine").build(app)?;

    let mcp_label = format!("MCP Server (:{})", settings.mcp.port);
    let mcp_toggle = CheckMenuItemBuilder::with_id("tray:mcp-toggle", &mcp_label)
        .checked(mcp_status.running)
        .build(app)?;
    let mcp_safe_mode = CheckMenuItemBuilder::with_id("tray:mcp-safe-mode", "MCP Safe Mode")
        .checked(settings.mcp.safe_mode)
        .build(app)?;
    let mcp_copy_config =
        MenuItemBuilder::with_id("tray:mcp-copy-config", "Copy MCP Config").build(app)?;
    let mcp_copy_endpoint =
        MenuItemBuilder::with_id("tray:mcp-copy-endpoint", "Copy MCP Endpoint URL").build(app)?;

    let startup_toggle = CheckMenuItemBuilder::with_id("tray:startup", "Launch at Startup")
        .checked(settings.launch_at_startup)
        .build(app)?;
    let minimized_toggle =
        CheckMenuItemBuilder::with_id("tray:start-minimized", "Start Minimized to Tray")
            .checked(settings.start_minimized)
            .enabled(settings.launch_at_startup)
            .build(app)?;

    let quit_item = MenuItemBuilder::with_id("tray:quit", "Quit Dockyard").build(app)?;

    let menu = MenuBuilder::new(app)
        .item(&status_item)
        .separator()
        .item(&toggle_item)
        .item(&nav_sub)
        .separator()
        .item(&engine_submenu)
        .item(&reconnect_item)
        .separator()
        .item(&mcp_toggle)
        .item(&mcp_safe_mode)
        .item(&mcp_copy_config)
        .item(&mcp_copy_endpoint)
        .separator()
        .item(&startup_toggle)
        .item(&minimized_toggle)
        .separator()
        .item(&quit_item)
        .build()?;

    let tooltip = if status.connected {
        format!(
            "Dockyard — {} · {running_count} running · MCP {}",
            status.target_label,
            if mcp_status.running {
                format!(":{}", mcp_status.port)
            } else {
                "off".to_string()
            }
        )
    } else {
        format!("Dockyard — {}", status.target_label)
    };
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tooltip));
    }

    Ok(menu)
}

pub async fn refresh_tray_menu(app: &AppHandle, state: &AppState) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        if let Ok(menu) = build_tray_menu(app, state).await {
            let _ = tray.set_menu(Some(menu));
        }
    }
}

pub fn init_tray(app: &AppHandle, state: AppState) -> Result<(), tauri::Error> {
    let icon = app
        .default_window_icon()
        .cloned()
        .expect("default window icon must be configured");

    let initial_menu = MenuBuilder::new(app)
        .item(
            &MenuItemBuilder::with_id("tray:status", "Dockyard — Starting...")
                .enabled(false)
                .build(app)?,
        )
        .separator()
        .item(&MenuItemBuilder::with_id("tray:toggle", "Show Dockyard").build(app)?)
        .item(&MenuItemBuilder::with_id("tray:quit", "Quit Dockyard").build(app)?)
        .build()?;

    let _tray = TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip("Dockyard — Connecting...")
        .menu(&initial_menu)
        .show_menu_on_left_click(false)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app, event| {
            let id = event.id().as_ref().to_string();
            let app_c = app.clone();
            let st = state.clone();
            tauri::async_runtime::spawn(async move {
                handle_tray_menu_action(&app_c, &st, &id).await;
            });
        })
        .build(app)?;

    Ok(())
}

pub fn build_mcp_config_json(url: &str, auth_token: Option<&str>) -> String {
    let mut server_config = serde_json::Map::new();
    server_config.insert(
        "type".to_string(),
        serde_json::Value::String("http".to_string()),
    );
    server_config.insert("url".to_string(), serde_json::Value::String(url.to_string()));
    if let Some(tok) = auth_token.map(str::trim).filter(|t| !t.is_empty()) {
        let mut headers = serde_json::Map::new();
        headers.insert(
            "Authorization".to_string(),
            serde_json::Value::String(format!("Bearer {tok}")),
        );
        server_config.insert("headers".to_string(), serde_json::Value::Object(headers));
    }
    let mut servers = serde_json::Map::new();
    servers.insert(
        "dockyard".to_string(),
        serde_json::Value::Object(server_config),
    );
    let mut root = serde_json::Map::new();
    root.insert("mcpServers".to_string(), serde_json::Value::Object(servers));
    serde_json::to_string_pretty(&serde_json::Value::Object(root)).unwrap_or_default()
}

async fn copy_text_to_clipboard(text: &str) {
    #[cfg(target_os = "windows")]
    {
        use std::process::Stdio;
        use tokio::io::AsyncWriteExt;

        let mut cmd = dockyard_core::infrastructure::wsl::hidden_command("powershell.exe");
        cmd.args([
            "-NoProfile",
            "-Command",
            "[Console]::InputEncoding = [System.Text.Encoding]::UTF8; Set-Clipboard -Value ([Console]::In.ReadToEnd())",
        ])
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

        if let Ok(mut child) = cmd.spawn() {
            if let Some(mut stdin) = child.stdin.take() {
                let _ = stdin.write_all(text.as_bytes()).await;
                let _ = stdin.shutdown().await;
            }
            let _ = child.wait().await;
        }
    }
    #[cfg(target_os = "linux")]
    {
        use std::process::Stdio;
        use tokio::io::AsyncWriteExt;

        let mut candidates: Vec<(&str, &[&str])> = Vec::new();
        if std::env::var("WAYLAND_DISPLAY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
        {
            candidates.push(("wl-copy", &[]));
        }
        candidates.push(("xclip", &["-selection", "clipboard"]));
        candidates.push(("xsel", &["--clipboard", "--input"]));

        for (bin, args) in candidates {
            if let Ok(mut child) = tokio::process::Command::new(bin)
                .args(args)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
            {
                if let Some(mut stdin) = child.stdin.take() {
                    let _ = stdin.write_all(text.as_bytes()).await;
                    let _ = stdin.shutdown().await;
                }
                if child.wait().await.is_ok_and(|s| s.success()) {
                    return;
                }
            }
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = text;
    }
}

async fn handle_tray_menu_action(app: &AppHandle, state: &AppState, id: &str) {
    if id == "tray:toggle" {
        toggle_main_window(app);
        refresh_tray_menu(app, state).await;
        return;
    }

    if let Some(page) = id.strip_prefix("nav:") {
        show_main_window(app);
        let _ = app.emit(events::WINDOW_NAVIGATE, page);
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "engine:auto"
        || id == "engine:windows"
        || id == "engine:unix"
        || id.starts_with("engine:wsl:")
        || id.starts_with("engine:ssh:")
    {
        let cfg = if id == "engine:auto" {
            DockerConnectionConfig {
                mode: ConnectionMode::Auto,
                ..Default::default()
            }
        } else if id == "engine:windows" {
            DockerConnectionConfig {
                mode: ConnectionMode::Windows,
                ..Default::default()
            }
        } else if id == "engine:unix" {
            DockerConnectionConfig {
                mode: ConnectionMode::Unix,
                ..Default::default()
            }
        } else if let Some(target_id) = id.strip_prefix("engine:ssh:") {
            let settings = load_settings();
            if let Some(target) = settings.ssh_targets.into_iter().find(|t| t.id == target_id) {
                DockerConnectionConfig {
                    mode: ConnectionMode::Ssh,
                    ssh_target_id: Some(target.id),
                    ssh_host: Some(target.url),
                    ssh_auth_method: Some(target.auth_method),
                    ssh_identity_file: target.identity_file,
                    ssh_remote_socket: target.remote_socket,
                    ..Default::default()
                }
            } else {
                DockerConnectionConfig {
                    mode: ConnectionMode::Ssh,
                    ssh_target_id: Some(target_id.to_string()),
                    ..Default::default()
                }
            }
        } else {
            let distro = id.trim_start_matches("engine:wsl:").to_string();
            DockerConnectionConfig {
                mode: ConnectionMode::Wsl,
                wsl_distro: Some(distro),
                ..Default::default()
            }
        };
        state.cleanup_active_sessions().await;
        let _ = save_settings(AppSettingsPatch {
            connection: Some(DockerConnectionConfigPatch {
                mode: Some(cfg.mode),
                wsl_distro: cfg.wsl_distro.clone(),
                custom_host: cfg.custom_host.clone(),
                ssh_target_id: cfg.ssh_target_id.clone(),
                ssh_host: cfg.ssh_host.clone(),
                ssh_auth_method: cfg.ssh_auth_method,
                ssh_identity_file: cfg.ssh_identity_file.clone(),
                ssh_remote_socket: cfg.ssh_remote_socket.clone(),
            }),
            ..Default::default()
        });
        let status = state.docker.connect(cfg).await;
        let _ = app.emit(events::SETTINGS_CHANGED, ());
        notify_tray(
            app,
            "Docker Engine",
            if status.connected {
                &status.target_label
            } else {
                status.error.as_deref().unwrap_or("Connection failed")
            },
        );
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:reconnect" {
        let settings = load_settings();
        let status = state.docker.connect(settings.connection).await;
        notify_tray(
            app,
            "Docker Engine Reconnect",
            if status.connected {
                &status.target_label
            } else {
                status.error.as_deref().unwrap_or("Offline")
            },
        );
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:mcp-toggle" {
        let current = load_settings();
        let next_enabled = !current.mcp.enabled;
        if let Ok(updated) = save_settings(AppSettingsPatch {
            mcp: Some(McpSettingsPatch {
                enabled: Some(next_enabled),
                ..Default::default()
            }),
            ..Default::default()
        }) {
            let st = state.mcp.apply_settings(updated.mcp).await;
            let _ = app.emit(events::SETTINGS_CHANGED, ());
            if let Some(err) = st.error {
                notify_tray(app, "MCP Server Error", &err);
            } else {
                let msg = if st.running {
                    format!("Listening on {}", st.url)
                } else {
                    "Stopped".to_string()
                };
                notify_tray(app, "MCP Server", &msg);
            }
        }
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:mcp-safe-mode" {
        let current = load_settings();
        let next_safe_mode = !current.mcp.safe_mode;
        if let Ok(updated) = save_settings(AppSettingsPatch {
            mcp: Some(McpSettingsPatch {
                safe_mode: Some(next_safe_mode),
                ..Default::default()
            }),
            ..Default::default()
        }) {
            let _ = state.mcp.apply_settings(updated.mcp).await;
            let _ = app.emit(events::SETTINGS_CHANGED, ());
            notify_tray(
                app,
                "MCP Safe Mode",
                if next_safe_mode {
                    "Enabled — destructive MCP calls require approval"
                } else {
                    "Disabled — destructive MCP calls run without approval"
                },
            );
        }
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:mcp-copy-config" {
        let st = state.mcp.get_status().await;
        let settings = load_settings();
        let json = build_mcp_config_json(&st.url, settings.mcp.auth_token.as_deref());
        copy_text_to_clipboard(&json).await;
        notify_tray(
            app,
            "MCP Config Copied",
            &format!("Copied MCP JSON config for {}", st.url),
        );
        return;
    }

    if id == "tray:mcp-copy-endpoint" {
        let st = state.mcp.get_status().await;
        copy_text_to_clipboard(&st.url).await;
        notify_tray(app, "MCP Endpoint Copied", &st.url);
        return;
    }

    if id == "tray:startup" {
        let current = load_settings();
        let next_enabled = !current.launch_at_startup;
        if let Ok(updated) = save_settings(AppSettingsPatch {
            launch_at_startup: Some(next_enabled),
            ..Default::default()
        }) {
            apply_launch_at_startup(updated.launch_at_startup, updated.start_minimized);
            let _ = app.emit(events::SETTINGS_CHANGED, ());
        }
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:start-minimized" {
        let current = load_settings();
        let next_min = !current.start_minimized;
        if let Ok(updated) = save_settings(AppSettingsPatch {
            start_minimized: Some(next_min),
            ..Default::default()
        }) {
            apply_launch_at_startup(updated.launch_at_startup, updated.start_minimized);
            let _ = app.emit(events::SETTINGS_CHANGED, ());
        }
        refresh_tray_menu(app, state).await;
        return;
    }

    if id == "tray:quit" {
        state.is_quitting.store(true, Ordering::SeqCst);
        state.shutdown().await;
        app.exit(0);
    }
}

#[cfg(test)]
mod tests {
    use super::build_mcp_config_json;

    #[test]
    fn builds_mcp_config_json_with_and_without_token() {
        let no_auth = build_mcp_config_json("http://127.0.0.1:47832/mcp", None);
        let parsed_no_auth: serde_json::Value = serde_json::from_str(&no_auth).unwrap();
        assert_eq!(parsed_no_auth["mcpServers"]["dockyard"]["type"], "http");
        assert_eq!(
            parsed_no_auth["mcpServers"]["dockyard"]["url"],
            "http://127.0.0.1:47832/mcp"
        );
        assert!(parsed_no_auth["mcpServers"]["dockyard"]
            .get("headers")
            .is_none());

        let blank_auth = build_mcp_config_json("http://127.0.0.1:47832/mcp", Some("   "));
        let parsed_blank: serde_json::Value = serde_json::from_str(&blank_auth).unwrap();
        assert!(parsed_blank["mcpServers"]["dockyard"]
            .get("headers")
            .is_none());

        let with_auth = build_mcp_config_json("http://127.0.0.1:47832/mcp", Some("secret-tok"));
        let parsed_auth: serde_json::Value = serde_json::from_str(&with_auth).unwrap();
        assert_eq!(
            parsed_auth["mcpServers"]["dockyard"]["headers"]["Authorization"],
            "Bearer secret-tok"
        );
    }
}
