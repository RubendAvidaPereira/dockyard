use std::collections::{HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};

use crate::config::settings::load_settings;
use crate::config::ssh_secrets;
use crate::infrastructure::ssh::{
    build_ssh_interactive_args, find_ssh_binary, parse_ssh_url, ssh_askpass_env_vars,
    ssh_passphrase_askpass_env_vars,
};
use dockyard_domain::{
    HostShellKind, HostShellProfile, HostTerminalStartOptions, HostTerminalStartResult,
    SshAuthMethod,
};
use portable_pty::{ChildKiller, CommandBuilder, MasterPty, PtySize, native_pty_system};
use uuid::Uuid;

struct HostTerminalSession {
    stdin_tx: mpsc::Sender<Vec<u8>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    last_size: Mutex<(u16, u16)>,
}

#[derive(Clone, Default)]
pub struct HostTerminalRegistry {
    sessions: Arc<Mutex<HashMap<String, HostTerminalSession>>>,
}

pub fn parse_os_release_pretty_name(content: &str) -> Option<String> {
    let mut pretty: Option<String> = None;
    let mut name: Option<String> = None;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, val)) = line.split_once('=') else {
            continue;
        };
        let cleaned = val
            .trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim()
            .to_string();
        if cleaned.is_empty() {
            continue;
        }
        match key.trim() {
            "PRETTY_NAME" => pretty = Some(cleaned),
            "NAME" => name = Some(cleaned),
            _ => {}
        }
    }

    pretty.or(name)
}

pub fn parse_etc_shells(content: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || !line.starts_with('/') {
            continue;
        }
        if seen.insert(line.to_string()) {
            out.push(line.to_string());
        }
    }
    out
}

/// Decodes a PTY byte chunk into UTF-8 while buffering any incomplete trailing
/// multi-byte sequence across read boundaries.
pub fn decode_utf8_stream_chunk(pending: &mut Vec<u8>, chunk: &[u8]) -> String {
    pending.extend_from_slice(chunk);
    let mut out = String::new();

    loop {
        match std::str::from_utf8(pending) {
            Ok(valid) => {
                out.push_str(valid);
                pending.clear();
                break;
            }
            Err(err) => {
                let valid_up_to = err.valid_up_to();
                if valid_up_to > 0 {
                    // SAFETY: `valid_up_to` is guaranteed to be valid UTF-8.
                    let valid = unsafe { std::str::from_utf8_unchecked(&pending[..valid_up_to]) };
                    out.push_str(valid);
                    pending.drain(..valid_up_to);
                }

                match err.error_len() {
                    Some(invalid_len) => {
                        out.push('\u{FFFD}');
                        pending.drain(..invalid_len);
                    }
                    None => {
                        // Incomplete multi-byte sequence at the end; wait for more bytes.
                        break;
                    }
                }
            }
        }
    }

    out
}

fn find_executable_in_path_or_candidates(
    exe_name: &str,
    candidates: &[PathBuf],
) -> Option<String> {
    for candidate in candidates {
        if candidate.is_file() {
            return Some(candidate.to_string_lossy().into_owned());
        }
    }
    if let Some(paths) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&paths) {
            let full = dir.join(exe_name);
            if full.is_file() {
                return Some(full.to_string_lossy().into_owned());
            }
        }
    }
    None
}

fn default_host_home_dir() -> Option<String> {
    #[cfg(target_os = "windows")]
    let var = "USERPROFILE";
    #[cfg(not(target_os = "windows"))]
    let var = "HOME";

    std::env::var(var)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && Path::new(s).is_dir())
}

