use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use bollard::exec::{CreateExecOptions, StartExecResults};
use bollard::query_parameters::{
    DownloadFromContainerOptions, InspectContainerOptions, TopOptions,
    UploadToContainerOptions,
};
use bytes::Bytes;
use futures_util::StreamExt;
use std::path::Path;
use tokio::time::{Duration, timeout};

use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::tar_archive::{
    create_directory_tar, create_single_file_tar, format_unix_mode, is_binary_buffer,
    parse_tar_buffer,
};
use dockyard_domain::{
    ContainerChangeEntry, ContainerHealthInfo, ContainerMount, ContainerTopResult, ExportResult,
    FsChangeKind, FsEntry, FsEntryType, FsListResult, FsReadFileOptions, FsReadFileResult,
    FsWriteFileRequest, HealthLogEntry, VolumeExecResult,
};

const DEFAULT_MAX_READ_BYTES: usize = 512 * 1024;

pub fn normalize_posix_path(p: Option<&str>) -> String {
    let raw = p.unwrap_or("/").trim();
    if raw.is_empty() {
        return "/".to_string();
    }
    let mut parts: Vec<&str> = Vec::new();
    for seg in raw.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            s => parts.push(s),
        }
    }
    if parts.is_empty() {
        "/".to_string()
    } else {
        format!("/{}", parts.join("/"))
    }
}

fn posix_join(base: &str, name: &str) -> String {
    if base == "/" {
        format!("/{name}")
    } else {
        format!("{base}/{name}")
    }
}

fn posix_parent_and_name(p: &str) -> (String, String) {
    let norm = normalize_posix_path(Some(p));
    if norm == "/" {
        return ("/".to_string(), "".to_string());
    }
    match norm.rsplit_once('/') {
        Some(("", name)) => ("/".to_string(), name.to_string()),
        Some((parent, name)) => (parent.to_string(), name.to_string()),
        None => ("/".to_string(), norm),
    }
}

pub async fn exec_command_in_container(
    mgr: &DockerClientManager,
    container_id: &str,
    cmd: Vec<String>,
    workdir: Option<&str>,
    env: Option<Vec<String>>,
    user: Option<&str>,
    timeout_ms: Option<u64>,
) -> Result<VolumeExecResult, String> {
    let docker = mgr.get_client().await?;
    let exec = docker
        .create_exec(
            container_id,
            CreateExecOptions {
                attach_stdout: Some(true),
                attach_stderr: Some(true),
                tty: Some(false),
                cmd: Some(cmd),
                working_dir: workdir.map(str::to_string),
                env,
                user: user.map(str::to_string),
                ..Default::default()
            },
        )
        .await
        .map_err(|e| e.to_string())?;

    let ms = timeout_ms.unwrap_or(30_000);
    let mut stdout = String::new();
    let mut stderr = String::new();

    let run_fut = async {
        match docker.start_exec(&exec.id, None).await.map_err(|e| e.to_string())? {
            StartExecResults::Attached { mut output, .. } => {
                while let Some(item) = output.next().await {
                    match item {
                        Ok(bollard::container::LogOutput::StdOut { message }) => {
                            stdout.push_str(&String::from_utf8_lossy(&message));
                        }
                        Ok(bollard::container::LogOutput::StdErr { message }) => {
                            stderr.push_str(&String::from_utf8_lossy(&message));
                        }
                        Ok(bollard::container::LogOutput::Console { message }) => {
                            stdout.push_str(&String::from_utf8_lossy(&message));
                        }
                        Ok(_) => {}
                        Err(e) => return Err(e.to_string()),
                    }
                }
            }
            StartExecResults::Detached => {}
        }
        Ok::<(), String>(())
    };

    timeout(Duration::from_millis(ms), run_fut)
        .await
        .map_err(|_| format!("Command timed out after {ms}ms"))??;

    let inspect = docker
        .inspect_exec(&exec.id)
        .await
        .map_err(|e| e.to_string())?;
    Ok(VolumeExecResult {
        exit_code: inspect.exit_code.unwrap_or(0),
        stdout,
        stderr,
    })
}

