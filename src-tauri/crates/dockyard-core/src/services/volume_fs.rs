use bollard::models::{ContainerCreateBody, HostConfig, Mount, MountType};
use bollard::query_parameters::{
    CreateContainerOptions, CreateImageOptions, ListContainersOptions, ListImagesOptions,
    RemoveContainerOptions, StartContainerOptions,
};
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use futures_util::StreamExt;
use std::collections::HashMap;
use std::fs::File;
use std::io::Write;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio::time::{Duration, sleep};

use crate::infrastructure::docker_client::DockerClientManager;
use crate::services::container_fs::{
    delete_container_file, exec_command_in_container, export_container_path,
    import_host_path_to_container, list_container_files, mkdir_container, read_container_file,
    rename_container_file, write_container_file,
};
use crate::services::volumes::{inspect_volume, list_volumes};
use crate::config::settings::load_settings;
use dockyard_domain::{
    ContainerState, ExportResult, FsListResult, FsReadFileOptions, FsReadFileResult,
    FsWriteFileRequest, VolumeContainerRef, VolumeDetailInfo, VolumeExecOptions, VolumeExecResult,
};

pub const VOLUME_HELPER_LABEL_KEY: &str = "dockyard.managed";
pub const VOLUME_HELPER_LABEL_VALUE: &str = "volume-helper";
const VOLUME_MOUNT_ROOT: &str = "/volume";
const HELPER_IDLE_TTL_SECS: u64 = 120;

pub fn resolve_volume_path(subpath: Option<&str>) -> Result<String, String> {
    let raw = subpath.unwrap_or("/").trim();
    let rel = raw.trim_start_matches('/');
    let mut parts: Vec<&str> = vec!["volume"];
    for seg in rel.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if parts.len() <= 1 {
                    return Err(format!("Invalid volume path: {}", subpath.unwrap_or("")));
                }
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    Ok(format!("/{}", parts.join("/")))
}

struct HelperEntry {
    container_id: String,
    timer: Option<JoinHandle<()>>,
}

#[derive(Clone, Default)]
pub struct VolumeHelperPool {
    helpers: Arc<Mutex<HashMap<String, HelperEntry>>>,
}

impl VolumeHelperPool {
    pub fn new() -> Self {
        Self::default()
    }

    async fn resolve_helper_image(mgr: &DockerClientManager) -> Result<String, String> {
        let configured = load_settings()
            .volume_helper_image
            .unwrap_or_else(|| "auto".to_string());
        let docker = mgr.get_client().await?;

        if configured != "auto" {
            let images = docker
                .list_images(Some(ListImagesOptions::default()))
                .await
                .map_err(|e| e.to_string())?;
            let exists = images
                .iter()
                .any(|img| img.repo_tags.iter().any(|t| t == &configured));
            if !exists {
                let mut stream = docker.create_image(
                    Some(CreateImageOptions {
                        from_image: Some(configured.clone()),
                        ..Default::default()
                    }),
                    None,
                    None,
                );
                while let Some(res) = stream.next().await {
                    res.map_err(|e| e.to_string())?;
                }
            }
            return Ok(configured);
        }

        let images = docker
            .list_images(Some(ListImagesOptions::default()))
            .await
            .map_err(|e| e.to_string())?;
        let all_tags: Vec<String> = images.into_iter().flat_map(|i| i.repo_tags).collect();
        for pref in ["alpine:latest", "busybox:musl", "busybox:latest"] {
            if all_tags.iter().any(|t| t == pref) {
                return Ok(pref.to_string());
            }
        }
        if let Some(any_small) = all_tags
            .iter()
            .find(|t| t.starts_with("alpine:") || t.starts_with("busybox:"))
        {
            return Ok(any_small.clone());
        }

        let fallback = "busybox:musl".to_string();
        let mut stream = docker.create_image(
            Some(CreateImageOptions {
                from_image: Some(fallback.clone()),
                ..Default::default()
            }),
            None,
            None,
        );
        while let Some(res) = stream.next().await {
            res.map_err(|e| e.to_string())?;
        }
        Ok(fallback)
    }

    fn schedule_ttl(&self, mgr: DockerClientManager, volume_name: String) -> JoinHandle<()> {
        let pool = self.clone();
        tokio::spawn(async move {
            sleep(Duration::from_secs(HELPER_IDLE_TTL_SECS)).await;
            let cid = {
                let mut guard = pool.helpers.lock().await;
                guard.remove(&volume_name).map(|e| e.container_id)
            };
            if let Some(id) = cid {
                if let Ok(docker) = mgr.get_client().await {
                    let _ = docker
                        .remove_container(
                            &id,
                            Some(RemoveContainerOptions {
                                force: true,
                                ..Default::default()
                            }),
                        )
                        .await;
                }
            }
        })
    }