pub fn build_host_shell_program_and_args(
    profile: &HostShellProfile,
    cwd: Option<&str>,
) -> (String, Vec<String>, Option<String>) {
    let trimmed_cwd = cwd
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    match profile.kind {
        HostShellKind::Wsl => {
            let distro = profile.wsl_distro.as_deref().unwrap_or("");
            let mut args = Vec::new();
            if !distro.is_empty() {
                args.push("-d".to_string());
                args.push(distro.to_string());
            }
            args.push("--cd".to_string());
            args.push(trimmed_cwd.unwrap_or_else(|| "~".to_string()));
            // Never pass a Linux path as Windows `CreateProcessW` lpCurrentDirectory.
            ("wsl.exe".to_string(), args, None)
        }
        HostShellKind::Windows => {
            let args = match profile.id.as_str() {
                "win:pwsh" | "win:powershell" => vec!["-NoLogo".to_string()],
                "win:git-bash" => vec!["--login".to_string(), "-i".to_string()],
                _ => Vec::new(),
            };
            let native_cwd = trimmed_cwd
                .filter(|dir| Path::new(dir).is_dir())
                .or_else(default_host_home_dir);
            (profile.shell.clone(), args, native_cwd)
        }
        HostShellKind::Linux => {
            let base = Path::new(&profile.shell)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or("sh");
            let args = match base {
                "bash" | "zsh" | "fish" => vec!["-l".to_string()],
                _ => vec!["-i".to_string()],
            };
            let native_cwd = trimmed_cwd
                .filter(|dir| Path::new(dir).is_dir())
                .or_else(default_host_home_dir);
            (profile.shell.clone(), args, native_cwd)
        }
        HostShellKind::Ssh => {
            let args = profile
                .ssh_url
                .as_deref()
                .and_then(|u| parse_ssh_url(u, profile.ssh_identity_file.as_deref(), None).ok())
                .map(|spec| {
                    let spec = spec.with_auth(profile.ssh_auth_method.unwrap_or_default(), None);
                    build_ssh_interactive_args(&spec, trimmed_cwd.as_deref())
                })
                .unwrap_or_default();
            (find_ssh_binary(), args, None)
        }
    }
}