pub async fn get_container_mounts(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<Vec<ContainerMount>, String> {
    let info = mgr
        .get_client()
        .await?
        .inspect_container(id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| e.to_string())?;
    Ok(info
        .mounts
        .unwrap_or_default()
        .into_iter()
        .map(|m| {
            let t = m
                .typ
                .map(|x| format!("{x:?}").to_lowercase())
                .unwrap_or_else(|| "other".to_string());
            let mount_type = match t.as_str() {
                "volume" | "bind" | "tmpfs" | "npipe" => t,
                _ => "other".to_string(),
            };
            ContainerMount {
                mount_type,
                name: m.name,
                source: m.source.unwrap_or_default(),
                destination: m.destination.unwrap_or_default(),
                rw: m.rw.unwrap_or(true),
                driver: m.driver,
                propagation: m.propagation,
            }
        })
        .collect())
}

pub async fn get_container_top(
    mgr: &DockerClientManager,
    id: &str,
    ps_args: Option<&str>,
) -> Result<ContainerTopResult, String> {
    let res = mgr
        .get_client()
        .await?
        .top_processes(
            id,
            ps_args.map(|s| TopOptions {
                ps_args: s.to_string(),
            }),
        )
        .await
        .map_err(|e| e.to_string())?;
    Ok(ContainerTopResult {
        titles: res.titles.unwrap_or_default(),
        processes: res.processes.unwrap_or_default(),
    })
}

pub async fn get_container_health(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<ContainerHealthInfo, String> {
    let info = mgr
        .get_client()
        .await?
        .inspect_container(id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| e.to_string())?;
    let health = info.state.and_then(|s| s.health);
    let Some(h) = health else {
        return Ok(ContainerHealthInfo {
            status: "none".to_string(),
            failing_streak: 0,
            log: Vec::new(),
        });
    };
    let status = h
        .status
        .map(|s| format!("{s:?}").to_lowercase())
        .unwrap_or_else(|| "none".to_string());
    let log = h
        .log
        .unwrap_or_default()
        .into_iter()
        .map(|l| HealthLogEntry {
            start: l.start.unwrap_or_default(),
            end: l.end.unwrap_or_default(),
            exit_code: l.exit_code.unwrap_or(0),
            output: l.output.unwrap_or_default(),
        })
        .collect();
    Ok(ContainerHealthInfo {
        status,
        failing_streak: h.failing_streak.unwrap_or(0),
        log,
    })
}

pub async fn get_container_changes(
    mgr: &DockerClientManager,
    id: &str,
) -> Result<Vec<ContainerChangeEntry>, String> {
    let changes = mgr
        .get_client()
        .await?
        .container_changes(id)
        .await
        .map_err(|e| e.to_string())?
        .unwrap_or_default();

    Ok(changes
        .into_iter()
        .map(|c| {
            let kind = match format!("{:?}", c.kind).to_lowercase().as_str() {
                "added" => FsChangeKind::Added,
                "deleted" => FsChangeKind::Deleted,
                _ => FsChangeKind::Modified,
            };
            ContainerChangeEntry { path: c.path, kind }
        })
        .collect())
}

pub async fn list_container_files(
    mgr: &DockerClientManager,
    id: &str,
    dir_path: Option<&str>,
) -> Result<FsListResult, String> {
    let norm = normalize_posix_path(dir_path);
    let docker = mgr.get_client().await?;
    let info = docker
        .inspect_container(id, None::<InspectContainerOptions>)
        .await
        .map_err(|e| e.to_string())?;
    let is_running = info.state.and_then(|s| s.running).unwrap_or(false);

    if is_running {
        let script = r#"TARGET="$1"
if [ ! -e "$TARGET" ]; then
  echo "__ERR__:NOT_FOUND"
  exit 2
fi
if [ ! -d "$TARGET" ]; then
  echo "__ERR__:NOT_DIR"
  exit 3
fi
cd "$TARGET" || exit 4
for f in * .[!.]* ..?*; do
  [ -e "$f" ] || [ -L "$f" ] || continue
  if [ -L "$f" ]; then
    t="l"
    lt=$(readlink "$f" 2>/dev/null || echo "")
  elif [ -d "$f" ]; then
    t="d"
    lt=""
  else
    t="f"
    lt=""
  fi
  sz=$(stat -c "%s" "$f" 2>/dev/null || wc -c < "$f" 2>/dev/null || echo 0)
  md=$(stat -c "%A" "$f" 2>/dev/null || echo "----------")
  mt=$(stat -c "%Y" "$f" 2>/dev/null || echo 0)
  printf "%s\t%s\t%s\t%s\t%s\t%s\n" "$t" "$sz" "$md" "$mt" "$f" "$lt"
done"#;
        let res = exec_command_in_container(
            mgr,
            id,
            vec!["sh".into(), "-c".into(), script.into(), "sh".into(), norm.clone()],
            None,
            None,
            None,
            Some(15_000),
        )
        .await?;

        if res.exit_code != 0 {
            if res.stdout.contains("__ERR__:NOT_FOUND") {
                return Err(format!("Path not found: {norm}"));
            }
            if res.stdout.contains("__ERR__:NOT_DIR") {
                return Err(format!("Not a directory: {norm}"));
            }
            return Err(if res.stderr.is_empty() {
                res.stdout
            } else {
                res.stderr
            });
        }

        let mut entries: Vec<FsEntry> = Vec::new();
        for line in res.stdout.lines() {
            let parts: Vec<&str> = line.split('\t').collect();
            if parts.len() < 5 {
                continue;
            }
            let entry_type = match parts[0] {
                "d" => FsEntryType::Dir,
                "l" => FsEntryType::Symlink,
                "f" => FsEntryType::File,
                _ => FsEntryType::Other,
            };
            let size = parts[1].parse::<u64>().unwrap_or(0);
            let mode = parts[2].to_string();
            let mtime = parts[3]
                .parse::<i64>()
                .ok()
                .filter(|&s| s > 0)
                .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
                .map(|dt| dt.to_rfc3339());
            let name = parts[4].to_string();
            let link_target = parts
                .get(5)
                .map(|s| s.to_string())
                .filter(|s| !s.is_empty());

            entries.push(FsEntry {
                path: posix_join(&norm, &name),
                name,
                entry_type,
                size,
                mode,
                owner: None,
                group: None,
                mtime,
                link_target,
                change_kind: None,
            });
        }

        entries.sort_by(|a, b| {
            let a_dir = matches!(a.entry_type, FsEntryType::Dir);
            let b_dir = matches!(b.entry_type, FsEntryType::Dir);
            b_dir.cmp(&a_dir).then_with(|| a.name.cmp(&b.name))
        });

        return Ok(FsListResult {
            path: norm,
            entries,
            mode: "live".to_string(),
            note: None,
        });
    }

    // Stopped container fallback: list changes
    let changes = get_container_changes(mgr, id).await?;
    let mut entries: Vec<FsEntry> = changes
        .into_iter()
        .filter(|c| {
            let p = normalize_posix_path(Some(&c.path));
            let (parent, _) = posix_parent_and_name(&p);
            parent == norm || (norm == "/" && p.matches('/').count() == 1)
        })
        .map(|c| {
            let p = normalize_posix_path(Some(&c.path));
            let (_, name) = posix_parent_and_name(&p);
            FsEntry {
                name,
                path: p,
                entry_type: FsEntryType::File,
                size: 0,
                mode: "----------".to_string(),
                owner: None,
                group: None,
                mtime: None,
                link_target: None,
                change_kind: Some(c.kind),
            }
        })
        .collect();
    entries.sort_by(|a, b| a.name.cmp(&b.name));

    Ok(FsListResult {
        path: norm,
        entries,
        mode: "changes-only".to_string(),
        note: Some("Container is stopped; showing filesystem diff entries only. Start the container to browse the full filesystem.".to_string()),
    })
}

async fn download_container_tar(
    mgr: &DockerClientManager,
    id: &str,
    container_path: &str,
) -> Result<Vec<u8>, String> {
    let docker = mgr.get_client().await?;
    let mut stream = docker.download_from_container(
        id,
        Some(DownloadFromContainerOptions {
            path: container_path.to_string(),
        }),
    );
    let mut buf = Vec::new();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        buf.extend_from_slice(&bytes);
    }
    Ok(buf)
}

pub async fn read_container_file(
    mgr: &DockerClientManager,
    id: &str,
    file_path: &str,
    opts: Option<FsReadFileOptions>,
) -> Result<FsReadFileResult, String> {
    let norm = normalize_posix_path(Some(file_path));
    let tar_bytes = download_container_tar(mgr, id, &norm).await?;
    let entries = parse_tar_buffer(&tar_bytes)?;
    let entry = entries
        .into_iter()
        .find(|e| matches!(e.entry_type, FsEntryType::File))
        .ok_or_else(|| format!("File not found or is a directory: {norm}"))?;

    let max_bytes = opts
        .as_ref()
        .and_then(|o| o.max_bytes)
        .unwrap_or(DEFAULT_MAX_READ_BYTES);
    let truncated = entry.data.len() > max_bytes;
    let slice = if truncated {
        &entry.data[..max_bytes]
    } else {
        &entry.data[..]
    };

    let binary = is_binary_buffer(slice);
    let requested_enc = opts
        .as_ref()
        .and_then(|o| o.encoding.as_deref())
        .unwrap_or("auto");
    let use_base64 = requested_enc == "base64" || (requested_enc == "auto" && binary);
    let (encoding, content) = if use_base64 {
        ("base64".to_string(), BASE64.encode(slice))
    } else {
        (
            "utf8".to_string(),
            String::from_utf8_lossy(slice).into_owned(),
        )
    };

    Ok(FsReadFileResult {
        path: norm,
        size: entry.data.len(),
        encoding,
        content,
        is_binary: binary,
        truncated,
        mode: Some(format_unix_mode(entry.mode, FsEntryType::File)),
        mtime: chrono::DateTime::from_timestamp(entry.mtime_secs as i64, 0)
            .map(|dt| dt.to_rfc3339()),
    })
}

pub async fn write_container_file(
    mgr: &DockerClientManager,
    id: &str,
    req: FsWriteFileRequest,
) -> Result<(), String> {
    let norm = normalize_posix_path(Some(&req.path));
    let (parent, name) = posix_parent_and_name(&norm);
    if name.is_empty() {
        return Err("Invalid file path".to_string());
    }
    let data = if req.encoding.as_deref() == Some("base64") {
        BASE64
            .decode(req.content.trim())
            .map_err(|e| format!("Invalid base64 content: {e}"))?
    } else {
        req.content.into_bytes()
    };
    let tar_bytes = create_single_file_tar(&name, &data, req.mode.unwrap_or(0o644))?;
    let docker = mgr.get_client().await?;
    docker
        .upload_to_container(
            id,
            Some(UploadToContainerOptions {
                path: parent,
                ..Default::default()
            }),
            bollard::body_full(Bytes::from(tar_bytes)),
        )
        .await
        .map_err(|e| e.to_string())
}

pub async fn delete_container_file(
    mgr: &DockerClientManager,
    id: &str,
    target_path: &str,
) -> Result<(), String> {
    let norm = normalize_posix_path(Some(target_path));
    if norm == "/" {
        return Err("Refusing to delete root directory".to_string());
    }
    let res = exec_command_in_container(
        mgr,
        id,
        vec!["rm".into(), "-rf".into(), norm],
        None,
        None,
        None,
        None,
    )
    .await?;
    if res.exit_code != 0 {
        return Err(if res.stderr.is_empty() {
            "Failed to delete path".to_string()
        } else {
            res.stderr
        });
    }
    Ok(())
}

pub async fn mkdir_container(
    mgr: &DockerClientManager,
    id: &str,
    dir_path: &str,
) -> Result<(), String> {
    let norm = normalize_posix_path(Some(dir_path));
    let res = exec_command_in_container(
        mgr,
        id,
        vec!["mkdir".into(), "-p".into(), norm],
        None,
        None,
        None,
        None,
    )
    .await?;
    if res.exit_code != 0 {
        return Err(if res.stderr.is_empty() {
            "Failed to create directory".to_string()
        } else {
            res.stderr
        });
    }
    Ok(())
}

pub async fn rename_container_file(
    mgr: &DockerClientManager,
    id: &str,
    old_path: &str,
    new_path: &str,
) -> Result<(), String> {
    let src = normalize_posix_path(Some(old_path));
    let dst = normalize_posix_path(Some(new_path));
    let res = exec_command_in_container(
        mgr,
        id,
        vec!["mv".into(), src, dst],
        None,
        None,
        None,
        None,
    )
    .await?;
    if res.exit_code != 0 {
        return Err(if res.stderr.is_empty() {
            "Failed to rename path".to_string()
        } else {
            res.stderr
        });
    }
    Ok(())
}

pub async fn export_container_path(
    mgr: &DockerClientManager,
    id: &str,
    container_path: &str,
    host_dest_path: &str,
) -> Result<ExportResult, String> {
    let norm = normalize_posix_path(Some(container_path));
    let tar_bytes = download_container_tar(mgr, id, &norm).await?;
    let entries = parse_tar_buffer(&tar_bytes)?;

    if entries.len() == 1 && matches!(entries[0].entry_type, FsEntryType::File) {
        let dest = Path::new(host_dest_path);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        std::fs::write(dest, &entries[0].data).map_err(|e| e.to_string())?;
        return Ok(ExportResult {
            bytes_written: entries[0].data.len() as u64,
            destination: host_dest_path.to_string(),
        });
    }

    let dest = Path::new(host_dest_path);
    std::fs::create_dir_all(dest).map_err(|e| e.to_string())?;
    let mut archive = tar::Archive::new(std::io::Cursor::new(&tar_bytes));
    archive.unpack(dest).map_err(|e| e.to_string())?;

    Ok(ExportResult {
        bytes_written: tar_bytes.len() as u64,
        destination: host_dest_path.to_string(),
    })
}

pub async fn import_host_path_to_container(
    mgr: &DockerClientManager,
    id: &str,
    host_src_path: &str,
    container_dest_dir: &str,
) -> Result<(), String> {
    let norm_dest = normalize_posix_path(Some(container_dest_dir));
    let tar_bytes = create_directory_tar(Path::new(host_src_path), None)?;
    mgr.get_client()
        .await?
        .upload_to_container(
            id,
            Some(UploadToContainerOptions {
                path: norm_dest,
                ..Default::default()
            }),
            bollard::body_full(Bytes::from(tar_bytes)),
        )
        .await
        .map_err(|e| e.to_string())
}
