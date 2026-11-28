use tauri::State;

use dockyard_core::services::container_fs::{
    delete_container_file, export_container_path, get_container_changes, get_container_health,
    get_container_mounts, get_container_top, import_host_path_to_container, list_container_files,
    mkdir_container, read_container_file, rename_container_file, write_container_file,
};
use dockyard_core::services::containers::{
    create_and_start_container, inspect_container, list_containers, pause_container,
    prune_containers, remove_container, rename_container, restart_container, start_container,
    stop_container, unpause_container,
};
use dockyard_domain::{
    ContainerChangeEntry, ContainerHealthInfo, ContainerMount, ContainerSummary,
    ContainerTopResult, ExportResult, FsListResult, FsReadFileOptions, FsReadFileResult,
    FsWriteFileRequest, PruneResult, RunContainerRequest,
};

use crate::state::AppState;

#[tauri::command]
pub async fn containers_list(state: State<'_, AppState>) -> Result<Vec<ContainerSummary>, String> {
    list_containers(&state.docker, false).await
}

#[tauri::command]
pub async fn containers_inspect(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
    inspect_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_start(state: State<'_, AppState>, id: String) -> Result<(), String> {
    start_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_stop(state: State<'_, AppState>, id: String) -> Result<(), String> {
    stop_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_restart(state: State<'_, AppState>, id: String) -> Result<(), String> {
    restart_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_pause(state: State<'_, AppState>, id: String) -> Result<(), String> {
    pause_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_unpause(state: State<'_, AppState>, id: String) -> Result<(), String> {
    unpause_container(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_remove(
    state: State<'_, AppState>,
    id: String,
    force: Option<bool>,
) -> Result<(), String> {
    remove_container(&state.docker, &id, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn containers_create_and_start(
    state: State<'_, AppState>,
    req: RunContainerRequest,
) -> Result<serde_json::Value, String> {
    create_and_start_container(&state.docker, req).await
}

#[tauri::command]
pub async fn containers_files_list(
    state: State<'_, AppState>,
    id: String,
    dir_path: Option<String>,
) -> Result<FsListResult, String> {
    list_container_files(&state.docker, &id, dir_path.as_deref()).await
}

#[tauri::command]
pub async fn containers_file_read(
    state: State<'_, AppState>,
    id: String,
    file_path: String,
    opts: Option<FsReadFileOptions>,
) -> Result<FsReadFileResult, String> {
    read_container_file(&state.docker, &id, &file_path, opts).await
}

#[tauri::command]
pub async fn containers_file_write(
    state: State<'_, AppState>,
    id: String,
    req: FsWriteFileRequest,
) -> Result<(), String> {
    write_container_file(&state.docker, &id, req).await
}

#[tauri::command]
pub async fn containers_file_delete(
    state: State<'_, AppState>,
    id: String,
    target_path: String,
) -> Result<(), String> {
    delete_container_file(&state.docker, &id, &target_path).await
}

#[tauri::command]
pub async fn containers_file_mkdir(
    state: State<'_, AppState>,
    id: String,
    dir_path: String,
) -> Result<(), String> {
    mkdir_container(&state.docker, &id, &dir_path).await
}

#[tauri::command]
pub async fn containers_file_rename(
    state: State<'_, AppState>,
    id: String,
    old_path: String,
    new_path: String,
) -> Result<(), String> {
    rename_container_file(&state.docker, &id, &old_path, &new_path).await
}

#[tauri::command]
pub async fn containers_file_export(
    state: State<'_, AppState>,
    id: String,
    container_path: String,
    host_dest_path: String,
) -> Result<ExportResult, String> {
    export_container_path(&state.docker, &id, &container_path, &host_dest_path).await
}

#[tauri::command]
pub async fn containers_file_import(
    state: State<'_, AppState>,
    id: String,
    host_src_path: String,
    container_dest_dir: String,
) -> Result<(), String> {
    import_host_path_to_container(&state.docker, &id, &host_src_path, &container_dest_dir).await
}

#[tauri::command]
pub async fn containers_changes(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ContainerChangeEntry>, String> {
    get_container_changes(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_top(
    state: State<'_, AppState>,
    id: String,
    ps_args: Option<String>,
) -> Result<ContainerTopResult, String> {
    get_container_top(&state.docker, &id, ps_args.as_deref()).await
}

#[tauri::command]
pub async fn containers_mounts(
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<ContainerMount>, String> {
    get_container_mounts(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_health(
    state: State<'_, AppState>,
    id: String,
) -> Result<ContainerHealthInfo, String> {
    get_container_health(&state.docker, &id).await
}

#[tauri::command]
pub async fn containers_rename(
    state: State<'_, AppState>,
    id: String,
    name: String,
) -> Result<(), String> {
    rename_container(&state.docker, &id, &name).await
}

#[tauri::command]
pub async fn containers_prune(state: State<'_, AppState>) -> Result<PruneResult, String> {
    prune_containers(&state.docker).await
}
