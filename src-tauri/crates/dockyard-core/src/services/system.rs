use bollard::query_parameters::{
    ListContainersOptions, PruneContainersOptions, PruneImagesOptions, PruneNetworksOptions,
    PruneVolumesOptions, StatsOptions,
};
use futures_util::StreamExt;
use std::collections::HashMap;
use tokio::time::{Duration, timeout};

use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::stream_demux::{aggregate_engine_stats, calculate_container_stats};
use dockyard_domain::{
    ContainerResourceSample, EngineStatsSnapshot, PruneResult, SystemDiskUsage, SystemInfo,
};

const MAX_SAMPLED_CONTAINERS: usize = 12;

pub async fn get_system_info(mgr: &DockerClientManager) -> Result<SystemInfo, String> {
    let docker = mgr.get_client().await?;
    let (info_res, ver_res) = tokio::join!(docker.info(), docker.version());
    let info = info_res.map_err(|e| e.to_string())?;
    let version = ver_res.map_err(|e| e.to_string())?;

    Ok(SystemInfo {
        name: info.name.unwrap_or_else(|| "docker".to_string()),
        server_version: version
            .version
            .or(info.server_version)
            .unwrap_or_else(|| "unknown".to_string()),
        api_version: version.api_version.unwrap_or_else(|| "unknown".to_string()),
        os: info
            .operating_system
            .unwrap_or_else(|| "unknown".to_string()),
        os_type: info.os_type.unwrap_or_else(|| "linux".to_string()),
        architecture: info.architecture.unwrap_or_else(|| "unknown".to_string()),
        cpus: info.ncpu.unwrap_or(0),
        mem_total: info.mem_total.unwrap_or(0),
        containers: info.containers.unwrap_or(0),
        containers_running: info.containers_running.unwrap_or(0),
        containers_paused: info.containers_paused.unwrap_or(0),
        containers_stopped: info.containers_stopped.unwrap_or(0),
        images: info.images.unwrap_or(0),
        driver: info.driver.unwrap_or_else(|| "unknown".to_string()),
    })
}

pub async fn get_disk_usage(mgr: &DockerClientManager) -> Result<SystemDiskUsage, String> {
    let docker = mgr.get_client().await?;
    let df = docker.df(None).await.map_err(|e| e.to_string())?;
    let val = serde_json::to_value(&df).map_err(|e| e.to_string())?;

    let images_size = val
        .pointer("/ImageUsage/TotalSize")
        .and_then(|v| v.as_i64())
        .or_else(|| {
            val.get("Images")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|i| i.get("Size").and_then(|s| s.as_i64())).sum())
        })
        .unwrap_or(0)
        .max(0);

    let containers_size = val
        .pointer("/ContainerUsage/TotalSize")
        .and_then(|v| v.as_i64())
        .or_else(|| {
            val.get("Containers")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|c| c.get("SizeRw").and_then(|s| s.as_i64())).sum())
        })
        .unwrap_or(0)
        .max(0);

    let volumes_size = val
        .pointer("/VolumeUsage/TotalSize")
        .and_then(|v| v.as_i64())
        .or_else(|| {
            val.get("Volumes")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.pointer("/UsageData/Size").and_then(|s| s.as_i64())).sum())
        })
        .unwrap_or(0)
        .max(0);

    let build_cache_size = val
        .pointer("/BuildCacheUsage/TotalSize")
        .and_then(|v| v.as_i64())
        .or_else(|| {
            val.get("BuildCache")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|b| b.get("Size").and_then(|s| s.as_i64())).sum())
        })
        .unwrap_or(0)
        .max(0);

    Ok(SystemDiskUsage {
        images_size,
        containers_size,
        volumes_size,
        build_cache_size,
        total_size: images_size + containers_size + volumes_size + build_cache_size,
    })
}

