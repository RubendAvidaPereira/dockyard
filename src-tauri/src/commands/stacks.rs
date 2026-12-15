use std::path::Path;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;

use dockyard_core::infrastructure::compose_runner::sanitize_project_name;
use dockyard_core::services::tasks::CancelToken;
use dockyard_domain::{
    CreateStackRequest, DeleteStackRequest, PickedStackFile, StackDownOptions, StackFilesContent,
    StackOutputBuffer, StackSummary, StackUpOptions, UpdateStackRequest,
};

use crate::state::AppState;

#[tauri::command]
pub async fn stacks_list(state: State<'_, AppState>) -> Result<Vec<StackSummary>, String> {
    state.stacks.list_stacks(&state.docker).await
}

#[tauri::command]
pub async fn stacks_get_files(
    state: State<'_, AppState>,
    id: String,
) -> Result<StackFilesContent, String> {
    state.stacks.get_stack_files(&id).await
}

#[tauri::command]
pub async fn stacks_create(
    state: State<'_, AppState>,
    req: CreateStackRequest,
) -> Result<StackSummary, String> {
    state.stacks.create_stack(&state.docker, req).await
}

#[tauri::command]
pub async fn stacks_update(
    state: State<'_, AppState>,
    id: String,
    req: UpdateStackRequest,
) -> Result<StackSummary, String> {
    state.stacks.update_stack(&state.docker, &id, req).await
}

#[tauri::command]
pub async fn stacks_delete(
    state: State<'_, AppState>,
    req: DeleteStackRequest,
) -> Result<(), String> {
    state.stacks.delete_stack(&state.docker, req).await
}

async fn register_task_token(state: &AppState, task_id: Option<&str>) -> Option<CancelToken> {
    match task_id {
        Some(id) => Some(state.tasks.register(id.to_string()).await),
        None => None,
    }
}

async fn unregister_task_token(state: &AppState, task_id: Option<&str>) {
    if let Some(id) = task_id {
        state.tasks.unregister(id).await;
    }
}

#[tauri::command]
pub async fn stacks_up(
    state: State<'_, AppState>,
    id: String,
    opts: Option<StackUpOptions>,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.up_stack_with_cancel(&state.docker, &id, opts, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_down(
    state: State<'_, AppState>,
    id: String,
    opts: Option<StackDownOptions>,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.down_stack_with_cancel(&state.docker, &id, opts, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_start(
    state: State<'_, AppState>,
    id: String,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.start_stack_with_cancel(&state.docker, &id, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_stop(
    state: State<'_, AppState>,
    id: String,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.stop_stack_with_cancel(&state.docker, &id, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_restart(
    state: State<'_, AppState>,
    id: String,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.restart_stack_with_cancel(&state.docker, &id, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_pull(
    state: State<'_, AppState>,
    id: String,
    task_id: Option<String>,
) -> Result<(), String> {
    let token = register_task_token(&state, task_id.as_deref()).await;
    let res = state.stacks.pull_stack_with_cancel(&state.docker, &id, token).await;
    unregister_task_token(&state, task_id.as_deref()).await;
    res
}

#[tauri::command]
pub async fn stacks_cancel_op(state: State<'_, AppState>, id: String) -> Result<bool, String> {
    Ok(state.stacks.cancel_stack_op(&id).await)
}

#[tauri::command]
pub async fn stacks_get_output(
    state: State<'_, AppState>,
    id: String,
) -> Result<StackOutputBuffer, String> {
    Ok(state.stacks.get_stack_output(&id).await)
}

#[tauri::command]
pub async fn stacks_pick_file(
    app: AppHandle,
    kind: String,
) -> Result<Option<PickedStackFile>, String> {
    let is_env = kind == "env";
    let title = if is_env {
        "Select Environment File"
    } else {
        "Select Docker Compose File"
    };
    let mut builder = app.dialog().file().set_title(title);
    builder = if is_env {
        builder.add_filter("Environment Files", &["env", "*"])
    } else {
        builder
            .add_filter("Compose YAML", &["yml", "yaml"])
            .add_filter("All Files", &["*"])
    };
    let picked = builder.blocking_pick_file();
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path_str = fp.to_string();
    let parent_name = Path::new(&path_str)
        .parent()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let suggested = sanitize_project_name(&parent_name);
    Ok(Some(PickedStackFile {
        file_path: path_str,
        suggested_name: if suggested.is_empty() {
            "my-stack".to_string()
        } else {
            suggested
        },
    }))
}