    pub async fn ensure_helper(
        &self,
        mgr: &DockerClientManager,
        volume_name: &str,
    ) -> Result<String, String> {
        let existing_id = {
            let mut guard = self.helpers.lock().await;
            if let Some(entry) = guard.get_mut(volume_name) {
                if let Some(t) = entry.timer.take() {
                    t.abort();
                }
                Some(entry.container_id.clone())
            } else {
                None
            }
        };

        let docker = mgr.get_client().await?;
        if let Some(id) = existing_id {
            if let Ok(info) = docker.inspect_container(&id, None).await {
                if info.state.and_then(|s| s.running).unwrap_or(false) {
                    let timer = self.schedule_ttl(mgr.clone(), volume_name.to_string());
                    let mut guard = self.helpers.lock().await;
                    if let Some(entry) = guard.get_mut(volume_name) {
                        entry.timer = Some(timer);
                    }
                    return Ok(id);
                }
            }
        }

        let image = Self::resolve_helper_image(mgr).await?;
        let mut labels = HashMap::new();
        labels.insert(
            VOLUME_HELPER_LABEL_KEY.to_string(),
            VOLUME_HELPER_LABEL_VALUE.to_string(),
        );
        labels.insert("dockyard.volume".to_string(), volume_name.to_string());

        let created = docker
            .create_container(
                None::<CreateContainerOptions>,
                ContainerCreateBody {
                    image: Some(image),
                    cmd: Some(vec![
                        "sh".into(),
                        "-c".into(),
                        "trap 'exit 0' TERM INT; while true; do sleep 3600; done".into(),
                    ]),
                    labels: Some(labels),
                    host_config: Some(HostConfig {
                        mounts: Some(vec![Mount {
                            target: Some(VOLUME_MOUNT_ROOT.to_string()),
                            source: Some(volume_name.to_string()),
                            typ: Some(MountType::VOLUME),
                            read_only: Some(false),
                            ..Default::default()
                        }]),
                        ..Default::default()
                    }),
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.to_string())?;

        docker
            .start_container(&created.id, None::<StartContainerOptions>)
            .await
            .map_err(|e| e.to_string())?;

        let timer = self.schedule_ttl(mgr.clone(), volume_name.to_string());
        let mut guard = self.helpers.lock().await;
        guard.insert(
            volume_name.to_string(),
            HelperEntry {
                container_id: created.id.clone(),
                timer: Some(timer),
            },
        );
        Ok(created.id)
    }

    pub async fn acquire_for_pty(
        &self,
        mgr: &DockerClientManager,
        volume_name: &str,
    ) -> Result<String, String> {
        let id = self.ensure_helper(mgr, volume_name).await?;
        let mut guard = self.helpers.lock().await;
        if let Some(entry) = guard.get_mut(volume_name) {
            if let Some(t) = entry.timer.take() {
                t.abort();
            }
        }
        Ok(id)
    }

    pub async fn release_for_pty(&self, mgr: &DockerClientManager, volume_name: &str) {
        let timer = self.schedule_ttl(mgr.clone(), volume_name.to_string());
        let mut guard = self.helpers.lock().await;
        if let Some(entry) = guard.get_mut(volume_name) {
            if let Some(old) = entry.timer.take() {
                old.abort();
            }
            entry.timer = Some(timer);
        }
    }

    pub async fn cleanup_all(&self, mgr: &DockerClientManager) {
        let entries: Vec<HelperEntry> = {
            let mut guard = self.helpers.lock().await;
            guard.drain().map(|(_, v)| v).collect()
        };
        if let Ok(docker) = mgr.get_client().await {
            for mut entry in entries {
                if let Some(t) = entry.timer.take() {
                    t.abort();
                }
                let _ = docker
                    .remove_container(
                        &entry.container_id,
                        Some(RemoveContainerOptions {
                            force: true,
                            ..Default::default()
                        }),
                    )
                    .await;
            }
        }
    }
}

pub async fn get_volume_containers(
    mgr: &DockerClientManager,
    volume_name: &str,
) -> Result<Vec<VolumeContainerRef>, String> {
    let containers = mgr
        .get_client()
        .await?
        .list_containers(Some(ListContainersOptions {
            all: true,
            ..Default::default()
        }))
        .await
        .map_err(|e| e.to_string())?;

    let mut refs = Vec::new();
    for c in containers {
        if c.labels
            .as_ref()
            .and_then(|l| l.get(VOLUME_HELPER_LABEL_KEY))
            .map(String::as_str)
            == Some(VOLUME_HELPER_LABEL_VALUE)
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
        let state = ContainerState::from_docker_str(
            &c.state
                .map(|s| format!("{s:?}"))
                .unwrap_or_else(|| "exited".to_string()),
        );
        let image = c.image.unwrap_or_default();

        for m in c.mounts.unwrap_or_default() {
            if m.typ.as_deref() == Some("volume")
                && m.name.as_deref() == Some(volume_name)
            {
                refs.push(VolumeContainerRef {
                    id: id.clone(),
                    short_id: short_id.clone(),
                    name: name.clone(),
                    image: image.clone(),
                    state,
                    destination: m.destination.unwrap_or_default(),
                    rw: m.rw.unwrap_or(true),
                });
            }
        }
    }
    Ok(refs)
}

pub async fn get_volume_detail(
    mgr: &DockerClientManager,
    name: &str,
) -> Result<VolumeDetailInfo, String> {
    let (info_val, containers) =
        tokio::join!(inspect_volume(mgr, name), get_volume_containers(mgr, name));
    let info = info_val?;
    let containers = containers?;

    let labels = info
        .get("Labels")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let options = info
        .get("Options")
        .and_then(|v| serde_json::from_value(v.clone()).ok())
        .unwrap_or_default();
    let size_bytes = info
        .pointer("/UsageData/Size")
        .and_then(|v| v.as_i64())
        .filter(|&s| s >= 0);

    Ok(VolumeDetailInfo {
        name: info
            .get("Name")
            .and_then(|v| v.as_str())
            .unwrap_or(name)
            .to_string(),
        driver: info
            .get("Driver")
            .and_then(|v| v.as_str())
            .unwrap_or("local")
            .to_string(),
        mountpoint: info
            .get("Mountpoint")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        scope: info
            .get("Scope")
            .and_then(|v| v.as_str())
            .unwrap_or("local")
            .to_string(),
        created_at: info
            .get("CreatedAt")
            .and_then(|v| v.as_str())
            .map(str::to_string),
        labels,
        options,
        in_use: !containers.is_empty(),
        containers,
        size_bytes,
    })
}

fn strip_volume_prefix(container_path: &str) -> String {
    if container_path == VOLUME_MOUNT_ROOT {
        "/".to_string()
    } else if let Some(rest) = container_path.strip_prefix(VOLUME_MOUNT_ROOT) {
        if rest.is_empty() {
            "/".to_string()
        } else {
            rest.to_string()
        }
    } else {
        container_path.to_string()
    }
}

pub async fn list_volume_files(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    sub_path: Option<&str>,
) -> Result<FsListResult, String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(sub_path)?;
    let mut res = list_container_files(mgr, &helper_id, Some(&target)).await?;
    res.path = strip_volume_prefix(&res.path);
    for entry in &mut res.entries {
        entry.path = strip_volume_prefix(&entry.path);
    }
    Ok(res)
}

