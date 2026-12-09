use std::sync::atomic::Ordering;
use tauri::{App, Emitter, Manager, Window, WindowEvent};
use tokio::sync::broadcast;

use dockyard_core::config::settings::{load_settings, save_settings};
use dockyard_domain::{
    AppSettingsPatch, ConnectionMode, DockerConnectionConfigPatch, EngineUpdateStage,
    StackOpStatusEvent, StackOutputChunk,
};
use dockyard_mcp::approval::McpApprovalEvent;

use crate::events;
use crate::platform::startup::apply_launch_at_startup;
use crate::platform::tray::{init_tray, refresh_tray_menu};
use crate::platform::window::{
    apply_window_icon, notify_close_to_tray_once, notify_tray, show_main_window,
};
use crate::state::AppState;

pub fn setup_app(
    app: &mut App,
    app_state: AppState,
    mut stack_out_rx: broadcast::Receiver<StackOutputChunk>,
    mut stack_status_rx: broadcast::Receiver<StackOpStatusEvent>,
    has_autostart: bool,
    has_minimized: bool,
) -> Result<(), Box<dyn std::error::Error>> {
    let handle = app.handle().clone();
    let settings = load_settings();

    if settings.launch_at_startup {
        apply_launch_at_startup(true, settings.start_minimized);
    }

    let tray_ok = match init_tray(&handle, app_state.clone()) {
        Ok(()) => true,
        Err(err) => {
            #[cfg(target_os = "linux")]
            {
                eprintln!("[Dockyard] Warning: system tray unavailable ({err}); continuing without tray icon.");
                false
            }
            #[cfg(not(target_os = "linux"))]
            {
                return Err(Box::new(err));
            }
        }
    };

    if let Some(win) = handle.get_webview_window("main") {
        apply_window_icon(&win);
    }

    let start_minimized = tray_ok && (has_minimized || (has_autostart && settings.start_minimized));
    if start_minimized {
        notify_tray(
            &handle,
            "Dockyard started in background",
            "Running in the system tray. Right-click the tray icon for quick actions.",
        );
    } else {
        show_main_window(&handle);
    }

    // Forward Docker events
    let mut evt_rx = app_state.docker.subscribe_events();
    let app_evt = handle.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(evt) = evt_rx.recv().await {
            let _ = app_evt.emit(events::ENGINE_EVENT, evt);
        }
    });

    // Forward Engine status changes, auto-launch stacks & update tray
    let mut status_rx = app_state.docker.subscribe_status();
    let app_st = handle.clone();
    let state_st = app_state.clone();
    tauri::async_runtime::spawn(async move {
        let mut was_connected = false;
        while let Ok(st) = status_rx.recv().await {
            let _ = app_st.emit(events::ENGINE_STATUS_CHANGED, st.clone());
            if st.connected {
                if st.mode == ConnectionMode::Auto {
                    if let Some(ref distro) = st.wsl_distro {
                        let current = load_settings();
                        if current.connection.mode == ConnectionMode::Auto
                            && current.connection.wsl_distro.as_deref() != Some(distro.as_str())
                        {
                            let _ = save_settings(AppSettingsPatch {
                                connection: Some(DockerConnectionConfigPatch {
                                    mode: None,
                                    wsl_distro: Some(distro.clone()),
                                    custom_host: None,
                                    ..Default::default()
                                }),
                                ..Default::default()
                            });
                        }
                    }
                }
                if !was_connected {
                    notify_tray(&app_st, "Docker Engine Connected", &st.target_label);
                }
                was_connected = true;
                let launched = state_st.stacks.auto_launch_stacks(&state_st.docker).await;
                if launched > 0 {
                    notify_tray(
                        &app_st,
                        "Auto-Launch Stacks",
                        &format!("Started {launched} stack(s) on {}", st.target_label),
                    );
                }
            } else {
                if was_connected {
                    state_st.cleanup_active_sessions().await;
                    if !st.connecting.unwrap_or(false) {
                        notify_tray(
                            &app_st,
                            "Docker Engine Disconnected",
                            st.error.as_deref().unwrap_or("Attempting to reconnect..."),
                        );
                    }
                }
                was_connected = false;
                state_st.stacks.reset_auto_launch_tracking().await;
            }
            refresh_tray_menu(&app_st, &state_st).await;
        }
    });

    // Forward Stack output & status events
    let app_sout = handle.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(chunk) = stack_out_rx.recv().await {
            let _ = app_sout.emit(events::STACKS_OUTPUT, chunk);
        }
    });
    let app_sstat = handle.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(evt) = stack_status_rx.recv().await {
            let _ = app_sstat.emit(events::STACKS_OP_STATUS, evt);
        }
    });

    // Forward Docker Engine Update output & status events
    let mut engine_update_out_rx = app_state.engine_updater.subscribe_output();
    let app_eu_out = handle.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(chunk) = engine_update_out_rx.recv().await {
            let _ = app_eu_out.emit(events::ENGINE_UPDATE_OUTPUT, chunk);
        }
    });
    let mut engine_update_status_rx = app_state.engine_updater.subscribe_status();
    let app_eu_stat = handle.clone();
    let state_eu_stat = app_state.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(evt) = engine_update_status_rx.recv().await {
            let stage = evt.stage;
            let body = match stage {
                EngineUpdateStage::Completed => {
                    if let (Some(prev), Some(next)) = (&evt.previous_version, &evt.new_version) {
                        Some(format!("Updated v{prev} → v{next}"))
                    } else {
                        Some(
                            evt.message
                                .clone()
                                .unwrap_or_else(|| "Docker Engine updated successfully.".to_string()),
                        )
                    }
                }
                EngineUpdateStage::Failed => Some(
                    evt.error
                        .clone()
                        .unwrap_or_else(|| "Check Dockyard for details.".to_string()),
                ),
                _ => None,
            };
            let _ = app_eu_stat.emit(events::ENGINE_UPDATE_STATUS, evt);
            if matches!(
                stage,
                EngineUpdateStage::Completed | EngineUpdateStage::Failed
            ) {
                refresh_tray_menu(&app_eu_stat, &state_eu_stat).await;
                if let Some(msg) = body {
                    let title = if stage == EngineUpdateStage::Completed {
                        "Docker Engine Updated"
                    } else {
                        "Docker Engine Update Failed"
                    };
                    notify_tray(&app_eu_stat, title, &msg);
                }
            }
        }
    });

    // Forward MCP Safe Mode approval events
    let mut mcp_rx = app_state.mcp.subscribe_approvals();
    let app_mcp = handle.clone();
    tauri::async_runtime::spawn(async move {
        while let Ok(evt) = mcp_rx.recv().await {
            match evt {
                McpApprovalEvent::Requested(req) => {
                    let body = format!("{} — {}", req.tool_name, req.summary);
                    let _ = app_mcp.emit(events::MCP_APPROVAL_REQUESTED, req);
                    show_main_window(&app_mcp);
                    notify_tray(&app_mcp, "MCP Approval Required", &body);
                }
                McpApprovalEvent::Resolved(res) => {
                    let _ = app_mcp.emit(events::MCP_APPROVAL_RESOLVED, res);
                }
            }
        }
    });

    // Connect Docker Engine & start MCP HTTP server in background
    let state_boot = app_state.clone();
    let app_boot = handle.clone();
    tauri::async_runtime::spawn(async move {
        let (_, mcp_res) = tokio::join!(
            state_boot.docker.connect(settings.connection),
            state_boot.mcp.apply_settings(settings.mcp)
        );
        if let Some(err) = mcp_res.error {
            notify_tray(&app_boot, "MCP Server Error", &err);
        }
        refresh_tray_menu(&app_boot, &state_boot).await;
    });

    crate::commands::updater::spawn_periodic_update_checker(handle, app_state.is_quitting);

    Ok(())
}

pub fn handle_window_event(window: &Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        let state = window.state::<AppState>();
        if state.is_quitting.load(Ordering::SeqCst) {
            return;
        }
        let settings = load_settings();
        if settings.minimize_to_tray_on_close.unwrap_or(true) {
            api.prevent_close();
            let _ = window.hide();
            notify_close_to_tray_once(window.app_handle());
            let app_c = window.app_handle().clone();
            let st_c = state.inner().clone();
            tauri::async_runtime::spawn(async move {
                refresh_tray_menu(&app_c, &st_c).await;
            });
        } else {
            state.is_quitting.store(true, Ordering::SeqCst);
            let st_c = state.inner().clone();
            let app_c = window.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                st_c.shutdown().await;
                app_c.exit(0);
            });
        }
    }
}
