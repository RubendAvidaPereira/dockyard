use bollard::models::{
    ContainerCreateBody, HostConfig, PortBinding, RestartPolicy, RestartPolicyNameEnum,
};
use bollard::query_parameters::{
    CommitContainerOptions, CreateContainerOptions, InspectContainerOptions, ListContainersOptions,
    PruneContainersOptions, RemoveContainerOptions, RenameContainerOptions,
    RestartContainerOptions, StartContainerOptions, StopContainerOptions,
};
use std::collections::HashMap;

use crate::infrastructure::docker_client::DockerClientManager;
use dockyard_domain::{
    ContainerState, ContainerSummary, PortMapping, PruneResult, RunContainerRequest,
};

pub const DOCKYARD_MANAGED_LABEL: &str = "dockyard.managed";

pub async fn list_containers(
    mgr: &DockerClientManager,
    include_helpers: bool,
) -> Result<Vec<ContainerSummary>, String> {
    let docker = mgr.get_client().await?;
    let raw = docker
        .list_containers(Some(ListContainersOptions {
            all: true,
            ..Default::default()
        }))
        .await
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for c in raw {
        let labels = c.labels.unwrap_or_default();
        if !include_helpers
            && labels.get(DOCKYARD_MANAGED_LABEL).map(String::as_str) == Some("volume-helper")
        {
            continue;
        }
        let id = c.id.unwrap_or_default();
        let short_id: String = id.chars().take(12).collect();
        let raw_name = c
            .names
            .as_ref()
            .and_then(|n| n.first())
            .cloned()
            .unwrap_or_else(|| short_id.clone());
        let name = raw_name.strip_prefix('/').unwrap_or(&raw_name).to_string();

        let ports = c
            .ports
            .unwrap_or_default()
            .into_iter()
            .map(|p| PortMapping {
                ip: p.ip,
                private_port: p.private_port,
                public_port: p.public_port,
                port_type: p
                    .typ
                    .map(|t| format!("{t:?}").to_lowercase())
                    .unwrap_or_else(|| "tcp".to_string()),
            })
            .collect();

        let state_str = c
            .state
            .map(|s| format!("{s:?}"))
            .unwrap_or_else(|| "exited".to_string());

        let networks = c
            .network_settings
            .and_then(|ns| ns.networks)
            .map(|m| m.into_keys().collect())
            .unwrap_or_default();

        let compose_project = labels.get("com.docker.compose.project").cloned();
        let compose_service = labels.get("com.docker.compose.service").cloned();

        out.push(ContainerSummary {
            id,
            short_id,
            name,
            image: c.image.unwrap_or_default(),
            image_id: c.image_id.unwrap_or_default(),
            command: c.command.unwrap_or_default(),
            created: c.created.unwrap_or(0),
            state: ContainerState::from_docker_str(&state_str),
            status: c.status.unwrap_or_default(),
            ports,
            compose_project,
            compose_service,
            labels,
            networks,
            mounts_count: c.mounts.map(|m| m.len()).unwrap_or(0),
        });
    }
    Ok(out)
}

