use bollard::models::{
    EndpointIpamConfig, EndpointSettings, Ipam, IpamConfig, NetworkConnectRequest,
    NetworkCreateRequest, NetworkDisconnectRequest,
};
use bollard::query_parameters::{
    InspectNetworkOptions, ListNetworksOptions, PruneNetworksOptions,
};

use crate::infrastructure::docker_client::DockerClientManager;
use dockyard_domain::{
    CreateNetworkRequest, NetworkConnectOptions, NetworkContainerRef, NetworkSummary, PruneResult,
};

pub async fn list_networks(mgr: &DockerClientManager) -> Result<Vec<NetworkSummary>, String> {
    let networks = mgr
        .get_client()
        .await?
        .list_networks(None::<ListNetworksOptions>)
        .await
        .map_err(|e| e.to_string())?;

    Ok(networks
        .into_iter()
        .map(|net| {
            let val = serde_json::to_value(&net).unwrap_or_default();
            let id = net.id.unwrap_or_default();
            let short_id: String = id.chars().take(12).collect();
            let ipam_cfg = net
                .ipam
                .and_then(|ipam| ipam.config)
                .and_then(|mut c| c.drain(..).next());
            let containers = val
                .get("Containers")
                .and_then(|v| v.as_object())
                .map(|map| {
                    map.iter()
                        .map(|(cid, info)| {
                            let c_short: String = cid.chars().take(12).collect();
                            NetworkContainerRef {
                                id: c_short.clone(),
                                name: info
                                    .get("Name")
                                    .and_then(|v| v.as_str())
                                    .unwrap_or(&c_short)
                                    .to_string(),
                                ipv4_address: info
                                    .get("IPv4Address")
                                    .and_then(|v| v.as_str())
                                    .map(str::to_string),
                            }
                        })
                        .collect()
                })
                .unwrap_or_default();

            NetworkSummary {
                id,
                short_id,
                name: net.name.unwrap_or_default(),
                driver: net.driver.unwrap_or_else(|| "bridge".to_string()),
                scope: net.scope.unwrap_or_else(|| "local".to_string()),
                internal: net.internal.unwrap_or(false),
                subnet: ipam_cfg.as_ref().and_then(|c| c.subnet.clone()),
                gateway: ipam_cfg.and_then(|c| c.gateway),
                containers,
                created: val
                    .get("Created")
                    .and_then(|v| v.as_str())
                    .map(str::to_string),
            }
        })
        .collect())
}

pub async fn create_network(
    mgr: &DockerClientManager,
    req: CreateNetworkRequest,
) -> Result<serde_json::Value, String> {
    let subnet = req
        .subnet
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let gateway = req
        .gateway
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let ipam = if subnet.is_some() || gateway.is_some() {
        Some(Ipam {
            driver: Some("default".to_string()),
            config: Some(vec![IpamConfig {
                subnet,
                gateway,
                ..Default::default()
            }]),
            options: None,
        })
    } else {
        None
    };

    let created = mgr
        .get_client()
        .await?
        .create_network(NetworkCreateRequest {
            name: req.name.trim().to_string(),
            driver: Some(
                req.driver
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .unwrap_or("bridge")
                    .to_string(),
            ),
            internal: Some(req.internal.unwrap_or(false)),
            ipam,
            ..Default::default()
        })
        .await
        .map_err(|e| e.to_string())?;

    Ok(serde_json::json!({ "id": created.id }))
}

pub async fn inspect_network(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<serde_json::Value, String> {
    let info = mgr
        .get_client()
        .await?
        .inspect_network(id, None::<InspectNetworkOptions>)
        .await
        .map_err(|e| e.to_string())?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

pub async fn remove_network(mgr: &DockerClientManager, id: &str) -> Result<(), String> {
    mgr.get_client()
        .await?
        .remove_network(id)
        .await
        .map_err(|e| e.to_string())
}

pub async fn connect_container_to_network(
    mgr: &DockerClientManager,
    network_id: &str,
    container_id: &str,
    opts: Option<NetworkConnectOptions>,
) -> Result<(), String> {
    let endpoint_config = opts.map(|o| EndpointSettings {
        aliases: o.aliases,
        ipam_config: o.ipv4_address.map(|addr| EndpointIpamConfig {
            ipv4_address: Some(addr),
            ..Default::default()
        }),
        ..Default::default()
    });
    mgr.get_client()
        .await?
        .connect_network(
            network_id,
            NetworkConnectRequest {
                container: container_id.to_string(),
                endpoint_config,
            },
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn disconnect_container_from_network(
    mgr: &DockerClientManager,
    network_id: &str,
    container_id: &str,
    force: bool,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .disconnect_network(
            network_id,
            NetworkDisconnectRequest {
                container: container_id.to_string(),
                force: Some(force),
            },
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn prune_networks(mgr: &DockerClientManager) -> Result<PruneResult, String> {
    let res = mgr
        .get_client()
        .await?
        .prune_networks(None::<PruneNetworksOptions>)
        .await
        .map_err(|e| e.to_string())?;
    Ok(PruneResult {
        space_reclaimed: 0,
        deleted_count: res.networks_deleted.map(|v| v.len()).unwrap_or(0),
    })
}