pub async fn read_volume_file(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    sub_path: &str,
    opts: Option<FsReadFileOptions>,
) -> Result<FsReadFileResult, String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(Some(sub_path))?;
    let mut res = read_container_file(mgr, &helper_id, &target, opts).await?;
    res.path = strip_volume_prefix(&res.path);
    Ok(res)
}

pub async fn write_volume_file(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    mut req: FsWriteFileRequest,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    req.path = resolve_volume_path(Some(&req.path))?;
    write_container_file(mgr, &helper_id, req).await
}

pub async fn delete_volume_file(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    sub_path: &str,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(Some(sub_path))?;
    if target == VOLUME_MOUNT_ROOT {
        return Err("Refusing to delete volume root".to_string());
    }
    delete_container_file(mgr, &helper_id, &target).await
}

pub async fn mkdir_volume(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    sub_path: &str,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(Some(sub_path))?;
    mkdir_container(mgr, &helper_id, &target).await
}

pub async fn rename_volume_file(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    old_sub_path: &str,
    new_sub_path: &str,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let src = resolve_volume_path(Some(old_sub_path))?;
    let dst = resolve_volume_path(Some(new_sub_path))?;
    rename_container_file(mgr, &helper_id, &src, &dst).await
}

pub async fn export_volume_file(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    sub_path: &str,
    host_dest_path: &str,
) -> Result<ExportResult, String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(Some(sub_path))?;
    export_container_path(mgr, &helper_id, &target, host_dest_path).await
}

pub async fn import_host_to_volume(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    host_src_path: &str,
    target_sub_dir: &str,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(Some(target_sub_dir))?;
    import_host_path_to_container(mgr, &helper_id, host_src_path, &target).await
}

