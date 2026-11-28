use tauri::State;

use dockyard_core::services::networks::{
    connect_container_to_network, create_network, disconnect_container_from_network,
    inspect_network, list_networks, prune_networks, remove_network,
};
use dockyard_domain::{
    CreateNetworkRequest, NetworkConnectOptions, NetworkSummary, PruneResult,
};

use crate::state::AppState;

#[tauri::command]
pub async fn networks_list(state: State<'_, AppState>) -> Result<Vec<NetworkSummary>, String> {
    list_networks(&state.docker).await
}

#[tauri::command]
pub async fn networks_create(
    state: State<'_, AppState>,
    req: CreateNetworkRequest,
) -> Result<serde_json::Value, String> {
    create_network(&state.docker, req).await
}

#[tauri::command]
pub async fn networks_inspect(
    state: State<'_, AppState>,
    id: String,
) -> Result<serde_json::Value, String> {
    inspect_network(&state.docker, &id).await
}

#[tauri::command]
pub async fn networks_connect(
    state: State<'_, AppState>,
    network_id: String,
    container_id: String,
    opts: Option<NetworkConnectOptions>,
) -> Result<(), String> {
    connect_container_to_network(&state.docker, &network_id, &container_id, opts).await
}

#[tauri::command]
pub async fn networks_disconnect(
    state: State<'_, AppState>,
    network_id: String,
    container_id: String,
    force: Option<bool>,
) -> Result<(), String> {
    disconnect_container_from_network(
        &state.docker,
        &network_id,
        &container_id,
        force.unwrap_or(false),
    )
    .await
}

#[tauri::command]
pub async fn networks_remove(state: State<'_, AppState>, id: String) -> Result<(), String> {
    remove_network(&state.docker, &id).await
}

#[tauri::command]
pub async fn networks_prune(state: State<'_, AppState>) -> Result<PruneResult, String> {
    prune_networks(&state.docker).await
}
