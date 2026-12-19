use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use tokio::io::{AsyncBufReadExt, BufReader};

use crate::infrastructure::wsl::hidden_command;
use crate::services::tasks::CancelToken;
use dockyard_domain::{DockerEngineStatus, ResolvedTarget};

const WSL_COMPOSE_SH: &str = r#"if docker compose version >/dev/null 2>&1; then
  exec docker compose "$@"
elif command -v docker-compose >/dev/null 2>&1; then
  exec docker-compose "$@"
else
  echo "Docker Compose is not installed in WSL2 distro. Install docker-compose-plugin or docker-compose." >&2
  exit 127
fi"#;

pub fn sanitize_project_name(raw: &str) -> String {
    let lowered = raw.trim().to_lowercase();
    let mut replaced = String::with_capacity(lowered.len());
    let mut prev_dash = false;
    for ch in lowered.chars() {
        if ch.is_ascii_alphanumeric() || ch == '_' {
            replaced.push(ch);
            prev_dash = false;
        } else if ch == '-' || !prev_dash {
            if !prev_dash {
                replaced.push('-');
                prev_dash = true;
            }
        }
    }
    let stripped = replaced
        .trim_start_matches(|c: char| !c.is_ascii_alphanumeric())
        .trim_end_matches(['-', '_']);
    stripped.chars().take(63).collect()
}

pub fn to_wsl_path(input_path: &str) -> String {
    let trimmed = input_path.trim();
    if trimmed.is_empty() || trimmed.starts_with('/') {
        return trimmed.to_string();
    }

    let lower = trimmed.to_lowercase();
    if lower.starts_with(r"\\wsl$\") || lower.starts_with(r"\\wsl.localhost\") {
        let rest = trimmed.trim_start_matches('\\');
        let mut parts = rest.splitn(3, '\\');
        let _prefix = parts.next();
        let _distro = parts.next();
        let tail = parts.next().unwrap_or("");
        let posix = tail.replace('\\', "/");
        return if posix.starts_with('/') {
            posix
        } else {
            format!("/{posix}")
        };
    }

    let bytes = trimmed.as_bytes();
    if bytes.len() >= 3 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && (bytes[2] == b'\\' || bytes[2] == b'/') {
        let drive = (bytes[0] as char).to_ascii_lowercase();
        let rest = trimmed[3..].replace('\\', "/");
        return format!("/mnt/{drive}/{rest}");
    }

    trimmed.replace('\\', "/")
}

pub fn get_dir_name_for_path(input_path: &str) -> String {
    let trimmed = input_path.trim();
    if trimmed.starts_with('/') {
        return match trimmed.rsplit_once('/') {
            Some(("", _)) => "/".to_string(),
            Some((parent, _)) => parent.to_string(),
            None => "/".to_string(),
        };
    }
    Path::new(trimmed)
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| ".".to_string())
}

#[derive(Debug, Clone)]
pub struct ComposeInvocation {
    pub command: String,
    pub args: Vec<String>,
    pub cwd: Option<String>,
    pub env: HashMap<String, String>,
}

