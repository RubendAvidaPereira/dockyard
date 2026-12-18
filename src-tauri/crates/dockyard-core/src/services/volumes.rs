use bollard::models::VolumeCreateRequest;
use bollard::query_parameters::{
    ListContainersOptions, ListVolumesOptions, PruneVolumesOptions, RemoveVolumeOptions,
};
use std::collections::HashMap;

use crate::infrastructure::docker_client::DockerClientManager;
use crate::services::containers::DOCKYARD_MANAGED_LABEL;
use dockyard_domain::{CreateVolumeRequest, PruneResult, VolumeSummary};

pub async fn list_volumes(mgr: &DockerClientManager) -> Result<Vec<VolumeSummary>, String> {
    let docker = mgr.get_client().await?;
    let (vol_res, cont_res) = tokio::join!(
        docker.list_volumes(None::<ListVolumesOptions>),
        docker.list_containers(Some(ListContainersOptions {
            all: true,
            ..Default::default()
        }))
    );

    let vol_resp = vol_res.map_err(|e| e.to_string())?;
    let containers = cont_res.map_err(|e| e.to_string())?;

    let mut used_volumes: HashMap<String, Vec<String>> = HashMap::new();
    for c in containers {
        if c.labels
            .as_ref()
            .and_then(|l| l.get(DOCKYARD_MANAGED_LABEL))
            .map(String::as_str)
            == Some("volume-helper")
        {
            continue;
        }
        let id = c.id.unwrap_or_default();
        let raw_name = c
            .names
            .as_ref()
            .and_then(|n| n.first())
            .cloned()
            .unwrap_or_else(|| id.chars().take(12).collect());
        let c_name = raw_name.strip_prefix('/').unwrap_or(&raw_name).to_string();

        for m in c.mounts.unwrap_or_default() {
            if m.typ.as_deref() == Some("volume") {
                if let Some(vname) = m.name {
                    let list = used_volumes.entry(vname).or_default();
                    if !list.contains(&c_name) {
                        list.push(c_name.clone());
                    }
                }
            }
        }
    }

    Ok(vol_resp
        .volumes
        .unwrap_or_default()
        .into_iter()
        .map(|v| {
            let attached = used_volumes.remove(&v.name).unwrap_or_default();
            VolumeSummary {
                name: v.name,
                driver: v.driver,
                mountpoint: v.mountpoint,
                scope: v
                    .scope
                    .map(|s| format!("{s:?}").to_lowercase())
                    .unwrap_or_else(|| "local".to_string()),
                created_at: v.created_at,
                in_use: !attached.is_empty(),
                containers_count: Some(attached.len()),
                container_names: Some(attached),
                labels: v.labels,
            }
        })
        .collect())
}

pub async fn create_volume(
    mgr: &DockerClientManager,
    req: CreateVolumeRequest,
) -> Result<VolumeSummary, String> {
    let docker = mgr.get_client().await?;
    let created = docker
        .create_volume(VolumeCreateRequest {
            name: Some(req.name.trim().to_string()),
            driver: Some(
                req.driver
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("local")
                    .to_string(),
            ),
            ..Default::default()
        })
        .await
        .map_err(|e| e.to_string())?;

    Ok(VolumeSummary {
        name: created.name,
        driver: created.driver,
        mountpoint: created.mountpoint,
        scope: created
            .scope
            .map(|s| format!("{s:?}").to_lowercase())
            .unwrap_or_else(|| "local".to_string()),
        created_at: created.created_at,
        in_use: false,
        containers_count: None,
        container_names: None,
        labels: created.labels,
    })
}

pub async fn inspect_volume(
    mgr: &DockerClientManager,
    name: &str,
) -> Result<serde_json::Value, String> {
    let info = mgr
        .get_client()
        .await?
        .inspect_volume(name)
        .await
        .map_err(|e| e.to_string())?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

pub async fn remove_volume(
    mgr: &DockerClientManager,
    name: &str,
    force: bool,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .remove_volume(name, Some(RemoveVolumeOptions { force }))
        .await
        .map_err(|e| e.to_string())
}

fn prune_all_volumes_options() -> PruneVolumesOptions {
    let mut filters = HashMap::new();
    filters.insert("all".to_string(), vec!["true".to_string()]);
    PruneVolumesOptions {
        filters: Some(filters),
    }
}

fn is_invalid_all_volume_filter_error(message: &str) -> bool {
    let lower = message.to_lowercase();
    lower.contains("invalid filter") && lower.contains("all")
}

pub(crate) async fn prune_all_unused_volumes(
    docker: &bollard::Docker,
) -> Result<bollard::models::VolumePruneResponse, String> {
    match docker.prune_volumes(Some(prune_all_volumes_options())).await {
        Ok(res) => Ok(res),
        Err(err) if is_invalid_all_volume_filter_error(&err.to_string()) => docker
            .prune_volumes(None::<PruneVolumesOptions>)
            .await
            .map_err(|e| e.to_string()),
        Err(err) => Err(err.to_string()),
    }
}

pub async fn prune_volumes(mgr: &DockerClientManager) -> Result<PruneResult, String> {
    let docker = mgr.get_client().await?;
    let res = prune_all_unused_volumes(&docker).await?;
    Ok(PruneResult {
        space_reclaimed: res.space_reclaimed.unwrap_or(0).max(0) as u64,
        deleted_count: res.volumes_deleted.map(|v| v.len()).unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prune_all_volumes_options_sets_all_true() {
        let options = prune_all_volumes_options();
        let filters = options.filters.expect("filters should be set");
        assert_eq!(filters.get("all"), Some(&vec!["true".to_string()]));
    }

    #[test]
    fn detects_invalid_all_volume_filter_error() {
        assert!(is_invalid_all_volume_filter_error("Invalid filter 'all'"));
        assert!(is_invalid_all_volume_filter_error(
            "Docker responded with status code 400 Bad Request: invalid filter 'all'"
        ));
        assert!(!is_invalid_all_volume_filter_error("volume is in use"));
        assert!(!is_invalid_all_volume_filter_error("Invalid filter 'label'"));
    }
}
