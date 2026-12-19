use tauri::{AppHandle, State};

use dockyard_core::config::settings::{load_settings, save_settings};
use dockyard_core::config::ssh_secrets;
use dockyard_core::infrastructure::ssh::{list_ssh_config_hosts, test_ssh_target};
use dockyard_core::infrastructure::wsl::list_wsl_distros;
use dockyard_core::services::daemon_config::{
    get_daemon_config, restart_daemon, save_daemon_config,
};
use dockyard_core::services::system::{
    get_disk_usage, get_engine_stats_snapshot, get_system_info,
};
use dockyard_domain::{
    AppSettings, AppSettingsPatch, DaemonConfigInfo, DockerConnectionConfig,
    DockerConnectionConfigPatch, DockerEngineStatus, EngineStatsSnapshot,
    EngineUpdateCheckResult, EngineUpdateRuntimeSnapshot, EngineUpdateStartRequest,
    RestartDaemonResult, SaveDaemonConfigRequest, SaveDaemonConfigResult, SshConfigHostInfo,
    SshTargetTestRequest, SshTargetTestResult, SystemDiskUsage, SystemInfo, WslDistroInfo,
};

use crate::platform::tray::refresh_tray_menu;
use crate::state::AppState;

#[tauri::command]
pub async fn engine_status(state: State<'_, AppState>) -> Result<DockerEngineStatus, String> {
    Ok(state.docker.get_status().await)
}

#[tauri::command]
pub async fn engine_info(state: State<'_, AppState>) -> Result<SystemInfo, String> {
    get_system_info(&state.docker).await
}

#[tauri::command]
pub async fn engine_df(state: State<'_, AppState>) -> Result<SystemDiskUsage, String> {
    get_disk_usage(&state.docker).await
}

#[tauri::command]
pub async fn engine_stats_snapshot(
    state: State<'_, AppState>,
) -> Result<EngineStatsSnapshot, String> {
    get_engine_stats_snapshot(&state.docker).await
}

#[tauri::command]
pub async fn engine_switch(
    app: AppHandle,
    state: State<'_, AppState>,
    config: DockerConnectionConfig,
) -> Result<DockerEngineStatus, String> {
    if state.engine_updater.is_running().await {
        return Err("Cannot switch Docker Engine while an engine update is in progress.".to_string());
    }
    state.cleanup_active_sessions().await;
    let _ = save_settings(AppSettingsPatch {
        connection: Some(DockerConnectionConfigPatch {
            mode: Some(config.mode),
            wsl_distro: config.wsl_distro.clone(),
            custom_host: config.custom_host.clone(),
            ssh_target_id: config.ssh_target_id.clone(),
            ssh_host: config.ssh_host.clone(),
            ssh_auth_method: config.ssh_auth_method,
            ssh_identity_file: config.ssh_identity_file.clone(),
            ssh_remote_socket: config.ssh_remote_socket.clone(),
        }),
        ..Default::default()
    });
    let res = state.docker.connect(config).await;
    refresh_tray_menu(&app, &state).await;
    Ok(res)
}

#[tauri::command]
pub async fn engine_wsl_distros() -> Result<Vec<WslDistroInfo>, String> {
    Ok(list_wsl_distros().await)
}

#[tauri::command]
pub async fn engine_ssh_config_hosts() -> Result<Vec<SshConfigHostInfo>, String> {
    Ok(list_ssh_config_hosts())
}

#[tauri::command]
pub async fn engine_ssh_test(req: SshTargetTestRequest) -> Result<SshTargetTestResult, String> {
    Ok(test_ssh_target(&req).await)
}

#[tauri::command]
pub async fn engine_ssh_set_password(
    target_id: String,
    password: String,
    remember: bool,
) -> Result<(), String> {
    ssh_secrets::set_password(&target_id, &password, remember)
}

#[tauri::command]
pub async fn engine_ssh_clear_password(target_id: String) -> Result<(), String> {
    ssh_secrets::delete_password(&target_id)
}

#[tauri::command]
pub async fn engine_ssh_set_passphrase(
    target_id: String,
    passphrase: String,
    remember: bool,
) -> Result<(), String> {
    ssh_secrets::set_passphrase(&target_id, &passphrase, remember)
}

#[tauri::command]
pub async fn engine_ssh_clear_passphrase(target_id: String) -> Result<(), String> {
    ssh_secrets::delete_passphrase(&target_id)
}

#[tauri::command]
pub async fn engine_daemon_config_get(
    state: State<'_, AppState>,
    wsl_distro: Option<String>,
) -> Result<DaemonConfigInfo, String> {
    Ok(get_daemon_config(&state.docker, wsl_distro.as_deref()).await)
}

#[tauri::command]
pub async fn engine_daemon_config_save(
    app: AppHandle,
    state: State<'_, AppState>,
    req: SaveDaemonConfigRequest,
) -> Result<SaveDaemonConfigResult, String> {
    if req.restart.unwrap_or(false) {
        state.cleanup_active_sessions().await;
    }
    let res = save_daemon_config(&state.docker, req).await;
    refresh_tray_menu(&app, &state).await;
    Ok(res)
}

#[tauri::command]
pub async fn engine_daemon_restart(
    app: AppHandle,
    state: State<'_, AppState>,
    wsl_distro: Option<String>,
) -> Result<RestartDaemonResult, String> {
    state.cleanup_active_sessions().await;
    let res = restart_daemon(&state.docker, wsl_distro.as_deref()).await;
    refresh_tray_menu(&app, &state).await;
    Ok(res)
}

#[tauri::command]
pub async fn engine_update_check(
    state: State<'_, AppState>,
    refresh_repo: Option<bool>,
) -> Result<EngineUpdateCheckResult, String> {
    state
        .engine_updater
        .check_for_updates(&state.docker, refresh_repo.unwrap_or(false))
        .await
}

#[tauri::command]
pub async fn engine_update_start(
    state: State<'_, AppState>,
    req: EngineUpdateStartRequest,
) -> Result<String, String> {
    state.cleanup_active_sessions().await;
    state
        .engine_updater
        .start_update(state.docker.clone(), req)
        .await
}

#[tauri::command]
pub async fn engine_update_state(
    state: State<'_, AppState>,
) -> Result<EngineUpdateRuntimeSnapshot, String> {
    Ok(state.engine_updater.get_snapshot().await)
}

#[tauri::command]
pub async fn engine_update_dismiss_version(
    target_key: String,
    version: Option<String>,
) -> Result<AppSettings, String> {
    let key = target_key.trim().to_string();
    if key.is_empty() {
        return Err("Target key cannot be empty.".to_string());
    }
    let mut map = load_settings().dismissed_engine_versions;
    match version.map(|v| v.trim().to_string()).filter(|v| !v.is_empty()) {
        Some(ver) => {
            map.insert(key, ver);
        }
        None => {
            map.remove(&key);
        }
    }
    save_settings(AppSettingsPatch {
        dismissed_engine_versions: Some(map),
        ..Default::default()
    })
}