pub async fn inspect_container(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<serde_json::Value, String> {
    let docker = mgr.get_client().await?;
    let info = docker
        .inspect_container(id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| e.to_string())?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

pub async fn start_container(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .start_container(id, None::<StartContainerOptions>)
        .await
        .map_err(|e| e.to_string())
}

pub async fn stop_container(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .stop_container(id, None::<StopContainerOptions>)
        .await
        .map_err(|e| e.to_string())
}

pub async fn restart_container(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .restart_container(id, None::<RestartContainerOptions>)
        .await
        .map_err(|e| e.to_string())
}

pub async fn pause_container(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .pause_container(id)
        .await
        .map_err(|e| e.to_string())
}

pub async fn unpause_container(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .unpause_container(id)
        .await
        .map_err(|e| e.to_string())
}

pub async fn remove_container(
    mgr: &DockerClientManager,
    id: &str,
    force: bool,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .remove_container(
            id,
            Some(RemoveContainerOptions {
                force,
                v: false,
                ..Default::default()
            }),
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn rename_container(
    mgr: &DockerClientManager,
    id: &str,
    name: &str,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .rename_container(
            id,
            RenameContainerOptions {
                name: name.trim().to_string(),
            },
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn create_and_start_container(
    mgr: &DockerClientManager,
    req: RunContainerRequest,
) -> Result<serde_json::Value, String> {
    let docker = mgr.get_client().await?;
    let mut exposed_ports: Vec<String> = Vec::new();
    let mut port_bindings: HashMap<String, Option<Vec<PortBinding>>> = HashMap::new();

    for p in req.ports {
        let cp = p.container_port.trim();
        if cp.is_empty() {
            continue;
        }
        let proto = p.protocol.as_deref().unwrap_or("tcp");
        let key = format!("{cp}/{proto}");
        exposed_ports.push(key.clone());
        let hp = p.host_port.trim();
        if !hp.is_empty() {
            port_bindings.insert(
                key,
                Some(vec![PortBinding {
                    host_ip: None,
                    host_port: Some(hp.to_string()),
                }]),
            );
        }
    }

    let env: Vec<String> = req
        .env
        .into_iter()
        .filter(|e| !e.key.trim().is_empty())
        .map(|e| format!("{}={}", e.key.trim(), e.value))
        .collect();

    let binds: Vec<String> = req
        .volumes
        .into_iter()
        .filter(|v| !v.host_path.trim().is_empty() && !v.container_path.trim().is_empty())
        .map(|v| {
            format!(
                "{}:{}{}",
                v.host_path.trim(),
                v.container_path.trim(),
                if v.read_only.unwrap_or(false) {
                    ":ro"
                } else {
                    ""
                }
            )
        })
        .collect();

    let restart_name = match req.restart_policy.as_deref() {
        Some("always") => Some(RestartPolicyNameEnum::ALWAYS),
        Some("unless-stopped") => Some(RestartPolicyNameEnum::UNLESS_STOPPED),
        Some("on-failure") => Some(RestartPolicyNameEnum::ON_FAILURE),
        _ => Some(RestartPolicyNameEnum::NO),
    };

    let create_opts = req
        .name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|n| CreateContainerOptions {
            name: Some(n.to_string()),
            ..Default::default()
        });

    let body = ContainerCreateBody {
        image: Some(req.image),
        env: if env.is_empty() { None } else { Some(env) },
        exposed_ports: if exposed_ports.is_empty() {
            None
        } else {
            Some(exposed_ports)
        },
        host_config: Some(HostConfig {
            port_bindings: if port_bindings.is_empty() {
                None
            } else {
                Some(port_bindings)
            },
            binds: if binds.is_empty() { None } else { Some(binds) },
            restart_policy: Some(RestartPolicy {
                name: restart_name,
                maximum_retry_count: None,
            }),
            ..Default::default()
        }),
        ..Default::default()
    };

    let created = docker
        .create_container(create_opts, body)
        .await
        .map_err(|e| e.to_string())?;
    docker
        .start_container(&created.id, None::<StartContainerOptions>)
        .await
        .map_err(|e| e.to_string())?;

    Ok(serde_json::json!({ "id": created.id }))
}

pub async fn commit_container(
    mgr: &DockerClientManager,
    id: &str,
    repo: &str,
    tag: Option<&str>,
    comment: Option<&str>,
    author: Option<&str>,
) -> Result<serde_json::Value, String> {
    let docker = mgr.get_client().await?;
    let res = docker
        .commit_container(
            CommitContainerOptions {
                container: Some(id.to_string()),
                repo: Some(repo.to_string()),
                tag: tag.map(str::to_string),
                comment: comment.map(str::to_string),
                author: author.map(str::to_string),
                ..Default::default()
            },
            bollard::models::ContainerConfig::default(),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "id": res.id }))
}

pub async fn prune_containers(mgr: &DockerClientManager) -> Result<PruneResult, String> {
    let res = mgr
        .get_client()
        .await?
        .prune_containers(None::<PruneContainersOptions>)
        .await
        .map_err(|e| e.to_string())?;
    Ok(PruneResult {
        space_reclaimed: res.space_reclaimed.unwrap_or(0).max(0) as u64,
        deleted_count: res.containers_deleted.map(|v| v.len()).unwrap_or(0),
    })
}
