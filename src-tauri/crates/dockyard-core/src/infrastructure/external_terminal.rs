use std::process::Command;

use crate::config::settings::load_settings;
use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::ssh::{
    DEFAULT_REMOTE_DOCKER_SOCKET, SshTargetSpec, find_ssh_binary, parse_ssh_url, posix_shell_quote,
};
use crate::services::exec_user::{inspect_container_user, resolve_non_root_user_from_config};
use crate::services::host_terminal::{build_host_shell_program_and_args, resolve_host_shell_profile};
use dockyard_domain::{
    CliCommandInfo, DockerEngineStatus, ExternalTerminalRequest, ResolvedTarget, SshAuthMethod,
};

fn quote_arg_for_display(arg: &str) -> String {
    if !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_./:=+-".contains(c))
    {
        return arg.to_string();
    }
    format!("\"{}\"", arg.replace('"', "\\\""))
}

pub fn build_cli_command(
    req: &ExternalTerminalRequest,
    status: &DockerEngineStatus,
    helper_image: &str,
    container_config_user: Option<&str>,
    ssh_spec: Option<&SshTargetSpec>,
) -> Result<(String, Vec<String>, String), String> {
    let mut docker_args: Vec<String> = Vec::new();
    if status.resolved_target == ResolvedTarget::Custom && !status.endpoint.is_empty() {
        docker_args.push("-H".to_string());
        docker_args.push(status.endpoint.clone());
    }

    let title;
    if req.target == "container" {
        title = format!("Dockyard: {}", req.id_or_name);
        let exec_user =
            resolve_non_root_user_from_config(req.user.as_deref(), container_config_user)?;
        docker_args.push("exec".to_string());
        docker_args.push("-it".to_string());
        docker_args.push("-u".to_string());
        docker_args.push(exec_user);
        if let Some(wd) = req.workdir.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            docker_args.push("-w".to_string());
            docker_args.push(wd.to_string());
        }
        docker_args.push(req.id_or_name.clone());
        if let Some(sh) = req
            .shell
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty() && *s != "auto")
        {
            docker_args.push(sh.to_string());
        } else {
            docker_args.extend([
                "sh".to_string(),
                "-c".to_string(),
                "if command -v bash >/dev/null 2>&1; then exec bash; else exec sh; fi".to_string(),
            ]);
        }
    } else {
        title = format!("Dockyard Vol: {}", req.id_or_name);
        let clean_sub = req
            .workdir
            .as_deref()
            .unwrap_or("/")
            .trim_start_matches('/');
        let workdir = if clean_sub.is_empty() {
            "/volume".to_string()
        } else {
            format!("/volume/{clean_sub}")
        };
        let resolved_helper = if helper_image == "auto" {
            "busybox:musl"
        } else {
            helper_image
        };
        docker_args.extend([
            "run".to_string(),
            "--rm".to_string(),
            "-it".to_string(),
            "-v".to_string(),
            format!("{}:/volume", req.id_or_name),
            "-w".to_string(),
            workdir,
            resolved_helper.to_string(),
            "sh".to_string(),
        ]);
    }

    let mut argv = Vec::new();
    if status.resolved_target == ResolvedTarget::Ssh {
        let parsed_from_status = if ssh_spec.is_none() && !status.endpoint.is_empty() {
            parse_ssh_url(&status.endpoint, None, None).ok()
        } else {
            None
        };
        let spec = ssh_spec.or(parsed_from_status.as_ref()).ok_or_else(|| {
            "Active SSH target details are unavailable for opening an external terminal."
                .to_string()
        })?;

        let mut remote_parts = vec!["docker".to_string()];
        if spec.remote_socket != DEFAULT_REMOTE_DOCKER_SOCKET {
            remote_parts.push("-H".to_string());
            remote_parts.push(posix_shell_quote(&format!("unix://{}", spec.remote_socket)));
        }
        for arg in &docker_args {
            remote_parts.push(posix_shell_quote(arg));
        }

        argv.push(find_ssh_binary());
        argv.push("-t".to_string());
        if spec.auth_method == SshAuthMethod::Password {
            argv.extend([
                "-o".to_string(),
                "PubkeyAuthentication=no".to_string(),
                "-o".to_string(),
                "PreferredAuthentications=password,keyboard-interactive".to_string(),
            ]);
        }
        if let Some(port) = spec.port {
            argv.push("-p".to_string());
            argv.push(port.to_string());
        }
        if spec.auth_method == SshAuthMethod::Key {
            if let Some(ref key) = spec.identity_file {
                argv.push("-i".to_string());
                argv.push(key.clone());
            }
        }
        argv.push("--".to_string());
        argv.push(spec.destination());
        argv.push(remote_parts.join(" "));
    } else if status.resolved_target == ResolvedTarget::Wsl {
        if let Some(ref distro) = status.wsl_distro {
            argv.push("wsl.exe".to_string());
            argv.push("-d".to_string());
            argv.push(distro.clone());
            argv.push("--exec".to_string());
            argv.push("docker".to_string());
            argv.extend(docker_args);
        } else {
            argv.push("docker".to_string());
            argv.extend(docker_args);
        }
    } else {
        argv.push("docker".to_string());
        argv.extend(docker_args);
    }

    let display = argv
        .iter()
        .map(|a| quote_arg_for_display(a))
        .collect::<Vec<_>>()
        .join(" ");
    Ok((display, argv, title))
}