pub fn build_compose_invocation(
    target: &DockerEngineStatus,
    project_name: &str,
    compose_file_path: &str,
    working_dir: &str,
    env_file_path: Option<&str>,
    subcommand_args: &[String],
    use_v1_binary: bool,
    docker_host_override: Option<&str>,
) -> ComposeInvocation {
    let is_wsl = target.resolved_target == ResolvedTarget::Wsl && target.wsl_distro.is_some();
    let resolved_compose = if is_wsl {
        to_wsl_path(compose_file_path)
    } else {
        compose_file_path.to_string()
    };
    let resolved_workdir = if is_wsl {
        to_wsl_path(working_dir)
    } else {
        working_dir.to_string()
    };
    let resolved_env = env_file_path.map(|p| {
        if is_wsl {
            to_wsl_path(p)
        } else {
            p.to_string()
        }
    });

    let mut compose_args = vec![
        "-p".to_string(),
        project_name.to_string(),
        "-f".to_string(),
        resolved_compose,
        "--project-directory".to_string(),
        resolved_workdir.clone(),
    ];
    if let Some(env_p) = resolved_env {
        compose_args.push("--env-file".to_string());
        compose_args.push(env_p);
    }
    compose_args.extend(subcommand_args.iter().cloned());

    if is_wsl {
        let distro = target.wsl_distro.clone().unwrap_or_default();
        let mut args = vec![
            "-d".to_string(),
            distro,
            "--exec".to_string(),
            "sh".to_string(),
            "-c".to_string(),
            WSL_COMPOSE_SH.to_string(),
            "docker-compose".to_string(),
        ];
        args.extend(compose_args);
        return ComposeInvocation {
            command: "wsl.exe".to_string(),
            args,
            cwd: None,
            env: HashMap::new(),
        };
    }

    let mut env = HashMap::new();
    if target.resolved_target == ResolvedTarget::Ssh {
        if let Some(host) = docker_host_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            let cli_host = if let Some(rest) = host.strip_prefix("http://") {
                format!("tcp://{rest}")
            } else {
                host.to_string()
            };
            env.insert("DOCKER_HOST".to_string(), cli_host);
        } else if !target.endpoint.is_empty() {
            env.insert("DOCKER_HOST".to_string(), target.endpoint.clone());
        }
    } else if target.resolved_target == ResolvedTarget::Custom && !target.endpoint.is_empty() {
        env.insert("DOCKER_HOST".to_string(), target.endpoint.clone());
    }

    if use_v1_binary {
        ComposeInvocation {
            command: "docker-compose".to_string(),
            args: compose_args,
            cwd: Some(resolved_workdir),
            env,
        }
    } else {
        let mut args = vec!["compose".to_string()];
        args.extend(compose_args);
        ComposeInvocation {
            command: "docker".to_string(),
            args,
            cwd: Some(resolved_workdir),
            env,
        }
    }
}

