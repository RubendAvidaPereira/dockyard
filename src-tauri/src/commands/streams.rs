use tauri::{AppHandle, Emitter, State};

use dockyard_core::services::logs::{search_container_logs, summarize_container_logs};
use dockyard_domain::{
    ExecStartOptions, LogSearchRequest, LogSearchResponse, LogSummaryRequest, LogSummaryResponse,
    MultiLogStartRequest, MultiLogUpdateRequest,
};

use crate::events;
use crate::state::AppState;

// --- Logs & Multi-Logs ---
#[tauri::command]
pub async fn logs_start(
    app: AppHandle,
    state: State<'_, AppState>,
    container_id: String,
    tail: Option<i64>,
    timestamps: Option<bool>,
) -> Result<String, String> {
    let app_data = app.clone();
    let app_end = app.clone();
    state
        .streams
        .start_logs(
            &state.docker,
            &container_id,
            tail,
            timestamps,
            move |chunk| {
                let _ = app_data.emit(events::LOGS_DATA, chunk);
            },
            move |stream_id, error| {
                let _ = app_end.emit(
                    events::LOGS_END,
                    serde_json::json!({ "streamId": stream_id, "error": error }),
                );
            },
        )
        .await
}

#[tauri::command]
pub async fn logs_stop(state: State<'_, AppState>, stream_id: String) -> Result<(), String> {
    state.streams.stop_logs(&stream_id).await;
    Ok(())
}

#[tauri::command]
pub async fn logs_multi_start(
    app: AppHandle,
    state: State<'_, AppState>,
    req: MultiLogStartRequest,
) -> Result<String, String> {
    state
        .multi_logs
        .start_session(&state.docker, req, move |batch| {
            let _ = app.emit(events::LOGS_MULTI_BATCH, batch);
        })
        .await
}

#[tauri::command]
pub async fn logs_multi_update(
    state: State<'_, AppState>,
    req: MultiLogUpdateRequest,
) -> Result<(), String> {
    state.multi_logs.update_session(&state.docker, req).await;
    Ok(())
}

#[tauri::command]
pub async fn logs_multi_stop(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    state.multi_logs.stop_session(&session_id).await;
    Ok(())
}

#[tauri::command]
pub async fn logs_search(
    state: State<'_, AppState>,
    req: LogSearchRequest,
) -> Result<LogSearchResponse, String> {
    search_container_logs(&state.docker, req).await
}

#[tauri::command]
pub async fn logs_summary(
    state: State<'_, AppState>,
    req: LogSummaryRequest,
) -> Result<LogSummaryResponse, String> {
    summarize_container_logs(&state.docker, req).await
}

// --- Stats ---
#[tauri::command]
pub async fn stats_start(
    app: AppHandle,
    state: State<'_, AppState>,
    container_id: String,
) -> Result<String, String> {
    state
        .streams
        .start_stats(&state.docker, &container_id, move |stream_id, stats| {
            let _ = app.emit(
                events::STATS_DATA,
                serde_json::json!({ "streamId": stream_id, "stats": stats }),
            );
        })
        .await
}

#[tauri::command]
pub async fn stats_stop(state: State<'_, AppState>, stream_id: String) -> Result<(), String> {
    state.streams.stop_stats(&stream_id).await;
    Ok(())
}

// --- Exec PTY ---
#[tauri::command]
pub async fn exec_start(
    app: AppHandle,
    state: State<'_, AppState>,
    opts: ExecStartOptions,
) -> Result<String, String> {
    let app_data = app.clone();
    let app_exit = app.clone();
    state
        .streams
        .start_exec(
            &state.docker,
            &state.volume_pool,
            opts,
            None,
            move |session_id, data| {
                let _ = app_data.emit(
                    events::EXEC_DATA,
                    serde_json::json!({ "sessionId": session_id, "data": data }),
                );
            },
            move |session_id, error| {
                let _ = app_exit.emit(
                    events::EXEC_EXIT,
                    serde_json::json!({ "sessionId": session_id, "error": error }),
                );
            },
        )
        .await
}

#[tauri::command]
pub async fn exec_input(
    state: State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    state.streams.send_exec_input(&session_id, &data).await;
    Ok(())
}

#[tauri::command]
pub async fn exec_resize(
    state: State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    state
        .streams
        .resize_exec(&state.docker, &session_id, cols, rows)
        .await;
    Ok(())
}

#[tauri::command]
pub async fn exec_stop(state: State<'_, AppState>, session_id: String) -> Result<(), String> {
    state
        .streams
        .stop_exec(&state.docker, &state.volume_pool, &session_id)
        .await;
    Ok(())
}
