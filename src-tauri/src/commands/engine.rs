use tauri::{AppHandle, State};

use dockyard_core::config::settings::save_settings;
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
    AppSettingsPatch, DaemonConfigInfo, DockerConnectionConfig, DockerConnectionConfigPatch,
    DockerEngineStatus, EngineStatsSnapshot, RestartDaemonResult, SaveDaemonConfigRequest,
    SaveDaemonConfigResult, SshConfigHostInfo, SshTargetTestRequest, SshTargetTestResult,
    SystemDiskUsage, SystemInfo, WslDistroInfo,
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
