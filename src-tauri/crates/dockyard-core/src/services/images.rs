use bollard::query_parameters::{
    CreateImageOptions, ListContainersOptions, ListImagesOptions, PruneImagesOptions,
    RemoveImageOptions, TagImageOptions,
};
use futures_util::StreamExt;
use std::collections::{HashMap, HashSet};

use crate::infrastructure::docker_client::DockerClientManager;
use crate::services::tasks::CancelToken;
use dockyard_domain::{ImageSummary, PruneResult, PullProgressEvent};

pub async fn list_images(mgr: &DockerClientManager) -> Result<Vec<ImageSummary>, String> {
    let docker = mgr.get_client().await?;
    let (images_res, containers_res) = tokio::join!(
        docker.list_images(Some(ListImagesOptions {
            all: false,
            ..Default::default()
        })),
        docker.list_containers(Some(ListContainersOptions {
            all: true,
            ..Default::default()
        }))
    );

    let images = images_res.map_err(|e| e.to_string())?;
    let containers = containers_res.map_err(|e| e.to_string())?;

    let in_use: HashSet<String> = containers
        .iter()
        .filter_map(|c| c.image_id.clone())
        .collect();

    Ok(images
        .into_iter()
        .map(|img| {
            let short_id = img
                .id
                .strip_prefix("sha256:")
                .unwrap_or(&img.id)
                .chars()
                .take(12)
                .collect();
            let repo_tags = if img.repo_tags.is_empty() {
                vec!["<none>:<none>".to_string()]
            } else {
                img.repo_tags
            };
            let count = containers
                .iter()
                .filter(|c| c.image_id.as_deref() == Some(img.id.as_str()))
                .count() as i64;
            ImageSummary {
                in_use: in_use.contains(&img.id),
                id: img.id,
                short_id,
                repo_tags,
                size: img.size,
                created: img.created,
                containers: count,
            }
        })
        .collect())
}

pub async fn pull_image<F>(
    mgr: &DockerClientManager,
    image_ref: &str,
    pull_id: &str,
    on_progress: F,
) -> Result<(), String>
where
    F: FnMut(PullProgressEvent),
{
    pull_image_cancellable(mgr, image_ref, pull_id, None, on_progress).await
}

pub async fn pull_image_cancellable<F>(
    mgr: &DockerClientManager,
    image_ref: &str,
    pull_id: &str,
    cancel: Option<CancelToken>,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(PullProgressEvent),
{
    if cancel.as_ref().is_some_and(|c| c.is_cancelled()) {
        return Err("Operation cancelled".to_string());
    }

    let docker = mgr.get_client().await?;
    let full_ref = if image_ref.contains(':') {
        image_ref.to_string()
    } else {
        format!("{image_ref}:latest")
    };

    let mut stream = docker.create_image(
        Some(CreateImageOptions {
            from_image: Some(full_ref),
            ..Default::default()
        }),
        None,
        None,
    );

    let mut cancel_rx = cancel;
    loop {
        let next_item = tokio::select! {
            item = stream.next() => item,
            _ = async {
                match cancel_rx.as_mut() {
                    Some(token) => token.cancelled().await,
                    None => std::future::pending::<()>().await,
                }
            } => {
                let msg = "Cancelled by user".to_string();
                on_progress(PullProgressEvent {
                    pull_id: pull_id.to_string(),
                    id: None,
                    status: "Cancelled".to_string(),
                    progress: None,
                    current: None,
                    total: None,
                    done: Some(true),
                    error: Some(msg.clone()),
                });
                return Err(msg);
            }
        };
        let Some(item) = next_item else {
            break;
        };
        match item {
            Ok(info) => {
                on_progress(PullProgressEvent {
                    pull_id: pull_id.to_string(),
                    id: info.id,
                    status: info.status.unwrap_or_default(),
                    progress: info.progress_detail.as_ref().and_then(|d| {
                        match (d.current, d.total) {
                            (Some(c), Some(t)) if t > 0 => Some(format!("{c}/{t}")),
                            _ => None,
                        }
                    }),
                    current: info.progress_detail.as_ref().and_then(|d| d.current),
                    total: info.progress_detail.as_ref().and_then(|d| d.total),
                    done: None,
                    error: None,
                });
            }
            Err(e) => {
                let msg = e.to_string();
                on_progress(PullProgressEvent {
                    pull_id: pull_id.to_string(),
                    id: None,
                    status: "Error".to_string(),
                    progress: None,
                    current: None,
                    total: None,
                    done: Some(true),
                    error: Some(msg.clone()),
                });
                return Err(msg);
            }
        }
    }

    on_progress(PullProgressEvent {
        pull_id: pull_id.to_string(),
        id: None,
        status: "Pull complete".to_string(),
        progress: None,
        current: None,
        total: None,
        done: Some(true),
        error: None,
    });
    Ok(())
}

pub async fn remove_image(
    mgr: &DockerClientManager,
    id: &str,
    force: bool,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .remove_image(
            id,
            Some(RemoveImageOptions {
                force,
                ..Default::default()
            }),
            None,
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(())
}

pub async fn inspect_image(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<serde_json::Value, String> {
    let info = mgr
        .get_client()
        .await?
        .inspect_image(id)
        .await
        .map_err(|e| e.to_string())?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

pub async fn get_image_history(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<Vec<serde_json::Value>, String> {
    let history = mgr
        .get_client()
        .await?
        .image_history(id)
        .await
        .map_err(|e| e.to_string())?;
    history
        .into_iter()
        .map(|h| serde_json::to_value(h).map_err(|e| e.to_string()))
        .collect()
}

pub async fn tag_image(
    mgr: &DockerClientManager,
    id: &str,
    repo: &str,
    tag: Option<&str>,
) -> Result<(), String> {
    mgr.get_client()
        .await?
        .tag_image(
            id,
            Some(TagImageOptions {
                repo: Some(repo.to_string()),
                tag: Some(tag.unwrap_or("latest").to_string()),
            }),
        )
        .await
        .map_err(|e| e.to_string())
}

fn prune_unused_images_options() -> PruneImagesOptions {
    let mut filters = HashMap::new();
    filters.insert("dangling".to_string(), vec!["false".to_string()]);
    PruneImagesOptions {
        filters: Some(filters),
    }
}

pub async fn prune_images(mgr: &DockerClientManager) -> Result<PruneResult, String> {
    let res = mgr
        .get_client()
        .await?
        .prune_images(Some(prune_unused_images_options()))
        .await
        .map_err(|e| e.to_string())?;
    Ok(PruneResult {
        space_reclaimed: res.space_reclaimed.unwrap_or(0).max(0) as u64,
        deleted_count: res.images_deleted.map(|v| v.len()).unwrap_or(0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prune_unused_images_options_sets_dangling_false() {
        let options = prune_unused_images_options();
        let filters = options.filters.expect("filters should be set");
        assert_eq!(filters.get("dangling"), Some(&vec!["false".to_string()]));
    }
}
