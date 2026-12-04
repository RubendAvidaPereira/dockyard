use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::time::{Duration, sleep};

use crate::infrastructure::docker_client::DockerClientManager;
#[cfg(target_os = "windows")]
use crate::infrastructure::wsl::{list_wsl_distros, rank_wsl_candidates};
use crate::infrastructure::wsl::{hidden_command, wait_for_wsl_docker_ready};
use crate::config::settings::load_settings;
use dockyard_domain::{
    ConnectionMode, DaemonConfigInfo, DaemonConfigTargetKind, DockerConnectionConfig,
    RestartDaemonResult, ResolvedTarget, SaveDaemonConfigRequest, SaveDaemonConfigResult,
};

pub fn validate_daemon_config_json(raw: &str) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    if raw.trim().is_empty() {
        return Err("daemon.json cannot be empty. Use {} for an empty config.".to_string());
    }
    let val: serde_json::Value =
        serde_json::from_str(raw).map_err(|e| format!("Invalid JSON: {e}"))?;
    val.as_object()
        .cloned()
        .ok_or_else(|| "daemon.json must be a JSON object.".to_string())
}

pub fn extract_active_insecure_registries(raw: &str) -> Vec<String> {
    let Ok(obj) = validate_daemon_config_json(raw) else {
        return Vec::new();
    };
    obj.get("insecure-registries")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

pub async fn read_local_daemon_config_file(
    file_path: &Path,
) -> Result<(bool, String, Option<String>), String> {
    match fs::read_to_string(file_path) {
        Ok(content) => {
            let parse_error = validate_daemon_config_json(&content).err();
            Ok((true, content, parse_error))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((false, "{}".to_string(), None)),
        Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            #[cfg(target_os = "windows")]
            let msg = format!(
                "Permission denied reading {}. Run Dockyard as Administrator (or with appropriate permissions) to access this file.",
                file_path.display()
            );
            #[cfg(not(target_os = "windows"))]
            let msg = format!(
                "Permission denied reading {}. Ensure your user has read access to this file.",
                file_path.display()
            );
            Err(msg)
        }
        Err(e) => Err(e.to_string()),
    }
}

pub async fn write_local_daemon_config_file(
    file_path: &Path,
    content: &str,
) -> Result<(), String> {
    if let Some(parent) = file_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    if file_path.exists() {
        let backup = PathBuf::from(format!("{}.bak", file_path.display()));
        let _ = fs::copy(file_path, backup);
    }
    let tmp = PathBuf::from(format!("{}.tmp", file_path.display()));
    fs::write(&tmp, content).map_err(|e| {
        if e.kind() == std::io::ErrorKind::PermissionDenied {
            #[cfg(target_os = "windows")]
            {
                format!(
                    "Permission denied writing {}. Run Dockyard as Administrator to modify this file.",
                    file_path.display()
                )
            }
            #[cfg(not(target_os = "windows"))]
            {
                format!(
                    "Permission denied writing {}. Administrator privileges are required to modify this file.",
                    file_path.display()
                )
            }
        } else {
            e.to_string()
        }
    })?;
    fs::rename(&tmp, file_path).map_err(|e| e.to_string())
}

fn is_rootless_unix_endpoint(endpoint: &str) -> bool {
    let trimmed = endpoint.trim().strip_prefix("unix://").unwrap_or(endpoint.trim());
    if trimmed.contains("/run/user/") {
        return true;
    }
    if let Ok(xdg_runtime) = std::env::var("XDG_RUNTIME_DIR") {
        let rt = xdg_runtime.trim().trim_end_matches('/');
        if !rt.is_empty() && trimmed == format!("{rt}/docker.sock") {
            return true;
        }
    }
    false
}

fn rootless_daemon_config_path() -> PathBuf {
    if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
        if !xdg.trim().is_empty() {
            return PathBuf::from(xdg.trim()).join("docker").join("daemon.json");
        }
    }
    let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(home)
        .join(".config")
        .join("docker")
        .join("daemon.json")
}

