use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64};
use bollard::exec::{CreateExecOptions, StartExecResults};
use bollard::query_parameters::{
    DownloadFromContainerOptions, InspectContainerOptions, TopOptions,
    UploadToContainerOptions,
};
use bytes::Bytes;
use futures_util::StreamExt;
use std::collections::{HashMap, HashSet};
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

fn is_exec_shell_unavailable(err: &str) -> bool {
    let lower = err.to_lowercase();
    lower.contains("executable file not found")
        || lower.contains("no such file or directory")
        || lower.contains("not found in $path")
        || lower.contains("oci runtime exec failed")
        || lower.contains("is paused")
        || lower.contains("is restarting")
}

fn map_stat_file_type(raw: &str) -> FsEntryType {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.contains("directory") {
        FsEntryType::Dir
    } else if lower.contains("symbolic link") || lower.contains("symlink") {
        FsEntryType::Symlink
    } else if lower.contains("regular") {
        FsEntryType::File
    } else {
        FsEntryType::Other
    }
}

pub fn parse_container_list_output(norm: &str, stdout: &str) -> Vec<FsEntry> {
    let mut entries: Vec<FsEntry> = Vec::new();
    let mut idx_by_name: HashMap<String, usize> = HashMap::new();

    for line in stdout.lines() {
        let parts: Vec<&str> = line.split('\t').collect();
        match parts.first().copied() {
            Some("S") if parts.len() >= 6 => {
                let entry_type = map_stat_file_type(parts[1]);
                let size = parts[2].parse::<u64>().unwrap_or(0);
                let mode = parts[3].to_string();
                let mtime = parts[4]
                    .parse::<i64>()
                    .ok()
                    .filter(|&s| s > 0)
                    .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
                    .map(|dt| dt.to_rfc3339());
                let name = parts[5..].join("\t");
                if name.is_empty() {
                    continue;
                }
                let idx = entries.len();
                idx_by_name.insert(name.clone(), idx);
                entries.push(FsEntry {
                    path: posix_join(norm, &name),
                    name,
                    entry_type,
                    size,
                    mode,
                    owner: None,
                    group: None,
                    mtime,
                    link_target: None,
                    change_kind: None,
                });
            }
            Some("L") if parts.len() >= 3 => {
                let name = parts[1];
                let link_target = parts[2..].join("\t");
                if !link_target.is_empty() {
                    if let Some(&idx) = idx_by_name.get(name) {
                        entries[idx].link_target = Some(link_target);
                    }
                }
            }
            Some("P") if parts.len() >= 6 => {
                let entry_type = match parts[1] {
                    "d" => FsEntryType::Dir,
                    "l" => FsEntryType::Symlink,
                    "f" => FsEntryType::File,
                    _ => FsEntryType::Other,
                };
                let size = parts[2].parse::<u64>().unwrap_or(0);
                let mode = parts[3].to_string();
                let mtime = parts[4]
                    .parse::<i64>()
                    .ok()
                    .filter(|&s| s > 0)
                    .and_then(|s| chrono::DateTime::from_timestamp(s, 0))
                    .map(|dt| dt.to_rfc3339());
                let name = parts[5].to_string();
                if name.is_empty() {
                    continue;
                }
                let link_target = parts
                    .get(6)
                    .map(|s| s.to_string())
                    .filter(|s| !s.is_empty());
                entries.push(FsEntry {
                    path: posix_join(norm, &name),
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
            _ => {}
        }
    }

    entries.sort_by(|a, b| {
        let a_dir = matches!(a.entry_type, FsEntryType::Dir);
        let b_dir = matches!(b.entry_type, FsEntryType::Dir);
        b_dir.cmp(&a_dir).then_with(|| a.name.cmp(&b.name))
    });
    entries
}

pub fn build_changes_fallback_entries(
    norm: &str,
    changes: Vec<ContainerChangeEntry>,
) -> Vec<FsEntry> {
    let mut entries: Vec<FsEntry> = Vec::new();
    let mut seen_names: HashSet<String> = HashSet::new();
    let mut child_dirs: HashSet<String> = HashSet::new();
    let prefix = if norm == "/" {
        "/".to_string()
    } else {
        format!("{norm}/")
    };

    for c in changes {
        let p = normalize_posix_path(Some(&c.path));
        if p == norm {
            continue;
        }
        let (parent, name) = posix_parent_and_name(&p);
        if parent == norm && !name.is_empty() {
            if seen_names.insert(name.clone()) {
                entries.push(FsEntry {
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
                });
            }
        } else if let Some(rest) = p.strip_prefix(&prefix) {
            if let Some((first_seg, _)) = rest.split_once('/') {
                if !first_seg.is_empty() {
                    child_dirs.insert(first_seg.to_string());
                }
            }
        }
    }

    for dir_name in child_dirs {
        if seen_names.insert(dir_name.clone()) {
            entries.push(FsEntry {
                path: posix_join(norm, &dir_name),
                name: dir_name,
                entry_type: FsEntryType::Dir,
                size: 0,
                mode: "drwxr-xr-x".to_string(),
                owner: None,
                group: None,
                mtime: None,
                link_target: None,
                change_kind: Some(FsChangeKind::Modified),
            });
        }
    }

    entries.sort_by(|a, b| {
        let a_dir = matches!(a.entry_type, FsEntryType::Dir);
        let b_dir = matches!(b.entry_type, FsEntryType::Dir);
        b_dir.cmp(&a_dir).then_with(|| a.name.cmp(&b.name))
    });
    entries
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
    let state = info.state;
    let is_running = state.as_ref().and_then(|s| s.running).unwrap_or(false);
    let is_paused = state.as_ref().and_then(|s| s.paused).unwrap_or(false);

    if is_running && !is_paused {
        let script = concat!(
            "TARGET=\"$1\"\n",
            "if [ ! -e \"$TARGET\" ]; then\n",
            "  echo \"__ERR__:NOT_FOUND\"\n",
            "  exit 2\n",
            "fi\n",
            "if [ ! -d \"$TARGET\" ]; then\n",
            "  echo \"__ERR__:NOT_DIR\"\n",
            "  exit 3\n",
            "fi\n",
            "cd \"$TARGET\" || exit 4\n",
            "set --\n",
            "for f in * .[!.]* ..?*; do\n",
            "  [ -e \"$f\" ] || [ -L \"$f\" ] || continue\n",
            "  set -- \"$@\" \"$f\"\n",
            "done\n",
            "[ \"$#\" -eq 0 ] && exit 0\n",
            "if command -v stat >/dev/null 2>&1 && stat -c \"%s\" . >/dev/null 2>&1; then\n",
            "  if [ \"$#\" -le 1000 ]; then\n",
            "    stat -c 'S\t%F\t%s\t%A\t%Y\t%n' -- \"$@\" 2>/dev/null || true\n",
            "  else\n",
            "    for f in \"$@\"; do\n",
            "      stat -c 'S\t%F\t%s\t%A\t%Y\t%n' -- \"$f\" 2>/dev/null || true\n",
            "    done\n",
            "  fi\n",
            "  for f in \"$@\"; do\n",
            "    [ -L \"$f\" ] || continue\n",
            "    lt=$(readlink \"$f\" 2>/dev/null || echo \"\")\n",
            "    printf \"L\\t%s\\t%s\\n\" \"$f\" \"$lt\"\n",
            "  done\n",
            "else\n",
            "  for f in \"$@\"; do\n",
            "    if [ -L \"$f\" ]; then\n",
            "      lt=$(readlink \"$f\" 2>/dev/null || echo \"\")\n",
            "      printf \"P\\tl\\t0\\t----------\\t0\\t%s\\t%s\\n\" \"$f\" \"$lt\"\n",
            "    elif [ -d \"$f\" ]; then\n",
            "      printf \"P\\td\\t0\\tdrwxr-xr-x\\t0\\t%s\\t\\n\" \"$f\"\n",
            "    else\n",
            "      printf \"P\\tf\\t0\\t----------\\t0\\t%s\\t\\n\" \"$f\"\n",
            "    fi\n",
            "  done\n",
            "fi"
        );

        match exec_command_in_container(
            mgr,
            id,
            vec!["sh".into(), "-c".into(), script.into(), "sh".into(), norm.clone()],
            None,
            None,
            None,
            Some(20_000),
        )
        .await
        {
            Ok(res) => {
                if res.exit_code != 0 {
                    if res.stdout.contains("__ERR__:NOT_FOUND") {
                        return Err(format!("Path not found: {norm}"));
                    }
                    if res.stdout.contains("__ERR__:NOT_DIR") {
                        return Err(format!("Not a directory: {norm}"));
                    }
                    let combined = if res.stderr.is_empty() {
                        res.stdout.clone()
                    } else {
                        res.stderr.clone()
                    };
                    if is_exec_shell_unavailable(&combined) {
                        let changes = get_container_changes(mgr, id).await?;
                        let entries = build_changes_fallback_entries(&norm, changes);
                        return Ok(FsListResult {
                            path: norm,
                            entries,
                            mode: "changes-only".to_string(),
                            note: Some("Container has no shell (`sh`); showing filesystem diff entries only.".to_string()),
                        });
                    }
                    return Err(combined);
                }

                let entries = parse_container_list_output(&norm, &res.stdout);
                return Ok(FsListResult {
                    path: norm,
                    entries,
                    mode: "live".to_string(),
                    note: None,
                });
            }
            Err(err) if is_exec_shell_unavailable(&err) => {
                let changes = get_container_changes(mgr, id).await?;
                let entries = build_changes_fallback_entries(&norm, changes);
                return Ok(FsListResult {
                    path: norm,
                    entries,
                    mode: "changes-only".to_string(),
                    note: Some("Container has no shell (`sh`); showing filesystem diff entries only.".to_string()),
                });
            }
            Err(err) => return Err(err),
        }
    }

    // Stopped or paused container fallback: list changes
    let changes = get_container_changes(mgr, id).await?;
    let entries = build_changes_fallback_entries(&norm, changes);
    let note = if is_paused {
        "Container is paused; showing filesystem diff entries only. Unpause the container to browse the full filesystem."
    } else {
        "Container is stopped; showing filesystem diff entries only. Start the container to browse the full filesystem."
    };

    Ok(FsListResult {
        path: norm,
        entries,
        mode: "changes-only".to_string(),
        note: Some(note.to_string()),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_batched_stat_and_symlink_output() {
        let stdout = concat!(
            "S\tdirectory\t4096\tdrwxr-xr-x\t1700000000\tapp\n",
            "S\tregular file\t128\t-rw-r--r--\t1700000100\t.env\n",
            "S\tsymbolic link\t7\tlrwxrwxrwx\t1700000200\tbin\n",
            "S\tfifo\t0\tprw-r--r--\t1700000300\tpipe0\n",
            "L\tbin\tusr/bin\n",
        );
        let entries = parse_container_list_output("/", stdout);
        assert_eq!(entries.len(), 4);
        assert_eq!(entries[0].name, "app");
        assert!(matches!(entries[0].entry_type, FsEntryType::Dir));
        assert_eq!(entries[0].path, "/app");
        assert_eq!(entries[1].name, ".env");
        assert!(matches!(entries[1].entry_type, FsEntryType::File));
        assert_eq!(entries[1].size, 128);
        assert_eq!(entries[2].name, "bin");
        assert!(matches!(entries[2].entry_type, FsEntryType::Symlink));
        assert_eq!(entries[2].link_target.as_deref(), Some("usr/bin"));
        assert_eq!(entries[3].name, "pipe0");
        assert!(matches!(entries[3].entry_type, FsEntryType::Other));
    }

    #[test]
    fn parses_posix_fallback_output_without_stat() {
        let stdout = concat!(
            "P\tf\t0\t----------\t0\tserver\t\n",
            "P\td\t0\tdrwxr-xr-x\t0\tetc\t\n",
            "P\tl\t0\t----------\t0\tcurrent\t/app/v2\n",
        );
        let entries = parse_container_list_output("/opt", stdout);
        assert_eq!(entries.len(), 3);
        assert_eq!(entries[0].name, "etc");
        assert!(matches!(entries[0].entry_type, FsEntryType::Dir));
        assert_eq!(entries[0].path, "/opt/etc");
        assert_eq!(entries[1].name, "current");
        assert_eq!(entries[1].link_target.as_deref(), Some("/app/v2"));
        assert_eq!(entries[2].name, "server");
    }

    #[test]
    fn builds_changes_fallback_with_synthesized_parent_dirs() {
        let changes = vec![
            ContainerChangeEntry {
                path: "/app/config/settings.json".to_string(),
                kind: FsChangeKind::Modified,
            },
            ContainerChangeEntry {
                path: "/tmp/cache.db".to_string(),
                kind: FsChangeKind::Added,
            },
            ContainerChangeEntry {
                path: "/root-file.txt".to_string(),
                kind: FsChangeKind::Added,
            },
        ];
        let root_entries = build_changes_fallback_entries("/", changes.clone());
        assert_eq!(root_entries.len(), 3);
        assert_eq!(root_entries[0].name, "app");
        assert!(matches!(root_entries[0].entry_type, FsEntryType::Dir));
        assert_eq!(root_entries[1].name, "tmp");
        assert!(matches!(root_entries[1].entry_type, FsEntryType::Dir));
        assert_eq!(root_entries[2].name, "root-file.txt");
        assert!(matches!(root_entries[2].entry_type, FsEntryType::File));

        let app_entries = build_changes_fallback_entries("/app", changes);
        assert_eq!(app_entries.len(), 1);
        assert_eq!(app_entries[0].name, "config");
        assert!(matches!(app_entries[0].entry_type, FsEntryType::Dir));
    }

    #[test]
    fn detects_shell_unavailable_and_paused_exec_errors() {
        assert!(is_exec_shell_unavailable(
            "OCI runtime exec failed: exec failed: unable to start container process: exec: \"sh\": executable file not found in $PATH"
        ));
        assert!(is_exec_shell_unavailable("Container abc is paused, unpause the container before exec"));
        assert!(!is_exec_shell_unavailable("Permission denied"));
    }
}
