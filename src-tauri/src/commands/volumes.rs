use tauri::{AppHandle, Emitter, State};

use dockyard_core::services::volume_fs::{
    clone_volume, delete_volume_file, exec_in_volume, export_volume_archive, export_volume_file,
    get_volume_containers, get_volume_detail, import_host_to_volume, import_volume_archive,
    list_volume_files, mkdir_volume, read_volume_file, rename_volume_file, write_volume_file,
};
use dockyard_core::services::volumes::{
    create_volume, inspect_volume, list_volumes, prune_volumes, remove_volume,
};
use dockyard_domain::{
    CreateVolumeRequest, ExportResult, FsListResult, FsReadFileOptions, FsReadFileResult,
    FsWriteFileRequest, PruneResult, VolumeContainerRef, VolumeDetailInfo, VolumeExecOptions,
    VolumeExecResult, VolumeExecStartOptions, VolumeSummary,
};

use crate::events;
use crate::state::AppState;

#[tauri::command]
pub async fn volumes_list(state: State<'_, AppState>) -> Result<Vec<VolumeSummary>, String> {
    list_volumes(&state.docker).await
}

#[tauri::command]
pub async fn volumes_create(
    state: State<'_, AppState>,
    req: CreateVolumeRequest,
) -> Result<VolumeSummary, String> {
    create_volume(&state.docker, req).await
}

#[tauri::command]
pub async fn volumes_inspect(
    state: State<'_, AppState>,
    name: String,
) -> Result<serde_json::Value, String> {
    inspect_volume(&state.docker, &name).await
}

#[tauri::command]
pub async fn volumes_detail(
    state: State<'_, AppState>,
    name: String,
) -> Result<VolumeDetailInfo, String> {
    get_volume_detail(&state.docker, &name).await
}

#[tauri::command]
pub async fn volumes_containers(
    state: State<'_, AppState>,
    name: String,
) -> Result<Vec<VolumeContainerRef>, String> {
    get_volume_containers(&state.docker, &name).await
}

#[tauri::command]
pub async fn volumes_files_list(
    state: State<'_, AppState>,
    name: String,
    sub_path: Option<String>,
) -> Result<FsListResult, String> {
    list_volume_files(&state.docker, &state.volume_pool, &name, sub_path.as_deref()).await
}

#[tauri::command]
pub async fn volumes_file_read(
    state: State<'_, AppState>,
    name: String,
    sub_path: String,
    opts: Option<FsReadFileOptions>,
) -> Result<FsReadFileResult, String> {
    read_volume_file(&state.docker, &state.volume_pool, &name, &sub_path, opts).await
}

#[tauri::command]
pub async fn volumes_file_write(
    state: State<'_, AppState>,
    name: String,
    req: FsWriteFileRequest,
) -> Result<(), String> {
    write_volume_file(&state.docker, &state.volume_pool, &name, req).await
}

#[tauri::command]
pub async fn volumes_file_delete(
    state: State<'_, AppState>,
    name: String,
    sub_path: String,
) -> Result<(), String> {
    delete_volume_file(&state.docker, &state.volume_pool, &name, &sub_path).await
}

#[tauri::command]
pub async fn volumes_file_mkdir(
    state: State<'_, AppState>,
    name: String,
    sub_path: String,
) -> Result<(), String> {
    mkdir_volume(&state.docker, &state.volume_pool, &name, &sub_path).await
}

#[tauri::command]
pub async fn volumes_file_rename(
    state: State<'_, AppState>,
    name: String,
    old_sub_path: String,
    new_sub_path: String,
) -> Result<(), String> {
    rename_volume_file(
        &state.docker,
        &state.volume_pool,
        &name,
        &old_sub_path,
        &new_sub_path,
    )
    .await
}

#[tauri::command]
pub async fn volumes_file_export(
    state: State<'_, AppState>,
    name: String,
    sub_path: String,
    host_dest_path: String,
) -> Result<ExportResult, String> {
    export_volume_file(
        &state.docker,
        &state.volume_pool,
        &name,
        &sub_path,
        &host_dest_path,
    )
    .await
}

#[tauri::command]
pub async fn volumes_file_import(
    state: State<'_, AppState>,
    name: String,
    host_src_path: String,
    target_sub_dir: String,
) -> Result<(), String> {
    import_host_to_volume(
        &state.docker,
        &state.volume_pool,
        &name,
        &host_src_path,
        &target_sub_dir,
    )
    .await
}

#[tauri::command]
pub async fn volumes_exec_run(
    state: State<'_, AppState>,
    name: String,
    cmd: Vec<String>,
    is_string_cmd: bool,
    opts: Option<VolumeExecOptions>,
) -> Result<VolumeExecResult, String> {
    exec_in_volume(
        &state.docker,
        &state.volume_pool,
        &name,
        cmd,
        is_string_cmd,
        opts,
    )
    .await
}

#[tauri::command]
pub async fn volumes_exec_start(
    app: AppHandle,
    state: State<'_, AppState>,
    opts: VolumeExecStartOptions,
) -> Result<String, String> {
    let app_data = app.clone();
    let app_exit = app.clone();
    state
        .streams
        .start_volume_exec(
            &state.docker,
            &state.volume_pool,
            opts,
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
pub async fn volumes_export_archive(
    state: State<'_, AppState>,
    name: String,
    host_dest_path: String,
    subpath: Option<String>,
) -> Result<ExportResult, String> {
    export_volume_archive(
        &state.docker,
        &state.volume_pool,
        &name,
        &host_dest_path,
        subpath.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn volumes_import_archive(
    state: State<'_, AppState>,
    name: String,
    host_src_path: String,
    target_subpath: Option<String>,
) -> Result<(), String> {
    import_volume_archive(
        &state.docker,
        &state.volume_pool,
        &name,
        &host_src_path,
        target_subpath.as_deref(),
    )
    .await
}

#[tauri::command]
pub async fn volumes_clone(
    state: State<'_, AppState>,
    source_name: String,
    target_name: String,
) -> Result<VolumeSummary, String> {
    clone_volume(&state.docker, &state.volume_pool, &source_name, &target_name).await
}

#[tauri::command]
pub async fn volumes_remove(
    state: State<'_, AppState>,
    name: String,
    force: Option<bool>,
) -> Result<(), String> {
    remove_volume(&state.docker, &name, force.unwrap_or(false)).await
}

#[tauri::command]
pub async fn volumes_prune(state: State<'_, AppState>) -> Result<PruneResult, String> {
    prune_volumes(&state.docker).await
}