async fn resolve_target(
    mgr: &DockerClientManager,
    explicit_wsl_distro: Option<&str>,
) -> (
    DaemonConfigTargetKind,
    String,
    Option<String>,
    String,
    bool,
    bool,
    Option<String>,
) {
    let status = mgr.get_status().await;
    if let Some(distro) = explicit_wsl_distro.filter(|s| !s.trim().is_empty()) {
        return (
            DaemonConfigTargetKind::Wsl,
            format!("WSL · {distro}"),
            Some(distro.to_string()),
            "/etc/docker/daemon.json".to_string(),
            true,
            true,
            None,
        );
    }

    match status.resolved_target {
        ResolvedTarget::Wsl => {
            let distro = status.wsl_distro.clone().unwrap_or_default();
            (
                DaemonConfigTargetKind::Wsl,
                format!("WSL · {distro}"),
                Some(distro),
                "/etc/docker/daemon.json".to_string(),
                true,
                true,
                None,
            )
        }
        ResolvedTarget::Windows => {
            let user_profile = std::env::var("USERPROFILE").unwrap_or_default();
            let desktop_path = PathBuf::from(&user_profile)
                .join(".docker")
                .join("daemon.json");
            let prog_data = std::env::var("ProgramData")
                .unwrap_or_else(|_| r"C:\ProgramData".to_string());
            let service_path = PathBuf::from(prog_data)
                .join("Docker")
                .join("config")
                .join("daemon.json");

            if desktop_path.exists() {
                (
                    DaemonConfigTargetKind::WindowsDesktop,
                    "Windows · Docker Desktop".to_string(),
                    None,
                    desktop_path.to_string_lossy().into_owned(),
                    true,
                    false,
                    Some("Restart Docker Desktop from the Windows system tray to apply changes.".to_string()),
                )
            } else {
                (
                    DaemonConfigTargetKind::WindowsService,
                    "Windows · Docker Engine".to_string(),
                    None,
                    service_path.to_string_lossy().into_owned(),
                    true,
                    true,
                    Some("Restarting the Windows Docker service may require Administrator privileges.".to_string()),
                )
            }
        }
        ResolvedTarget::Unix => {
            if is_rootless_unix_endpoint(&status.endpoint) {
                (
                    DaemonConfigTargetKind::Unix,
                    "Linux (Rootless) · daemon.json".to_string(),
                    None,
                    rootless_daemon_config_path().to_string_lossy().into_owned(),
                    true,
                    true,
                    None,
                )
            } else {
                (
                    DaemonConfigTargetKind::Unix,
                    "Linux · /etc/docker/daemon.json".to_string(),
                    None,
                    "/etc/docker/daemon.json".to_string(),
                    true,
                    true,
                    Some("Saving or restarting system Docker will prompt for administrator authentication via Polkit (pkexec).".to_string()),
                )
            }
        }
        ResolvedTarget::Ssh => (
            DaemonConfigTargetKind::Remote,
            status.target_label,
            None,
            "".to_string(),
            false,
            false,
            Some("Remote SSH Docker daemon.json cannot be edited directly from Dockyard. Open an SSH Host Terminal to edit /etc/docker/daemon.json on the remote server.".to_string()),
        ),
        ResolvedTarget::Custom => (
            DaemonConfigTargetKind::Remote,
            format!("Remote · {}", status.endpoint),
            None,
            "".to_string(),
            false,
            false,
            Some("Remote Docker daemons cannot be edited from Dockyard.".to_string()),
        ),
        ResolvedTarget::None => {
            #[cfg(target_os = "windows")]
            {
                let settings = load_settings();
                if matches!(
                    settings.connection.mode,
                    ConnectionMode::Wsl | ConnectionMode::Auto
                ) {
                    let distros = list_wsl_distros().await;
                    if let Some(distro) = rank_wsl_candidates(&distros, settings.connection.wsl_distro.as_deref()).into_iter().next() {
                        return (
                            DaemonConfigTargetKind::Wsl,
                            format!("WSL · {distro}"),
                            Some(distro),
                            "/etc/docker/daemon.json".to_string(),
                            true,
                            true,
                            None,
                        );
                    }
                }
            }
            let offline_hint = if cfg!(target_os = "linux") {
                "Connect to a local Linux Docker Engine (sudo systemctl start docker) or configure a custom host."
            } else {
                "Connect to a Windows or WSL2 Docker Engine first."
            };
            (
                DaemonConfigTargetKind::None,
                "Not connected".to_string(),
                None,
                "".to_string(),
                false,
                false,
                Some(offline_hint.to_string()),
            )
        }
    }
}

