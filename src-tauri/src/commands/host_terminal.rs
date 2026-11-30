use tauri::{AppHandle, Emitter, State};

use dockyard_core::infrastructure::external_terminal::open_external_host_terminal;
use dockyard_core::services::host_terminal::list_host_shell_profiles;
use dockyard_domain::{
    ExternalHostTerminalRequest, HostShellProfile, HostTerminalStartOptions,
    HostTerminalStartResult,
};

use crate::events;
use crate::state::AppState;

#[tauri::command]
pub async fn host_terminal_profiles() -> Result<Vec<HostShellProfile>, String> {
    Ok(list_host_shell_profiles().await)
}

#[tauri::command]
pub async fn host_terminal_start(
    app: AppHandle,
    state: State<'_, AppState>,
    opts: HostTerminalStartOptions,
) -> Result<HostTerminalStartResult, String> {
    let app_data = app.clone();
    let app_exit = app.clone();
    state
        .host_terminals
        .start_session(
            opts,
            move |session_id, data| {
                let _ = app_data.emit(
                    events::HOST_TERMINAL_DATA,
                    serde_json::json!({ "sessionId": session_id, "data": data }),
                );
            },
            move |session_id, exit_code, error| {
                let _ = app_exit.emit(
                    events::HOST_TERMINAL_EXIT,
                    serde_json::json!({
                        "sessionId": session_id,
                        "exitCode": exit_code,
                        "error": error
                    }),
                );
            },
        )
        .await
}

#[tauri::command]
pub async fn host_terminal_input(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.host_terminals.send_input(&session_id, &data);
    Ok(())
}

#[tauri::command]
pub async fn host_terminal_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state.host_terminals.resize(&session_id, cols, rows);
    Ok(())
}

#[tauri::command]
pub async fn host_terminal_stop(
    state: State<'_, AppState>,
    session_id: String,
) -> Result<(), String> {
    state.host_terminals.stop_session(&session_id);
    Ok(())
}

#[tauri::command]
pub async fn host_terminal_open_external(
    req: ExternalHostTerminalRequest,
) -> Result<(), String> {
    open_external_host_terminal(&req.profile_id, req.cwd.as_deref()).await
}
