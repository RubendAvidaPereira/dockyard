use tauri::{AppHandle, Emitter, State};

use dockyard_core::services::images::{
    get_image_history, inspect_image, list_images, prune_images, pull_image_cancellable,
    remove_image, tag_image,
};
use dockyard_domain::{ImageSummary, PruneResult};

use crate::events;
use crate::state::AppState;

#[tauri::command]
pub async fn images_list(state: State<'_, AppState>) -> Result<Vec<ImageSummary>, String> {
    list_images(&state.docker).await
}

#[tauri::command]
pub async fn images_inspect(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
    inspect_image(&state.docker, &id).await
}

#[tauri::command]
pub async fn images_history(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<serde_json::Value>, String> {
    get_image_history(&state.docker, &id).await
}

#[tauri::command]
pub async fn images_tag(
    state: State<'_, AppState>,
    id: String,
    repo: String,
    tag: Option<String>,
) -> Result<(), String> {
    tag_image(&state.docker, &id, &repo, tag.as_deref()).await
}

#[tauri::command]
pub async fn images_pull(
    app: AppHandle,
    state: State<'_, AppState>,
    image_ref: String,
    pull_id: String,
) -> Result<(), String> {
    let token = state.tasks.register(pull_id.clone()).await;
    let res = pull_image_cancellable(&state.docker, &image_ref, &pull_id, Some(token), |evt| {
        let _ = app.emit(events::IMAGES_PULL_PROGRESS, evt);
    })
    .await;
    state.tasks.unregister(&pull_id).await;
    res
}

#[tauri::command]
pub async fn images_remove(
    state: State<'_, AppState>,
    id: String,
    force: Option<bool>,
) -> Result<(), String> {
    remove_image(&state.docker, &id, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn images_prune(state: State<'_, AppState>) -> Result<PruneResult, String> {
    prune_images(&state.docker).await
}