async fn read_wsl_daemon_config(distro: &str) -> Result<(bool, String, Option<String>), String> {
    let out = hidden_command("wsl.exe")
        .args([
            "-d",
            distro,
            "-u",
            "root",
            "--exec",
            "sh",
            "-c",
            "if [ -f /etc/docker/daemon.json ]; then cat /etc/docker/daemon.json; else echo '__DOCKYARD_NO_FILE__'; fi",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .await
        .map_err(|e| format!("Failed to read WSL daemon.json: {e}"))?;

    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    let stdout = String::from_utf8_lossy(&out.stdout).to_string();
    if stdout.trim() == "__DOCKYARD_NO_FILE__" {
        return Ok((false, "{}".to_string(), None));
    }
    let parse_error = validate_daemon_config_json(&stdout).err();
    Ok((true, stdout, parse_error))
}

async fn write_wsl_daemon_config(distro: &str, content: &str) -> Result<(), String> {
    let script = "mkdir -p /etc/docker && if [ -f /etc/docker/daemon.json ]; then cp /etc/docker/daemon.json /etc/docker/daemon.json.bak; fi && cat > /etc/docker/daemon.json";
    let mut child = hidden_command("wsl.exe")
        .args(["-d", distro, "-u", "root", "--exec", "sh", "-c", script])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to write WSL daemon.json: {e}"))?;

    if let Some(mut stdin) = child.stdin.take() {
        use tokio::io::AsyncWriteExt;
        stdin
            .write_all(content.as_bytes())
            .await
            .map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().await.map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(())
}

#[cfg(target_os = "linux")]
async fn write_linux_daemon_config(file_path: &Path, content: &str) -> Result<(), String> {
    if let Err(direct_err) = write_local_daemon_config_file(file_path, content).await {
        if !direct_err.contains("Permission denied") {
            return Err(direct_err);
        }
        let target_str = file_path.to_string_lossy();
        if target_str != "/etc/docker/daemon.json" {
            return Err(direct_err);
        }
        let script = "mkdir -p /etc/docker && if [ -f /etc/docker/daemon.json ]; then cp /etc/docker/daemon.json /etc/docker/daemon.json.bak; fi && tmp=$(mktemp /etc/docker/daemon.json.tmp.XXXXXX) && cat > \"$tmp\" && chmod 644 \"$tmp\" && mv \"$tmp\" /etc/docker/daemon.json";
        let mut child = tokio::process::Command::new("pkexec")
            .args(["sh", "-c", script])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| {
                format!(
                    "Failed to launch pkexec to write /etc/docker/daemon.json ({e}). Ensure polkit/pkexec is installed."
                )
            })?;

        if let Some(mut stdin) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            stdin
                .write_all(content.as_bytes())
                .await
                .map_err(|e| e.to_string())?;
        }

        let out = child.wait_with_output().await.map_err(|e| e.to_string())?;
        if !out.status.success() {
            let code = out.status.code().unwrap_or(1);
            if code == 126 || code == 127 {
                return Err(
                    "Administrator authentication was cancelled or pkexec is unavailable."
                        .to_string(),
                );
            }
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                format!("Failed to write /etc/docker/daemon.json (exit code {code}).")
            } else {
                stderr
            });
        }
    }
    Ok(())
}

pub async fn get_daemon_config(
    mgr: &DockerClientManager,
    wsl_distro: Option<&str>,
) -> DaemonConfigInfo {
    let (target_kind, target_label, distro_opt, file_path, editable, can_restart, restart_hint) =
        resolve_target(mgr, wsl_distro).await;

    if !editable || file_path.is_empty() {
        return DaemonConfigInfo {
            target_kind,
            target_label,
            wsl_distro: distro_opt,
            file_path,
            exists: false,
            editable: false,
            can_restart,
            restart_hint,
            content: "{}".to_string(),
            parse_error: None,
            active_insecure_registries: Vec::new(),
            error: None,
        };
    }

    let read_res = match target_kind {
        DaemonConfigTargetKind::Wsl => {
            read_wsl_daemon_config(distro_opt.as_deref().unwrap_or("")).await
        }
        _ => read_local_daemon_config_file(Path::new(&file_path)).await,
    };

    match read_res {
        Ok((exists, content, parse_error)) => {
            let active_insecure_registries = extract_active_insecure_registries(&content);
            DaemonConfigInfo {
                target_kind,
                target_label,
                wsl_distro: distro_opt,
                file_path,
                exists,
                editable,
                can_restart,
                restart_hint,
                content,
                parse_error,
                active_insecure_registries,
                error: None,
            }
        }
        Err(err) => DaemonConfigInfo {
            target_kind,
            target_label,
            wsl_distro: distro_opt,
            file_path,
            exists: false,
            editable,
            can_restart,
            restart_hint,
            content: "{}".to_string(),
            parse_error: None,
            active_insecure_registries: Vec::new(),
            error: Some(err),
        },
    }
}