async fn spawn_and_stream_compose<F>(
    inv: &ComposeInvocation,
    cancel: Option<&CancelToken>,
    on_output: &mut F,
) -> Result<(i32, String), String>
where
    F: FnMut(&str, String) + Send,
{
    if cancel.is_some_and(|c| c.is_cancelled()) {
        return Err("Operation cancelled".to_string());
    }

    let mut cmd = hidden_command(&inv.command);
    cmd.args(&inv.args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(ref cwd) = inv.cwd {
        cmd.current_dir(cwd);
    }
    for (k, v) in &inv.env {
        cmd.env(k, v);
    }

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to spawn {}: {e}", inv.command))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<(&'static str, String)>();

    if let Some(out) = stdout {
        let tx_out = tx.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(out).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = tx_out.send(("stdout", format!("{line}\n")));
            }
        });
    }
    if let Some(err) = stderr {
        let tx_err = tx.clone();
        tokio::spawn(async move {
            let mut reader = BufReader::new(err).lines();
            while let Ok(Some(line)) = reader.next_line().await {
                let _ = tx_err.send(("stderr", format!("{line}\n")));
            }
        });
    }
    drop(tx);

    let mut stderr_buf = String::new();
    let mut cancel_rx = cancel.cloned();
    loop {
        tokio::select! {
            maybe_line = rx.recv() => {
                match maybe_line {
                    Some((stream, line)) => {
                        if stream == "stderr" {
                            stderr_buf.push_str(&line);
                        }
                        on_output(stream, line);
                    }
                    None => break,
                }
            }
            _ = async {
                match cancel_rx.as_mut() {
                    Some(token) => token.cancelled().await,
                    None => std::future::pending::<()>().await,
                }
            } => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                return Err("Operation cancelled".to_string());
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for {}: {e}", inv.command))?;
    Ok((status.code().unwrap_or(1), stderr_buf))
}

pub async fn run_compose_command<F>(
    target: &DockerEngineStatus,
    project_name: &str,
    compose_file_path: &str,
    working_dir: &str,
    env_file_path: Option<&str>,
    subcommand_args: &[String],
    docker_host_override: Option<&str>,
    on_output: F,
) -> Result<i32, String>
where
    F: FnMut(&str, String) + Send,
{
    run_compose_command_cancellable(
        target,
        project_name,
        compose_file_path,
        working_dir,
        env_file_path,
        subcommand_args,
        docker_host_override,
        None,
        on_output,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn run_compose_command_cancellable<F>(
    target: &DockerEngineStatus,
    project_name: &str,
    compose_file_path: &str,
    working_dir: &str,
    env_file_path: Option<&str>,
    subcommand_args: &[String],
    docker_host_override: Option<&str>,
    cancel: Option<CancelToken>,
    mut on_output: F,
) -> Result<i32, String>
where
    F: FnMut(&str, String) + Send,
{
    let inv = build_compose_invocation(
        target,
        project_name,
        compose_file_path,
        working_dir,
        env_file_path,
        subcommand_args,
        false,
        docker_host_override,
    );

    let is_wsl = target.resolved_target == ResolvedTarget::Wsl && target.wsl_distro.is_some();
    match spawn_and_stream_compose(&inv, cancel.as_ref(), &mut on_output).await {
        Ok((code, stderr_buf)) => {
            if !is_wsl
                && code != 0
                && stderr_buf.to_lowercase().contains("is not a docker command")
            {
                let v1_inv = build_compose_invocation(
                    target,
                    project_name,
                    compose_file_path,
                    working_dir,
                    env_file_path,
                    subcommand_args,
                    true,
                    docker_host_override,
                );
                let (v1_code, _) =
                    spawn_and_stream_compose(&v1_inv, cancel.as_ref(), &mut on_output).await?;
                return Ok(v1_code);
            }
            Ok(code)
        }
        Err(first_err) => {
            if !is_wsl && !cancel.as_ref().is_some_and(|c| c.is_cancelled()) {
                let v1_inv = build_compose_invocation(
                    target,
                    project_name,
                    compose_file_path,
                    working_dir,
                    env_file_path,
                    subcommand_args,
                    true,
                    docker_host_override,
                );
                if let Ok((v1_code, _)) =
                    spawn_and_stream_compose(&v1_inv, cancel.as_ref(), &mut on_output).await
                {
                    return Ok(v1_code);
                }
            }
            Err(first_err)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use dockyard_domain::ConnectionMode;

    #[test]
    fn sanitizes_project_names_and_converts_wsl_paths() {
        assert_eq!(sanitize_project_name("  My App! 2026 "), "my-app-2026");
        assert_eq!(to_wsl_path(r"C:\Users\dev\stack\compose.yml"), "/mnt/c/Users/dev/stack/compose.yml");
        assert_eq!(
            to_wsl_path(r"\\wsl$\Ubuntu\home\user\app\compose.yml"),
            "/home/user/app/compose.yml"
        );
    }

    #[test]
    fn builds_wsl_compose_invocation_with_exec_flag() {
        let status = DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: "WSL · Ubuntu".into(),
            mode: ConnectionMode::Wsl,
            resolved_target: ResolvedTarget::Wsl,
            wsl_distro: Some("Ubuntu".into()),
            ssh_target_id: None,
            endpoint: "wsl://Ubuntu/var/run/docker.sock".into(),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        let inv = build_compose_invocation(
            &status,
            "my-stack",
            r"C:\Users\dev\my stack\compose.yml",
            r"C:\Users\dev\my stack",
            None,
            &["up".into(), "-d".into()],
            false,
            None,
        );
        assert_eq!(inv.command, "wsl.exe");
        assert_eq!(inv.args[0..5], ["-d", "Ubuntu", "--exec", "sh", "-c"]);
        assert_eq!(
            &inv.args[6..],
            [
                "docker-compose",
                "-p",
                "my-stack",
                "-f",
                "/mnt/c/Users/dev/my stack/compose.yml",
                "--project-directory",
                "/mnt/c/Users/dev/my stack",
                "up",
                "-d"
            ]
        );
    }

    #[test]
    fn builds_ssh_compose_invocation_with_tunnel_docker_host() {
        let status = DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: "SSH · Prod VPS".into(),
            mode: ConnectionMode::Ssh,
            resolved_target: ResolvedTarget::Ssh,
            wsl_distro: None,
            ssh_target_id: Some("vps-1".into()),
            endpoint: "ssh://deploy@vps.example.com".into(),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        let inv = build_compose_invocation(
            &status,
            "my-stack",
            "/tmp/compose.yml",
            "/tmp",
            None,
            &["ps".into()],
            false,
            Some("http://127.0.0.1:51234"),
        );
        assert_eq!(inv.command, "docker");
        assert_eq!(
            inv.env.get("DOCKER_HOST").map(String::as_str),
            Some("tcp://127.0.0.1:51234")
        );
    }
}