/// Resolves askpass environment variables for SSH host terminal profiles
/// using the provided password and key-passphrase lookup functions.
pub fn resolve_host_shell_ssh_env_with_lookups<FPass, FPassphrase>(
    profile: &HostShellProfile,
    lookup_password: FPass,
    lookup_passphrase: FPassphrase,
) -> Vec<(&'static str, String)>
where
    FPass: FnOnce(&str) -> Option<String>,
    FPassphrase: FnOnce(&str) -> Option<String>,
{
    if profile.kind != HostShellKind::Ssh {
        return Vec::new();
    }
    let Some(target_id) = profile.ssh_target_id.as_deref() else {
        return Vec::new();
    };
    match profile.ssh_auth_method {
        Some(SshAuthMethod::Password) => {
            let Some(password) = lookup_password(target_id) else {
                return Vec::new();
            };
            ssh_askpass_env_vars(&password).unwrap_or_default()
        }
        Some(SshAuthMethod::Key) | None => {
            let Some(passphrase) = lookup_passphrase(target_id) else {
                return Vec::new();
            };
            ssh_passphrase_askpass_env_vars(&passphrase).unwrap_or_default()
        }
    }
}

/// Resolves askpass environment variables for password-authenticated SSH host terminal profiles
/// using the provided password lookup function.
pub fn resolve_host_shell_ssh_env_with<F>(
    profile: &HostShellProfile,
    lookup_password: F,
) -> Vec<(&'static str, String)>
where
    F: FnOnce(&str) -> Option<String>,
{
    resolve_host_shell_ssh_env_with_lookups(profile, lookup_password, |_| None)
}

/// Resolves askpass environment variables for password- or passphrase-protected SSH host terminal
/// profiles when a secret is stored in `ssh_secrets`.
pub fn resolve_host_shell_ssh_env(profile: &HostShellProfile) -> Vec<(&'static str, String)> {
    resolve_host_shell_ssh_env_with_lookups(
        profile,
        ssh_secrets::get_password,
        ssh_secrets::get_passphrase,
    )
}

pub fn build_host_shell_command(profile: &HostShellProfile, cwd: Option<&str>) -> CommandBuilder {
    let (program, mut args, native_cwd) = build_host_shell_program_and_args(profile, cwd);
    let ssh_env = resolve_host_shell_ssh_env(profile);
    if profile.kind == HostShellKind::Ssh
        && !ssh_env.is_empty()
        && !args.iter().any(|a| a == "StrictHostKeyChecking=accept-new")
    {
        args.insert(0, "StrictHostKeyChecking=accept-new".to_string());
        args.insert(0, "-o".to_string());
    }
    let mut cmd = CommandBuilder::new(program);
    if !args.is_empty() {
        cmd.args(args);
    }
    if let Some(dir) = native_cwd {
        cmd.cwd(dir);
    }
    for (key, val) in ssh_env {
        cmd.env(key, val);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd
}

pub async fn list_host_shell_profiles() -> Vec<HostShellProfile> {
    let mut profiles = {
        #[cfg(target_os = "windows")]
        {
            let mut profiles = Vec::new();

            let mut pwsh_candidates = Vec::new();
            if let Ok(pf) = std::env::var("ProgramFiles") {
                pwsh_candidates.push(PathBuf::from(&pf).join("PowerShell").join("7").join("pwsh.exe"));
            }
            let pwsh_path = find_executable_in_path_or_candidates("pwsh.exe", &pwsh_candidates);
            let has_pwsh = pwsh_path.is_some();
            if let Some(path) = pwsh_path {
                profiles.push(HostShellProfile {
                    id: "win:pwsh".to_string(),
                    label: "PowerShell 7".to_string(),
                    kind: HostShellKind::Windows,
                    shell: path.clone(),
                    subtitle: Some(path),
                    wsl_distro: None,
                    wsl_state: None,
                    ssh_target_id: None,
                    ssh_url: None,
                    ssh_auth_method: None,
                    ssh_identity_file: None,
                    is_default: true,
                });
            }

            let mut win_ps_candidates = Vec::new();
            if let Ok(sys_root) = std::env::var("SystemRoot") {
                win_ps_candidates.push(
                    PathBuf::from(sys_root)
                        .join("System32")
                        .join("WindowsPowerShell")
                        .join("v1.0")
                        .join("powershell.exe"),
                );
            }
            let win_ps = find_executable_in_path_or_candidates("powershell.exe", &win_ps_candidates)
                .unwrap_or_else(|| "powershell.exe".to_string());
            profiles.push(HostShellProfile {
                id: "win:powershell".to_string(),
                label: "Windows PowerShell".to_string(),
                kind: HostShellKind::Windows,
                shell: win_ps.clone(),
                subtitle: Some(win_ps),
                wsl_distro: None,
                wsl_state: None,
                ssh_target_id: None,
                ssh_url: None,
                ssh_auth_method: None,
                ssh_identity_file: None,
                is_default: !has_pwsh,
            });

            let mut cmd_candidates = Vec::new();
            if let Ok(comspec) = std::env::var("ComSpec") {
                cmd_candidates.push(PathBuf::from(comspec));
            }
            let cmd_exe = find_executable_in_path_or_candidates("cmd.exe", &cmd_candidates)
                .unwrap_or_else(|| "cmd.exe".to_string());
            profiles.push(HostShellProfile {
                id: "win:cmd".to_string(),
                label: "Command Prompt".to_string(),
                kind: HostShellKind::Windows,
                shell: cmd_exe.clone(),
                subtitle: Some(cmd_exe),
                wsl_distro: None,
                wsl_state: None,
                ssh_target_id: None,
                ssh_url: None,
                ssh_auth_method: None,
                ssh_identity_file: None,
                is_default: false,
            });

            let mut git_bash_candidates = Vec::new();
            if let Ok(pf) = std::env::var("ProgramFiles") {
                git_bash_candidates.push(PathBuf::from(&pf).join("Git").join("bin").join("bash.exe"));
                git_bash_candidates
                    .push(PathBuf::from(&pf).join("Git").join("usr").join("bin").join("bash.exe"));
            }
            if let Ok(local_app) = std::env::var("LocalAppData") {
                git_bash_candidates.push(
                    PathBuf::from(local_app)
                        .join("Programs")
                        .join("Git")
                        .join("bin")
                        .join("bash.exe"),
                );
            }
            if let Some(git_bash) = git_bash_candidates.into_iter().find(|p| p.is_file()) {
                let path = git_bash.to_string_lossy().into_owned();
                profiles.push(HostShellProfile {
                    id: "win:git-bash".to_string(),
                    label: "Git Bash".to_string(),
                    kind: HostShellKind::Windows,
                    shell: path.clone(),
                    subtitle: Some(path),
                    wsl_distro: None,
                    wsl_state: None,
                    ssh_target_id: None,
                    ssh_url: None,
                    ssh_auth_method: None,
                    ssh_identity_file: None,
                    is_default: false,
                });
            }

            for distro in crate::infrastructure::wsl::list_wsl_distros().await {
                let state_text = distro.state.clone().unwrap_or_else(|| "Unknown".to_string());
                let subtitle = if distro.has_docker_socket {
                    format!("{state_text} · Docker ready")
                } else {
                    state_text.clone()
                };
                profiles.push(HostShellProfile {
                    id: format!("wsl:{}", distro.name),
                    label: format!("WSL · {}", distro.name),
                    kind: HostShellKind::Wsl,
                    shell: "wsl.exe".to_string(),
                    subtitle: Some(subtitle),
                    wsl_distro: Some(distro.name),
                    wsl_state: distro.state,
                    ssh_target_id: None,
                    ssh_url: None,
                    ssh_auth_method: None,
                    ssh_identity_file: None,
                    is_default: false,
                });
            }

            profiles
        }

        #[cfg(not(target_os = "windows"))]
        {
            let distro_name = std::fs::read_to_string("/etc/os-release")
                .ok()
                .and_then(|c| parse_os_release_pretty_name(&c));

            let mut candidates: Vec<String> = Vec::new();
            if let Ok(user_shell) = std::env::var("SHELL") {
                let trimmed = user_shell.trim().to_string();
                if !trimmed.is_empty() {
                    candidates.push(trimmed);
                }
            }
            if let Ok(shells_file) = std::fs::read_to_string("/etc/shells") {
                candidates.extend(parse_etc_shells(&shells_file));
            }
            candidates.extend(
                [
                    "/bin/bash",
                    "/usr/bin/bash",
                    "/bin/zsh",
                    "/usr/bin/zsh",
                    "/usr/bin/fish",
                    "/bin/fish",
                    "/bin/sh",
                ]
                .into_iter()
                .map(str::to_string),
            );

            let mut profiles = Vec::new();
            let mut seen_names = HashSet::new();
            for path_str in candidates {
                let p = Path::new(&path_str);
                if !p.is_file() {
                    continue;
                }
                let Some(base) = p.file_name().and_then(|s| s.to_str()) else {
                    continue;
                };
                if !seen_names.insert(base.to_string()) {
                    continue;
                }
                let is_default = profiles.is_empty();
                let label = match base {
                    "bash" => "Bash".to_string(),
                    "zsh" => "Zsh".to_string(),
                    "fish" => "Fish".to_string(),
                    "sh" => "POSIX sh".to_string(),
                    other => other.to_string(),
                };
                let subtitle = match &distro_name {
                    Some(d) => Some(format!("{d} · {path_str}")),
                    None => Some(path_str.clone()),
                };
                profiles.push(HostShellProfile {
                    id: format!("linux:{base}"),
                    label,
                    kind: HostShellKind::Linux,
                    shell: path_str,
                    subtitle,
                    wsl_distro: None,
                    wsl_state: None,
                    ssh_target_id: None,
                    ssh_url: None,
                    ssh_auth_method: None,
                    ssh_identity_file: None,
                    is_default,
                });
            }

            if profiles.is_empty() {
                profiles.push(HostShellProfile {
                    id: "linux:sh".to_string(),
                    label: "POSIX sh".to_string(),
                    kind: HostShellKind::Linux,
                    shell: "/bin/sh".to_string(),
                    subtitle: distro_name.or_else(|| Some("/bin/sh".to_string())),
                    wsl_distro: None,
                    wsl_state: None,
                    ssh_target_id: None,
                    ssh_url: None,
                    ssh_auth_method: None,
                    ssh_identity_file: None,
                    is_default: true,
                });
            }

            profiles
        }
    };

    let ssh_bin = find_ssh_binary();
    for target in load_settings().ssh_targets {
        if let Ok(spec) = parse_ssh_url(
            &target.url,
            target.identity_file.as_deref(),
            target.remote_socket.as_deref(),
        ) {
            profiles.push(HostShellProfile {
                id: format!("ssh:{}", target.id),
                label: format!("SSH · {}", target.name),
                kind: HostShellKind::Ssh,
                shell: ssh_bin.clone(),
                subtitle: Some(spec.display_label()),
                wsl_distro: None,
                wsl_state: None,
                ssh_target_id: Some(target.id),
                ssh_url: Some(target.url),
                ssh_auth_method: Some(target.auth_method),
                ssh_identity_file: target.identity_file,
                is_default: false,
            });
        }
    }

    profiles
}

pub async fn resolve_host_shell_profile(profile_id: &str) -> Result<HostShellProfile, String> {
    let profiles = list_host_shell_profiles().await;
    profiles
        .into_iter()
        .find(|p| p.id == profile_id)
        .ok_or_else(|| format!("Unknown host shell profile: {profile_id}"))
}

impl HostTerminalRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn start_session<FData, FExit>(
        &self,
        opts: HostTerminalStartOptions,
        mut on_data: FData,
        mut on_exit: FExit,
    ) -> Result<HostTerminalStartResult, String>
    where
        FData: FnMut(String, String) + Send + 'static,
        FExit: FnMut(String, Option<u32>, Option<String>) + Send + 'static,
    {
        let profile = resolve_host_shell_profile(&opts.profile_id).await?;
        let cols = opts.cols.unwrap_or(100).clamp(20, 500);
        let rows = opts.rows.unwrap_or(28).clamp(5, 200);

        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows,
                cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to allocate PTY: {e}"))?;

        let cmd = build_host_shell_command(&profile, opts.cwd.as_deref());
        let mut child = pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| format!("Failed to launch {}: {e}", profile.label))?;
        // Drop slave side in parent so the master reader gets EOF when the child exits.
        drop(pair.slave);

        let killer = child.clone_killer();
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|e| format!("Failed to attach PTY reader: {e}"))?;
        let mut writer = pair
            .master
            .take_writer()
            .map_err(|e| format!("Failed to attach PTY writer: {e}"))?;

        let session_id = Uuid::new_v4().to_string();
        let (stdin_tx, stdin_rx) = mpsc::channel::<Vec<u8>>();

        {
            let mut guard = self.sessions.lock().map_err(|_| "Session lock poisoned")?;
            guard.insert(
                session_id.clone(),
                HostTerminalSession {
                    stdin_tx,
                    master: Mutex::new(pair.master),
                    killer: Mutex::new(killer),
                    last_size: Mutex::new((cols, rows)),
                },
            );
        }

        std::thread::Builder::new()
            .name(format!("dockyard-pty-write-{session_id}"))
            .spawn(move || {
                while let Ok(bytes) = stdin_rx.recv() {
                    if writer.write_all(&bytes).is_err() {
                        break;
                    }
                    if writer.flush().is_err() {
                        break;
                    }
                }
            })
            .map_err(|e| format!("Failed to spawn PTY writer thread: {e}"))?;

        let sessions_for_waiter = self.sessions.clone();
        let sid_for_waiter = session_id.clone();
        let waiter_handle = std::thread::Builder::new()
            .name(format!("dockyard-pty-wait-{session_id}"))
            .spawn(move || {
                let exit_code = child.wait().ok().map(|s| s.exit_code());
                // Removing the session drops `MasterPty`, which calls `ClosePseudoConsole`
                // on Windows ConPTY so the reader receives EOF after the child exits.
                if let Ok(mut guard) = sessions_for_waiter.lock() {
                    guard.remove(&sid_for_waiter);
                }
                exit_code
            })
            .map_err(|e| format!("Failed to spawn PTY waiter thread: {e}"))?;

        let sessions_ref = self.sessions.clone();
        let sid = session_id.clone();
        std::thread::Builder::new()
            .name(format!("dockyard-pty-read-{session_id}"))
            .spawn(move || {
                let mut buf = [0u8; 4096];
                let mut pending = Vec::new();
                let mut read_error: Option<String> = None;

                loop {
                    match reader.read(&mut buf) {
                        Ok(0) => break,
                        Ok(n) => {
                            let text = decode_utf8_stream_chunk(&mut pending, &buf[..n]);
                            if !text.is_empty() {
                                on_data(sid.clone(), text);
                            }
                        }
                        Err(err) => {
                            if err.kind() != std::io::ErrorKind::Interrupted {
                                read_error = Some(err.to_string());
                                break;
                            }
                        }
                    }
                }

                if !pending.is_empty() {
                    let tail = String::from_utf8_lossy(&pending).into_owned();
                    if !tail.is_empty() {
                        on_data(sid.clone(), tail);
                    }
                }

                if let Ok(mut guard) = sessions_ref.lock() {
                    guard.remove(&sid);
                }

                let exit_code = waiter_handle.join().ok().flatten();
                let final_err = match read_error {
                    Some(msg) if exit_code.is_some() && msg.to_lowercase().contains("pipe") => {
                        None
                    }
                    other => other,
                };
                on_exit(sid, exit_code, final_err);
            })
            .map_err(|e| format!("Failed to spawn PTY reader thread: {e}"))?;

        Ok(HostTerminalStartResult {
            session_id,
            profile,
            cwd: opts.cwd.filter(|s| !s.trim().is_empty()),
        })
    }

    pub fn send_input(&self, session_id: &str, data: &str) {
        if let Ok(guard) = self.sessions.lock() {
            if let Some(session) = guard.get(session_id) {
                let _ = session.stdin_tx.send(data.as_bytes().to_vec());
            }
        }
    }

    pub fn resize(&self, session_id: &str, cols: u16, rows: u16) {
        let cols = cols.clamp(20, 500);
        let rows = rows.clamp(5, 200);
        if let Ok(guard) = self.sessions.lock() {
            if let Some(session) = guard.get(session_id) {
                if let Ok(mut last) = session.last_size.lock() {
                    if *last == (cols, rows) {
                        return;
                    }
                    *last = (cols, rows);
                }
                if let Ok(master) = session.master.lock() {
                    let _ = master.resize(PtySize {
                        rows,
                        cols,
                        pixel_width: 0,
                        pixel_height: 0,
                    });
                }
            }
        }
    }

    pub fn stop_session(&self, session_id: &str) {
        let removed = self
            .sessions
            .lock()
            .ok()
            .and_then(|mut guard| guard.remove(session_id));
        if let Some(session) = removed {
            drop(session.stdin_tx);
            if let Ok(mut killer) = session.killer.lock() {
                let _ = killer.kill();
            }
        }
    }

    pub fn cleanup_all(&self) {
        let drained: Vec<HostTerminalSession> = self
            .sessions
            .lock()
            .ok()
            .map(|mut guard| guard.drain().map(|(_, s)| s).collect())
            .unwrap_or_default();
        for session in drained {
            drop(session.stdin_tx);
            if let Ok(mut killer) = session.killer.lock() {
                let _ = killer.kill();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_os_release_pretty_name_or_falls_back_to_name() {
        let ubuntu = r#"
NAME="Ubuntu"
VERSION_ID="24.04"
PRETTY_NAME="Ubuntu 24.04.1 LTS"
"#;
        assert_eq!(
            parse_os_release_pretty_name(ubuntu).as_deref(),
            Some("Ubuntu 24.04.1 LTS")
        );

        let minimal = "NAME='Alpine Linux'\nID=alpine\n";
        assert_eq!(
            parse_os_release_pretty_name(minimal).as_deref(),
            Some("Alpine Linux")
        );
    }

    #[test]
    fn parses_etc_shells_ignoring_comments_and_duplicates() {
        let content = r#"
# /etc/shells: valid login shells
/bin/sh
/bin/bash
/usr/bin/bash
/bin/bash
/usr/bin/zsh
"#;
        assert_eq!(
            parse_etc_shells(content),
            vec![
                "/bin/sh".to_string(),
                "/bin/bash".to_string(),
                "/usr/bin/bash".to_string(),
                "/usr/bin/zsh".to_string(),
            ]
        );
    }

    #[test]
    fn decodes_utf8_chunks_across_multibyte_boundaries() {
        let mut pending = Vec::new();
        // 4-byte emoji '🐳' = [0xF0, 0x9F, 0x90, 0xB3] split after 2 bytes
        let first = decode_utf8_stream_chunk(&mut pending, b"hi \xF0\x9F");
        assert_eq!(first, "hi ");
        assert_eq!(pending, vec![0xF0, 0x9F]);

        let second = decode_utf8_stream_chunk(&mut pending, b"\x90\xB3!");
        assert_eq!(second, "🐳!");
        assert!(pending.is_empty());

        // Invalid byte in middle is replaced with U+FFFD without dropping following ASCII
        let third = decode_utf8_stream_chunk(&mut pending, b"a\xFFb");
        assert_eq!(third, "a\u{FFFD}b");
        assert!(pending.is_empty());
    }

    #[test]
    fn builds_wsl_host_command_with_linux_cd_and_no_windows_cwd() {
        let profile = HostShellProfile {
            id: "wsl:Ubuntu".to_string(),
            label: "WSL · Ubuntu".to_string(),
            kind: HostShellKind::Wsl,
            shell: "wsl.exe".to_string(),
            subtitle: Some("Running".to_string()),
            wsl_distro: Some("Ubuntu".to_string()),
            wsl_state: Some("Running".to_string()),
            ssh_target_id: None,
            ssh_url: None,
            ssh_auth_method: None,
            ssh_identity_file: None,
            is_default: false,
        };

        let (prog_default, args_default, cwd_default) =
            build_host_shell_program_and_args(&profile, None);
        assert_eq!(prog_default, "wsl.exe");
        assert_eq!(args_default, vec!["-d", "Ubuntu", "--cd", "~"]);
        assert!(cwd_default.is_none());

        let (prog_custom, args_custom, cwd_custom) =
            build_host_shell_program_and_args(&profile, Some("/var/log"));
        assert_eq!(prog_custom, "wsl.exe");
        assert_eq!(args_custom, vec!["-d", "Ubuntu", "--cd", "/var/log"]);
        assert!(cwd_custom.is_none());
    }

    #[test]
    fn builds_ssh_host_terminal_command() {
        use dockyard_domain::SshAuthMethod;
        let profile = HostShellProfile {
            id: "ssh:vps-1".to_string(),
            label: "SSH · Prod VPS".to_string(),
            kind: HostShellKind::Ssh,
            shell: find_ssh_binary(),
            subtitle: Some("deploy@vps.example.com:2222".to_string()),
            wsl_distro: None,
            wsl_state: None,
            ssh_target_id: Some("vps-1".to_string()),
            ssh_url: Some("ssh://deploy@vps.example.com:2222".to_string()),
            ssh_auth_method: Some(SshAuthMethod::Key),
            ssh_identity_file: Some("/keys/prod".to_string()),
            is_default: false,
        };

        let (prog, args, cwd) = build_host_shell_program_and_args(&profile, Some("/srv/app"));
        assert!(prog.ends_with("ssh") || prog.ends_with("ssh.exe"));
        assert!(cwd.is_none());
        assert!(args.windows(2).any(|w| w == ["-p", "2222"]));
        assert!(args.windows(2).any(|w| w == ["-i", "/keys/prod"]));
        assert!(args.contains(&"-t".to_string()));
        assert_eq!(args[args.len() - 2], "deploy@vps.example.com");
        assert!(args[args.len() - 1].contains("cd /srv/app"));
    }

    #[test]
    fn resolves_askpass_env_for_password_ssh_host_terminal() {
        let target_id = "test-ssh-host-terminal-pw";

        let password_profile = HostShellProfile {
            id: format!("ssh:{target_id}"),
            label: "SSH · Password VPS".to_string(),
            kind: HostShellKind::Ssh,
            shell: find_ssh_binary(),
            subtitle: Some("deploy@vps.example.com".to_string()),
            wsl_distro: None,
            wsl_state: None,
            ssh_target_id: Some(target_id.to_string()),
            ssh_url: Some("ssh://deploy@vps.example.com".to_string()),
            ssh_auth_method: Some(SshAuthMethod::Password),
            ssh_identity_file: None,
            is_default: false,
        };

        // Without a stored password, no askpass env vars are emitted (falls back to interactive prompt).
        assert!(resolve_host_shell_ssh_env_with(&password_profile, |_| None).is_empty());

        let env_vars =
            resolve_host_shell_ssh_env_with(&password_profile, |id| {
                assert_eq!(id, target_id);
                Some("s3cr3t-pw".to_string())
            });
        assert!(env_vars.iter().any(|(k, v)| *k == "SSH_ASKPASS_REQUIRE" && v == "force"));
        assert!(env_vars.iter().any(|(k, v)| *k == "DOCKYARD_SSH_ASKPASS" && v == "1"));
        assert!(env_vars.iter().any(|(k, v)| *k == "DOCKYARD_SSH_PASSWORD" && v == "s3cr3t-pw"));
        assert!(env_vars.iter().any(|(k, _)| *k == "SSH_ASKPASS"));

        // Key-authenticated profiles never receive askpass password env vars.
        let mut key_profile = password_profile;
        key_profile.ssh_auth_method = Some(SshAuthMethod::Key);
        assert!(
            resolve_host_shell_ssh_env_with(&key_profile, |_| Some("s3cr3t-pw".to_string()))
                .is_empty()
        );

        // Key-authenticated profiles receive passphrase askpass env vars only when a passphrase is stored.
        let pp_env = resolve_host_shell_ssh_env_with_lookups(
            &key_profile,
            |_| Some("ignored-pw".to_string()),
            |id| {
                assert_eq!(id, target_id);
                Some("my-key-pp".to_string())
            },
        );
        assert!(pp_env.iter().any(|(k, v)| *k == "SSH_ASKPASS_REQUIRE" && v == "force"));
        assert!(pp_env.iter().any(|(k, v)| *k == "DOCKYARD_SSH_ASKPASS" && v == "1"));
        assert!(pp_env.iter().any(|(k, v)| *k == "DOCKYARD_SSH_ASKPASS_MODE" && v == "passphrase"));
        assert!(pp_env.iter().any(|(k, v)| *k == "DOCKYARD_SSH_PASSPHRASE" && v == "my-key-pp"));
        assert!(!pp_env.iter().any(|(k, _)| *k == "DOCKYARD_SSH_PASSWORD"));
    }

    #[tokio::test]
    async fn starts_and_interacts_with_live_pty_session() {
        let profiles = list_host_shell_profiles().await;
        assert!(!profiles.is_empty());
        let target_id = profiles
            .iter()
            .find(|p| p.id == "win:cmd" || p.id == "linux:sh")
            .or_else(|| profiles.iter().find(|p| p.is_default))
            .expect("at least one shell profile")
            .id
            .clone();

        let registry = HostTerminalRegistry::new();
        let output = Arc::new(Mutex::new(String::new()));
        let output_cb = output.clone();
        let (dsr_tx, dsr_rx) = tokio::sync::oneshot::channel::<()>();
        let dsr_tx_wrap = Arc::new(Mutex::new(Some(dsr_tx)));
        let (exit_tx, exit_rx) = tokio::sync::oneshot::channel::<Option<u32>>();
        let exit_tx_wrap = Arc::new(Mutex::new(Some(exit_tx)));

        let started = registry
            .start_session(
                HostTerminalStartOptions {
                    profile_id: target_id,
                    cols: Some(80),
                    rows: Some(24),
                    cwd: None,
                },
                move |_sid, chunk| {
                    if let Ok(mut buf) = output_cb.lock() {
                        buf.push_str(&chunk);
                        if buf.contains("\x1b[6n") {
                            if let Some(tx) = dsr_tx_wrap.lock().ok().and_then(|mut g| g.take()) {
                                let _ = tx.send(());
                            }
                        }
                    }
                },
                move |_sid, code, _err| {
                    if let Some(tx) = exit_tx_wrap.lock().ok().and_then(|mut g| g.take()) {
                        let _ = tx.send(code);
                    }
                },
            )
            .await
            .expect("PTY session should start");

        // Windows ConPTY sends `ESC[6n` (DSR) because portable-pty sets PSEUDOCONSOLE_INHERIT_CURSOR;
        // xterm.js replies automatically in the UI, so simulate that reply in the headless test.
        if tokio::time::timeout(std::time::Duration::from_millis(500), dsr_rx)
            .await
            .is_ok()
        {
            registry.send_input(&started.session_id, "\x1b[1;1R");
        }

        let eol = "\r";
        registry.send_input(&started.session_id, &format!("echo dockyard_pty_ok{eol}exit{eol}"));

        let exit_code = match tokio::time::timeout(std::time::Duration::from_secs(5), exit_rx).await {
            Ok(Ok(code)) => code,
            Ok(Err(e)) => panic!("exit channel closed: {e}"),
            Err(_) => {
                let captured = output.lock().unwrap().clone();
                panic!("PTY session timed out; captured so far: {captured:?}");
            }
        };
        assert_eq!(exit_code, Some(0));

        let captured = output.lock().unwrap().clone();
        assert!(
            captured.contains("dockyard_pty_ok"),
            "expected PTY output to contain marker, got: {captured:?}"
        );
    }
}