pub async fn restart_daemon(
    mgr: &DockerClientManager,
    wsl_distro: Option<&str>,
) -> RestartDaemonResult {
    let (target_kind, _, distro_opt, _, _, can_restart, restart_hint) =
        resolve_target(mgr, wsl_distro).await;

    if !can_restart {
        return RestartDaemonResult {
            restarted: false,
            reconnected: false,
            restart_method: None,
            warning: restart_hint,
            error: None,
            engine_status: Some(mgr.get_status().await),
        };
    }

    match target_kind {
        DaemonConfigTargetKind::Wsl => {
            let distro = distro_opt.unwrap_or_default();
            let script = "if command -v systemctl >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1; then systemctl restart docker; elif command -v service >/dev/null 2>&1; then service docker restart; else pkill dockerd || true; fi";
            let out = hidden_command("wsl.exe")
                .args(["-d", &distro, "-u", "root", "--exec", "sh", "-c", script])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .await;

            match out {
                Ok(o) if o.status.success() => {
                    wait_for_wsl_docker_ready(&distro, 15_000).await;
                    let status = mgr
                        .connect(DockerConnectionConfig {
                            mode: ConnectionMode::Wsl,
                            wsl_distro: Some(distro),
                            ..Default::default()
                        })
                        .await;
                    RestartDaemonResult {
                        restarted: true,
                        reconnected: status.connected,
                        restart_method: Some("wsl-service".to_string()),
                        warning: None,
                        error: status.error.clone(),
                        engine_status: Some(status),
                    }
                }
                Ok(o) => RestartDaemonResult {
                    restarted: false,
                    reconnected: false,
                    restart_method: Some("wsl-service".to_string()),
                    warning: None,
                    error: Some(String::from_utf8_lossy(&o.stderr).trim().to_string()),
                    engine_status: None,
                },
                Err(e) => RestartDaemonResult {
                    restarted: false,
                    reconnected: false,
                    restart_method: Some("wsl-service".to_string()),
                    warning: None,
                    error: Some(e.to_string()),
                    engine_status: None,
                },
            }
        }
        DaemonConfigTargetKind::WindowsService => {
            let out = hidden_command("powershell.exe")
                .args(["-NoProfile", "-Command", "Restart-Service -Name docker -Force"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .await;
            match out {
                Ok(o) if o.status.success() => {
                    sleep(Duration::from_secs(2)).await;
                    let status = mgr.connect(load_settings().connection).await;
                    RestartDaemonResult {
                        restarted: true,
                        reconnected: status.connected,
                        restart_method: Some("windows-service".to_string()),
                        warning: None,
                        error: status.error.clone(),
                        engine_status: Some(status),
                    }
                }
                Ok(o) => RestartDaemonResult {
                    restarted: false,
                    reconnected: false,
                    restart_method: Some("windows-service".to_string()),
                    warning: None,
                    error: Some(String::from_utf8_lossy(&o.stderr).trim().to_string()),
                    engine_status: None,
                },
                Err(e) => RestartDaemonResult {
                    restarted: false,
                    reconnected: false,
                    restart_method: Some("windows-service".to_string()),
                    warning: None,
                    error: Some(e.to_string()),
                    engine_status: None,
                },
            }
        }
        DaemonConfigTargetKind::Unix => {
            #[cfg(target_os = "linux")]
            {
                let status = mgr.get_status().await;
                let is_rootless = is_rootless_unix_endpoint(&status.endpoint);
                let (method, out) = if is_rootless {
                    (
                        "systemd-user",
                        tokio::process::Command::new("systemctl")
                            .args(["--user", "restart", "docker"])
                            .stdin(Stdio::null())
                            .stdout(Stdio::piped())
                            .stderr(Stdio::piped())
                            .output()
                            .await,
                    )
                } else {
                    let script = "if command -v systemctl >/dev/null 2>&1; then systemctl restart docker; elif command -v service >/dev/null 2>&1; then service docker restart; else exit 1; fi";
                    (
                        "pkexec-systemd",
                        tokio::process::Command::new("pkexec")
                            .args(["sh", "-c", script])
                            .stdin(Stdio::null())
                            .stdout(Stdio::piped())
                            .stderr(Stdio::piped())
                            .output()
                            .await,
                    )
                };

                match out {
                    Ok(o) if o.status.success() => {
                        let mut final_status = mgr.connect(load_settings().connection).await;
                        for _ in 0..8 {
                            if final_status.connected {
                                break;
                            }
                            sleep(Duration::from_millis(1000)).await;
                            final_status = mgr.connect(load_settings().connection).await;
                        }
                        RestartDaemonResult {
                            restarted: true,
                            reconnected: final_status.connected,
                            restart_method: Some(method.to_string()),
                            warning: None,
                            error: final_status.error.clone(),
                            engine_status: Some(final_status),
                        }
                    }
                    Ok(o) => {
                        let code = o.status.code().unwrap_or(1);
                        let err = if !is_rootless && (code == 126 || code == 127) {
                            "Administrator authentication was cancelled or pkexec is unavailable."
                                .to_string()
                        } else {
                            let s = String::from_utf8_lossy(&o.stderr).trim().to_string();
                            if s.is_empty() {
                                format!("Docker daemon restart failed (exit code {code}).")
                            } else {
                                s
                            }
                        };
                        RestartDaemonResult {
                            restarted: false,
                            reconnected: false,
                            restart_method: Some(method.to_string()),
                            warning: None,
                            error: Some(err),
                            engine_status: None,
                        }
                    }
                    Err(e) => RestartDaemonResult {
                        restarted: false,
                        reconnected: false,
                        restart_method: Some(method.to_string()),
                        warning: None,
                        error: Some(e.to_string()),
                        engine_status: None,
                    },
                }
            }
            #[cfg(not(target_os = "linux"))]
            {
                RestartDaemonResult {
                    restarted: false,
                    reconnected: false,
                    restart_method: None,
                    warning: restart_hint,
                    error: None,
                    engine_status: None,
                }
            }
        }
        _ => RestartDaemonResult {
            restarted: false,
            reconnected: false,
            restart_method: None,
            warning: restart_hint,
            error: None,
            engine_status: None,
        },
    }
}

pub async fn save_daemon_config(
    mgr: &DockerClientManager,
    req: SaveDaemonConfigRequest,
) -> SaveDaemonConfigResult {
    let obj = match validate_daemon_config_json(&req.content) {
        Ok(o) => o,
        Err(err) => {
            return SaveDaemonConfigResult {
                saved: false,
                file_path: String::new(),
                restarted: false,
                reconnected: false,
                restart_method: None,
                warning: None,
                error: Some(err),
                engine_status: None,
            };
        }
    };
    let formatted = format!(
        "{}\n",
        serde_json::to_string_pretty(&serde_json::Value::Object(obj)).unwrap_or_else(|_| req.content.clone())
    );

    let (target_kind, _, distro_opt, file_path, editable, _, _) =
        resolve_target(mgr, req.wsl_distro.as_deref()).await;

    if !editable || file_path.is_empty() {
        return SaveDaemonConfigResult {
            saved: false,
            file_path,
            restarted: false,
            reconnected: false,
            restart_method: None,
            warning: None,
            error: Some("Target daemon configuration is not editable.".to_string()),
            engine_status: None,
        };
    }

    let write_res = match target_kind {
        DaemonConfigTargetKind::Wsl => {
            write_wsl_daemon_config(distro_opt.as_deref().unwrap_or(""), &formatted).await
        }
        DaemonConfigTargetKind::Unix => {
            #[cfg(target_os = "linux")]
            {
                write_linux_daemon_config(Path::new(&file_path), &formatted).await
            }
            #[cfg(not(target_os = "linux"))]
            {
                write_local_daemon_config_file(Path::new(&file_path), &formatted).await
            }
        }
        _ => write_local_daemon_config_file(Path::new(&file_path), &formatted).await,
    };

    if let Err(err) = write_res {
        return SaveDaemonConfigResult {
            saved: false,
            file_path,
            restarted: false,
            reconnected: false,
            restart_method: None,
            warning: None,
            error: Some(err),
            engine_status: None,
        };
    }

    if req.restart.unwrap_or(false) {
        let r = restart_daemon(mgr, req.wsl_distro.as_deref()).await;
        return SaveDaemonConfigResult {
            saved: true,
            file_path,
            restarted: r.restarted,
            reconnected: r.reconnected,
            restart_method: r.restart_method,
            warning: r.warning,
            error: r.error,
            engine_status: r.engine_status,
        };
    }

    SaveDaemonConfigResult {
        saved: true,
        file_path,
        restarted: false,
        reconnected: false,
        restart_method: None,
        warning: None,
        error: None,
        engine_status: None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_daemon_json_and_extracts_registries() {
        assert!(validate_daemon_config_json("").is_err());
        assert!(validate_daemon_config_json("[]").is_err());
        let raw = r#"{"insecure-registries": ["myreg:5000", "10.0.0.0/8"]}"#;
        assert_eq!(
            extract_active_insecure_registries(raw),
            vec!["myreg:5000", "10.0.0.0/8"]
        );
    }
}