pub async fn get_engine_stats_snapshot(
    mgr: &DockerClientManager,
) -> Result<EngineStatsSnapshot, String> {
    let docker = mgr.get_client().await?;
    let running = docker
        .list_containers(Some(ListContainersOptions {
            all: false,
            ..Default::default()
        }))
        .await
        .map_err(|e| e.to_string())?;

    if running.is_empty() {
        return Ok(aggregate_engine_stats(Vec::new(), 0, None));
    }

    let running_count = running.len();
    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(6));
    let mut handles = Vec::new();

    for c in running.into_iter().take(MAX_SAMPLED_CONTAINERS) {
        let d = docker.clone();
        let sem_c = sem.clone();
        handles.push(tokio::spawn(async move {
            let _permit = sem_c.acquire().await;
            let id = c.id.unwrap_or_default();
            let raw_name = c
                .names
                .as_ref()
                .and_then(|n| n.first())
                .cloned()
                .unwrap_or_else(|| id.chars().take(12).collect());
            let name = raw_name.strip_prefix('/').unwrap_or(&raw_name).to_string();
            let image = c.image.unwrap_or_default();

            let mut stream = d.stats(
                &id,
                Some(StatsOptions {
                    stream: false,
                    one_shot: false,
                }),
            );
            let res = timeout(Duration::from_millis(5000), stream.next()).await;
            let Ok(Some(Ok(stats_resp))) = res else {
                return None;
            };
            let raw_val = serde_json::to_value(&stats_resp).ok()?;
            let computed = calculate_container_stats(&raw_val);
            Some(ContainerResourceSample {
                id,
                name,
                image,
                cpu_percent: computed.cpu_percent,
                memory_usage: computed.memory_usage,
                memory_limit: computed.memory_limit,
                memory_percent: computed.memory_percent,
                network_rx: computed.network_rx,
                network_tx: computed.network_tx,
                block_read: computed.block_read,
                block_write: computed.block_write,
            })
        }));
    }

    let mut samples = Vec::new();
    for h in handles {
        if let Ok(Some(sample)) = h.await {
            samples.push(sample);
        }
    }

    Ok(aggregate_engine_stats(samples, running_count, None))
}

pub async fn prune_system(
    mgr: &DockerClientManager,
    include_volumes: bool,
    all_images: bool,
) -> Result<serde_json::Value, String> {
    let docker = mgr.get_client().await?;
    let mut img_filters = HashMap::new();
    if all_images {
        img_filters.insert("dangling".to_string(), vec!["false".to_string()]);
    }

    let (c_res, i_res, n_res) = tokio::join!(
        docker.prune_containers(None::<PruneContainersOptions>),
        docker.prune_images(Some(PruneImagesOptions {
            filters: Some(img_filters),
        })),
        docker.prune_networks(None::<PruneNetworksOptions>),
    );

    let c_res = c_res.map_err(|e| e.to_string())?;
    let i_res = i_res.map_err(|e| e.to_string())?;
    let n_res = n_res.map_err(|e| e.to_string())?;

    let containers = PruneResult {
        space_reclaimed: c_res.space_reclaimed.unwrap_or(0).max(0) as u64,
        deleted_count: c_res.containers_deleted.map(|v| v.len()).unwrap_or(0),
    };
    let images = PruneResult {
        space_reclaimed: i_res.space_reclaimed.unwrap_or(0).max(0) as u64,
        deleted_count: i_res.images_deleted.map(|v| v.len()).unwrap_or(0),
    };
    let networks = PruneResult {
        space_reclaimed: 0,
        deleted_count: n_res.networks_deleted.map(|v| v.len()).unwrap_or(0),
    };

    let volumes = if include_volumes {
        let v_res = docker
            .prune_volumes(None::<PruneVolumesOptions>)
            .await
            .map_err(|e| e.to_string())?;
        Some(PruneResult {
            space_reclaimed: v_res.space_reclaimed.unwrap_or(0).max(0) as u64,
            deleted_count: v_res.volumes_deleted.map(|v| v.len()).unwrap_or(0),
        })
    } else {
        None
    };

    let total_space_reclaimed = containers.space_reclaimed
        + images.space_reclaimed
        + volumes.as_ref().map(|v| v.space_reclaimed).unwrap_or(0);

    Ok(serde_json::json!({
        "containers": containers,
        "images": images,
        "networks": networks,
        "volumes": volumes,
        "totalSpaceReclaimed": total_space_reclaimed,
    }))
}