async fn resolve_container_config_user(
    mgr: &DockerClientManager,
    req: &ExternalTerminalRequest,
) -> Option<String> {
    if req.target == "container"
        && req
            .user
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
    {
        inspect_container_user(mgr, &req.id_or_name).await
    } else {
        None
    }
}

pub async fn get_cli_command_info(
    mgr: &DockerClientManager,
    req: &ExternalTerminalRequest,
) -> Result<CliCommandInfo, String> {
    let status = mgr.get_status().await;
    let ssh_spec = mgr.active_ssh_spec().await;
    let helper = load_settings()
        .volume_helper_image
        .unwrap_or_else(|| "auto".to_string());
    let container_config_user = resolve_container_config_user(mgr, req).await;
    let (command, _, target_label) = build_cli_command(
        req,
        &status,
        &helper,
        container_config_user.as_deref(),
        ssh_spec.as_ref(),
    )?;
    Ok(CliCommandInfo {
        command,
        target_label,
    })
}

pub fn to_windows_host_path(host_path: &str, status: &DockerEngineStatus) -> Option<String> {
    if status.resolved_target == ResolvedTarget::Ssh {
        return None;
    }
    let trimmed = host_path.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.len() >= 2 && trimmed.as_bytes()[1] == b':' {
        return Some(trimmed.replace('/', "\\"));
    }
    if let Some(rest) = trimmed.strip_prefix("/mnt/") {
        let mut chars = rest.chars();
        if let Some(drive) = chars.next() {
            if drive.is_ascii_alphabetic() && (chars.as_str().is_empty() || chars.as_str().starts_with('/')) {
                let tail = chars.as_str().trim_start_matches('/').replace('/', "\\");
                return Some(format!("{}:\\{}", drive.to_ascii_uppercase(), tail));
            }
        }
    }
    if status.resolved_target == ResolvedTarget::Wsl {
        if let Some(ref distro) = status.wsl_distro {
            if trimmed.starts_with('/') {
                return Some(format!(
                    r"\\wsl.localhost\{}{}",
                    distro,
                    trimmed.replace('/', "\\")
                ));
            }
        }
    }
    None
}

pub fn resolve_host_open_path(host_path: &str, status: &DockerEngineStatus) -> Option<String> {
    if status.resolved_target == ResolvedTarget::Ssh {
        return None;
    }
    #[cfg(target_os = "windows")]
    {
        to_windows_host_path(host_path, status)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = status;
        let trimmed = host_path.trim();
        if trimmed.starts_with('/') {
            Some(trimmed.to_string())
        } else {
            None
        }
    }
}

pub fn build_linux_terminal_launch(terminal_bin: &str, title: &str, argv: &[String]) -> Vec<String> {
    let mut args = Vec::new();
    match terminal_bin {
        "gnome-terminal" | "kgx" => {
            args.push("--title".to_string());
            args.push(title.to_string());
            args.push("--".to_string());
            args.extend(argv.iter().cloned());
        }
        "konsole" => {
            args.push("-p".to_string());
            args.push(format!("tabtitle={title}"));
            args.push("-e".to_string());
            args.extend(argv.iter().cloned());
        }
        "xfce4-terminal" => {
            args.push("--title".to_string());
            args.push(title.to_string());
            args.push("-x".to_string());
            args.extend(argv.iter().cloned());
        }
        "alacritty" => {
            args.push("--title".to_string());
            args.push(title.to_string());
            args.push("-e".to_string());
            args.extend(argv.iter().cloned());
        }
        "kitty" => {
            args.push("--title".to_string());
            args.push(title.to_string());
            args.extend(argv.iter().cloned());
        }
        "wezterm" => {
            args.push("start".to_string());
            args.push("--".to_string());
            args.extend(argv.iter().cloned());
        }
        _ => {
            args.push("-e".to_string());
            args.extend(argv.iter().cloned());
        }
    }
    args
}