pub async fn exec_in_volume(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    cmd: Vec<String>,
    is_string_cmd: bool,
    opts: Option<VolumeExecOptions>,
) -> Result<VolumeExecResult, String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let workdir = resolve_volume_path(opts.as_ref().and_then(|o| o.subpath.as_deref()))?;
    let argv = if is_string_cmd {
        vec![
            "sh".to_string(),
            "-c".to_string(),
            cmd.into_iter().next().unwrap_or_default(),
        ]
    } else {
        cmd
    };
    exec_command_in_container(
        mgr,
        &helper_id,
        argv,
        Some(&workdir),
        None,
        None,
        opts.and_then(|o| o.timeout_ms),
    )
    .await
}

pub async fn export_volume_archive(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    host_dest_path: &str,
    subpath: Option<&str>,
) -> Result<ExportResult, String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(subpath)?;
    let docker = mgr.get_client().await?;
    let mut stream = docker.download_from_container(
        &helper_id,
        Some(bollard::query_parameters::DownloadFromContainerOptions { path: target }),
    );
    let mut tar_bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        tar_bytes.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
    }

    let dest = Path::new(host_dest_path);
    if let Some(parent) = dest.parent() {
        std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let out_file = File::create(dest).map_err(|e| e.to_string())?;
    let mut encoder = GzEncoder::new(out_file, Compression::default());
    encoder.write_all(&tar_bytes).map_err(|e| e.to_string())?;
    let file = encoder.finish().map_err(|e| e.to_string())?;
    let bytes_written = file.metadata().map(|m| m.len()).unwrap_or(0);

    Ok(ExportResult {
        bytes_written,
        destination: host_dest_path.to_string(),
    })
}

pub async fn import_volume_archive(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    name: &str,
    host_src_path: &str,
    target_subpath: Option<&str>,
) -> Result<(), String> {
    let helper_id = pool.ensure_helper(mgr, name).await?;
    let target = resolve_volume_path(target_subpath)?;
    let raw = std::fs::read(host_src_path).map_err(|e| e.to_string())?;
    let is_gzip = raw.len() >= 2 && raw[0] == 0x1f && raw[1] == 0x8b;
    let tar_bytes = if is_gzip {
        let mut decoder = GzDecoder::new(&raw[..]);
        let mut out = Vec::new();
        std::io::Read::read_to_end(&mut decoder, &mut out).map_err(|e| e.to_string())?;
        out
    } else {
        raw
    };

    mgr.get_client()
        .await?
        .upload_to_container(
            &helper_id,
            Some(bollard::query_parameters::UploadToContainerOptions {
                path: target,
                ..Default::default()
            }),
            bollard::body_full(bytes::Bytes::from(tar_bytes)),
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn clone_volume(
    mgr: &DockerClientManager,
    pool: &VolumeHelperPool,
    source_name: &str,
    target_name: &str,
) -> Result<dockyard_domain::VolumeSummary, String> {
    let target_trimmed = target_name.trim();
    if target_trimmed.is_empty() {
        return Err("Target volume name cannot be empty".to_string());
    }
    let created = crate::services::volumes::create_volume(
        mgr,
        dockyard_domain::CreateVolumeRequest {
            name: target_trimmed.to_string(),
            driver: None,
        },
    )
    .await?;

    let src_helper = pool.ensure_helper(mgr, source_name).await?;
    let dst_helper = pool.ensure_helper(mgr, target_trimmed).await?;
    let docker = mgr.get_client().await?;
    let mut stream = docker.download_from_container(
        &src_helper,
        Some(bollard::query_parameters::DownloadFromContainerOptions {
            path: format!("{VOLUME_MOUNT_ROOT}/."),
        }),
    );
    let mut tar_bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        tar_bytes.extend_from_slice(&chunk.map_err(|e| e.to_string())?);
    }
    docker
        .upload_to_container(
            &dst_helper,
            Some(bollard::query_parameters::UploadToContainerOptions {
                path: VOLUME_MOUNT_ROOT.to_string(),
                ..Default::default()
            }),
            bollard::body_full(bytes::Bytes::from(tar_bytes)),
        )
        .await
        .map_err(|e| e.to_string())?;

    let _ = list_volumes(mgr).await;
    Ok(created)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guards_against_volume_path_traversal() {
        assert_eq!(resolve_volume_path(None).unwrap(), "/volume");
        assert_eq!(resolve_volume_path(Some("/data/app.db")).unwrap(), "/volume/data/app.db");
        assert!(resolve_volume_path(Some("../../etc/passwd")).is_err());
    }
}