pub async fn open_external_terminal(
    mgr: &DockerClientManager,
    req: &ExternalTerminalRequest,
) -> Result<CliCommandInfo, String> {
    let status = mgr.get_status().await;
    let ssh_spec = mgr.active_ssh_spec().await;
    let helper = load_settings()
        .volume_helper_image
        .unwrap_or_else(|| "auto".to_string());
    let container_config_user = resolve_container_config_user(mgr, req).await;
    let (display, argv, title) = build_cli_command(
        req,
        &status,
        &helper,
        container_config_user.as_deref(),
        ssh_spec.as_ref(),
    )?;

    #[cfg(target_os = "windows")]
    {
        let mut wt_args = vec!["new-tab".to_string(), "--title".to_string(), title.clone()];
        wt_args.extend(argv.clone());
        if Command::new("wt.exe").args(&wt_args).spawn().is_err() {
            let mut cmd_args = vec!["/c".to_string(), "start".to_string(), title.clone()];
            cmd_args.extend(argv);
            Command::new("cmd.exe")
                .args(&cmd_args)
                .spawn()
                .map_err(|e| format!("Failed to launch external terminal: {e}"))?;
        }
    }

    #[cfg(target_os = "linux")]
    {
        const TERMINALS: [&str; 9] = [
            "x-terminal-emulator",
            "gnome-terminal",
            "kgx",
            "konsole",
            "xfce4-terminal",
            "alacritty",
            "kitty",
            "wezterm",
            "xterm",
        ];
        let mut launched = false;
        for bin in TERMINALS {
            let term_args = build_linux_terminal_launch(bin, &title, &argv);
            if Command::new(bin).args(&term_args).spawn().is_ok() {
                launched = true;
                break;
            }
        }
        if !launched {
            return Err(
                "No supported Linux terminal emulator found. Install gnome-terminal, konsole, xfce4-terminal, or xterm."
                    .to_string(),
            );
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = argv;
    }

    Ok(CliCommandInfo {
        command: display,
        target_label: title,
    })
}

pub async fn open_external_host_terminal(
    profile_id: &str,
    cwd: Option<&str>,
) -> Result<(), String> {
    let profile = resolve_host_shell_profile(profile_id).await?;
    let (program, args, native_cwd) = build_host_shell_program_and_args(&profile, cwd);
    let title = format!("Dockyard: {}", profile.label);

    #[cfg(target_os = "windows")]
    {
        let mut wt_args = vec!["new-tab".to_string(), "--title".to_string(), title.clone()];
        if let Some(ref dir) = native_cwd {
            wt_args.push("-d".to_string());
            wt_args.push(dir.clone());
        }
        wt_args.push(program.clone());
        wt_args.extend(args.clone());

        if Command::new("wt.exe").args(&wt_args).spawn().is_err() {
            let mut cmd_args = vec!["/c".to_string(), "start".to_string(), title];
            if let Some(ref dir) = native_cwd {
                cmd_args.push("/d".to_string());
                cmd_args.push(dir.clone());
            }
            cmd_args.push(program);
            cmd_args.extend(args);
            Command::new("cmd.exe")
                .args(&cmd_args)
                .spawn()
                .map_err(|e| format!("Failed to launch external terminal: {e}"))?;
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut argv = vec![program];
        argv.extend(args);
        const TERMINALS: [&str; 9] = [
            "x-terminal-emulator",
            "gnome-terminal",
            "kgx",
            "konsole",
            "xfce4-terminal",
            "alacritty",
            "kitty",
            "wezterm",
            "xterm",
        ];
        let mut launched = false;
        for bin in TERMINALS {
            let term_args = build_linux_terminal_launch(bin, &title, &argv);
            let mut cmd = Command::new(bin);
            cmd.args(&term_args);
            if let Some(ref dir) = native_cwd {
                cmd.current_dir(dir);
            }
            if cmd.spawn().is_ok() {
                launched = true;
                break;
            }
        }
        if !launched {
            return Err(
                "No supported Linux terminal emulator found. Install gnome-terminal, konsole, xfce4-terminal, or xterm."
                    .to_string(),
            );
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = (program, args, native_cwd, title);
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use dockyard_domain::ConnectionMode;

    #[test]
    fn builds_wsl_docker_cli_and_maps_host_paths() {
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
        let req = ExternalTerminalRequest {
            target: "container".into(),
            id_or_name: "web".into(),
            workdir: Some("/app".into()),
            shell: Some("bash".into()),
            user: None,
        };
        let (display, argv, _) = build_cli_command(&req, &status, "auto", None, None).unwrap();
        assert_eq!(argv[0], "wsl.exe");
        assert!(display.contains("docker exec -it -u 65534:65534 -w /app web bash"));
        assert_eq!(
            to_windows_host_path("/mnt/c/Users/dev", &status).as_deref(),
            Some(r"C:\Users\dev")
        );
        assert_eq!(
            to_windows_host_path("/home/dev/proj", &status).as_deref(),
            Some(r"\\wsl.localhost\Ubuntu\home\dev\proj")
        );
    }

    fn base_status() -> DockerEngineStatus {
        DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: "Local".into(),
            mode: ConnectionMode::Auto,
            resolved_target: ResolvedTarget::Windows,
            wsl_distro: None,
            ssh_target_id: None,
            endpoint: "//./pipe/docker_engine".into(),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        }
    }

    #[test]
    fn uses_container_non_root_user_or_falls_back_to_nobody() {
        let status = base_status();
        let req = ExternalTerminalRequest {
            target: "container".into(),
            id_or_name: "web".into(),
            workdir: None,
            shell: Some("sh".into()),
            user: None,
        };

        let (display_cfg, _, _) =
            build_cli_command(&req, &status, "auto", Some("node"), None).unwrap();
        assert!(display_cfg.contains("docker exec -it -u node web sh"));

        let (display_root_cfg, _, _) =
            build_cli_command(&req, &status, "auto", Some("root"), None).unwrap();
        assert!(display_root_cfg.contains("docker exec -it -u 65534:65534 web sh"));

        let (display_uid0_cfg, _, _) =
            build_cli_command(&req, &status, "auto", Some("0"), None).unwrap();
        assert!(display_uid0_cfg.contains("docker exec -it -u 65534:65534 web sh"));
    }

    #[test]
    fn rejects_root_user_for_container_cli_command() {
        let status = base_status();
        for bad in ["root", "0", "0:0", ":1000"] {
            let req = ExternalTerminalRequest {
                target: "container".into(),
                id_or_name: "web".into(),
                workdir: None,
                shell: Some("sh".into()),
                user: Some(bad.into()),
            };
            assert!(build_cli_command(&req, &status, "auto", Some("node"), None).is_err());
        }
    }

    #[test]
    fn leaves_volume_cli_command_unaffected() {
        let status = base_status();
        let req = ExternalTerminalRequest {
            target: "volume".into(),
            id_or_name: "pgdata".into(),
            workdir: Some("/".into()),
            shell: None,
            user: None,
        };
        let (display, _, _) = build_cli_command(&req, &status, "auto", None, None).unwrap();
        assert!(display.contains("docker run --rm -it -v pgdata:/volume -w /volume busybox:musl sh"));
    }

    #[test]
    fn builds_ssh_cli_command_and_disables_host_path_reveal() {
        let status = DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: "SSH · Prod".into(),
            mode: ConnectionMode::Ssh,
            resolved_target: ResolvedTarget::Ssh,
            wsl_distro: None,
            ssh_target_id: Some("vps-1".into()),
            endpoint: "ssh://deploy@vps.example.com:2222/run/user/1000/docker.sock".into(),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        let spec = parse_ssh_url(&status.endpoint, Some("/keys/prod"), None).unwrap();
        let req = ExternalTerminalRequest {
            target: "container".into(),
            id_or_name: "api".into(),
            workdir: Some("/srv/my app".into()),
            shell: Some("sh".into()),
            user: Some("app".into()),
        };
        let (_display, argv, _) =
            build_cli_command(&req, &status, "auto", None, Some(&spec)).unwrap();
        assert!(argv.contains(&"-t".to_string()));
        assert!(argv.windows(2).any(|w| w == ["-p", "2222"]));
        assert!(argv.windows(2).any(|w| w == ["-i", "/keys/prod"]));
        assert_eq!(argv[argv.len() - 3], "--");
        assert_eq!(argv[argv.len() - 2], "deploy@vps.example.com");
        assert!(argv[argv.len() - 1].contains("docker -H unix:///run/user/1000/docker.sock exec -it -u app -w '/srv/my app' api sh"));
        assert_eq!(resolve_host_open_path("/var/lib/data", &status), None);
    }

    #[test]
    fn formats_linux_terminal_launch_args() {
        let argv = vec!["docker".to_string(), "exec".to_string(), "-it".to_string(), "web".to_string()];
        assert_eq!(
            build_linux_terminal_launch("gnome-terminal", "Dockyard: web", &argv),
            vec!["--title", "Dockyard: web", "--", "docker", "exec", "-it", "web"]
        );
        assert_eq!(
            build_linux_terminal_launch("konsole", "Dockyard: web", &argv),
            vec!["-p", "tabtitle=Dockyard: web", "-e", "docker", "exec", "-it", "web"]
        );
        assert_eq!(
            build_linux_terminal_launch("x-terminal-emulator", "Dockyard: web", &argv),
            vec!["-e", "docker", "exec", "-it", "web"]
        );
    }
}
