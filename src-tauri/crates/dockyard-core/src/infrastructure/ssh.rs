use bollard::{API_DEFAULT_VERSION, Docker};
use std::collections::HashSet;
use std::fmt;
use std::io::Write as _;
use std::net::{SocketAddr, TcpListener as StdTcpListener};
#[cfg(not(target_os = "windows"))]
use std::path::Path;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, OnceLock};
use tokio::io::{self, AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, Semaphore, watch};
use tokio::time::{Duration, sleep, timeout};

use crate::config::ssh_secrets;
use crate::infrastructure::wsl::hidden_command;
use dockyard_domain::{SshAuthMethod, SshConfigHostInfo, SshTargetTestRequest, SshTargetTestResult};

pub const DEFAULT_REMOTE_DOCKER_SOCKET: &str = "/var/run/docker.sock";
const MAX_STDERR_BYTES: usize = 8192;

static ASKPASS_EXE: OnceLock<PathBuf> = OnceLock::new();

/// Records the current executable path so OpenSSH can invoke it as `SSH_ASKPASS`.
pub fn enable_self_askpass() {
    if let Ok(exe) = std::env::current_exe() {
        let _ = ASKPASS_EXE.set(exe);
    }
}

/// Returns the executable path used as OpenSSH `SSH_ASKPASS`.
pub fn askpass_executable() -> Option<PathBuf> {
    ASKPASS_EXE
        .get()
        .cloned()
        .or_else(|| std::env::current_exe().ok())
}

/// Returns true if an OpenSSH askpass prompt is asking to trust a host key instead of a password.
pub fn should_reject_askpass_prompt(prompt: &str) -> bool {
    let lower = prompt.to_lowercase();
    lower.contains("continue connecting")
        || lower.contains("yes/no")
        || lower.contains("authenticity of host")
        || lower.contains("fingerprint")
}

/// Runs in askpass mode when `DOCKYARD_SSH_ASKPASS` is set in the environment,
/// printing `DOCKYARD_SSH_PASSWORD` to stdout and exiting immediately.
pub fn run_askpass_helper() -> ! {
    if let Some(prompt) = std::env::args().nth(1) {
        if should_reject_askpass_prompt(&prompt) {
            std::process::exit(1);
        }
    }
    let Ok(password) = std::env::var("DOCKYARD_SSH_PASSWORD") else {
        std::process::exit(1);
    };
    if password.is_empty() {
        std::process::exit(1);
    }
    let mut stdout = std::io::stdout().lock();
    if writeln!(stdout, "{password}").is_err() || stdout.flush().is_err() {
        std::process::exit(1);
    }
    std::process::exit(0);
}

#[derive(Clone, PartialEq, Eq)]
pub struct SshTargetSpec {
    pub user: Option<String>,
    pub host: String,
    pub port: Option<u16>,
    pub remote_socket: String,
    pub identity_file: Option<String>,
    pub auth_method: SshAuthMethod,
    pub password: Option<String>,
}

impl fmt::Debug for SshTargetSpec {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("SshTargetSpec")
            .field("user", &self.user)
            .field("host", &self.host)
            .field("port", &self.port)
            .field("remote_socket", &self.remote_socket)
            .field("identity_file", &self.identity_file)
            .field("auth_method", &self.auth_method)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .finish()
    }
}

impl SshTargetSpec {
    /// Attaches authentication method and optional transient password to a parsed spec.
    pub fn with_auth(mut self, auth_method: SshAuthMethod, password: Option<String>) -> Self {
        self.auth_method = auth_method;
        if auth_method == SshAuthMethod::Password {
            self.identity_file = None;
            self.password = password.filter(|s| !s.is_empty());
        } else {
            self.password = None;
        }
        self
    }
    /// Returns `user@host` (or `host` when no user was specified).
    pub fn destination(&self) -> String {
        match self.user.as_deref() {
            Some(user) => format!("{user}@{}", self.host),
            None => self.host.clone(),
        }
    }

    /// Returns a compact human-readable label like `user@host:2222`.
    pub fn display_label(&self) -> String {
        let dest = match self.user.as_deref() {
            Some(user) => {
                if self.host.contains(':') {
                    format!("{user}@[{}]", self.host)
                } else {
                    format!("{user}@{}", self.host)
                }
            }
            None => {
                if self.host.contains(':') {
                    format!("[{}]", self.host)
                } else {
                    self.host.clone()
                }
            }
        };
        match self.port {
            Some(port) => format!("{dest}:{port}"),
            None => dest,
        }
    }

    /// Returns a canonical `ssh://` URL including port and non-default socket path.
    pub fn canonical_url(&self) -> String {
        let mut out = String::from("ssh://");
        if let Some(ref user) = self.user {
            out.push_str(user);
            out.push('@');
        }
        if self.host.contains(':') {
            out.push('[');
            out.push_str(&self.host);
            out.push(']');
        } else {
            out.push_str(&self.host);
        }
        if let Some(port) = self.port {
            out.push(':');
            out.push_str(&port.to_string());
        }
        if self.remote_socket != DEFAULT_REMOTE_DOCKER_SOCKET {
            out.push_str(&self.remote_socket);
        }
        out
    }
}

/// Returns true if the endpoint uses the `ssh://` scheme (case-insensitive).
pub fn is_ssh_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    trimmed.len() >= 6 && trimmed[..6].eq_ignore_ascii_case("ssh://")
}

fn has_control_or_whitespace(s: &str) -> bool {
    s.chars().any(|c| c.is_whitespace() || c.is_control())
}

fn validate_remote_socket(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(DEFAULT_REMOTE_DOCKER_SOCKET.to_string());
    }
    if !trimmed.starts_with('/') {
        return Err("Remote Docker socket path must be an absolute Unix path starting with '/'.".to_string());
    }
    if has_control_or_whitespace(trimmed) || trimmed.contains(':') {
        return Err("Remote Docker socket path cannot contain whitespace, control characters, or ':'.".to_string());
    }
    if trimmed == "/" {
        return Err("Remote Docker socket path cannot be '/'.".to_string());
    }
    Ok(trimmed.to_string())
}

/// Parses and strictly validates an `ssh://[user@]host[:port][/socket/path]` URL.
pub fn parse_ssh_url(
    raw: &str,
    identity_file: Option<&str>,
    remote_socket_override: Option<&str>,
) -> Result<SshTargetSpec, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("SSH target URL is empty.".to_string());
    }
    if !is_ssh_url(trimmed) {
        return Err("SSH target URL must start with ssh:// (e.g. ssh://user@host).".to_string());
    }
    if has_control_or_whitespace(trimmed) {
        return Err("SSH target URL cannot contain whitespace or control characters.".to_string());
    }

    let after_scheme = &trimmed[6..];
    if after_scheme.is_empty() {
        return Err("SSH target URL is missing a hostname.".to_string());
    }

    let (authority, url_path) = match after_scheme.find('/') {
        Some(idx) => (&after_scheme[..idx], Some(&after_scheme[idx..])),
        None => (after_scheme, None),
    };

    if authority.is_empty() {
        return Err("SSH target URL is missing a hostname.".to_string());
    }

    let (user, hostport) = match authority.split_once('@') {
        Some((u, hp)) => {
            if hp.contains('@') {
                return Err("SSH target URL contains multiple '@' characters.".to_string());
            }
            if u.is_empty() {
                return Err("SSH username before '@' cannot be empty.".to_string());
            }
            if u.starts_with('-') {
                return Err("SSH username cannot start with '-'.".to_string());
            }
            (Some(u.to_string()), hp)
        }
        None => (None, authority),
    };

    if hostport.is_empty() {
        return Err("SSH target URL is missing a hostname.".to_string());
    }

    let (host, port) = if let Some(rest) = hostport.strip_prefix('[') {
        let Some((addr, after_bracket)) = rest.split_once(']') else {
            return Err("Unclosed '[' in IPv6 SSH hostname.".to_string());
        };
        if addr.is_empty() {
            return Err("IPv6 SSH hostname inside '[]' cannot be empty.".to_string());
        }
        if addr.starts_with('-') {
            return Err("SSH hostname cannot start with '-'.".to_string());
        }
        let port = if after_bracket.is_empty() {
            None
        } else if let Some(port_str) = after_bracket.strip_prefix(':') {
            let p = port_str
                .parse::<u16>()
                .ok()
                .filter(|&p| p >= 1)
                .ok_or_else(|| format!("Invalid SSH port '{port_str}' (must be 1..65535)."))?;
            Some(p)
        } else {
            return Err("Unexpected characters after IPv6 ']' in SSH URL.".to_string());
        };
        (addr.to_string(), port)
    } else if let Some((h, port_str)) = hostport.split_once(':') {
        if port_str.contains(':') {
            return Err("IPv6 addresses in ssh:// URLs must be wrapped in square brackets, e.g. ssh://[::1].".to_string());
        }
        if h.is_empty() {
            return Err("SSH hostname cannot be empty.".to_string());
        }
        if h.starts_with('-') {
            return Err("SSH hostname cannot start with '-'.".to_string());
        }
        let p = port_str
            .parse::<u16>()
            .ok()
            .filter(|&p| p >= 1)
            .ok_or_else(|| format!("Invalid SSH port '{port_str}' (must be 1..65535)."))?;
        (h.to_string(), Some(p))
    } else {
        if hostport.starts_with('-') {
            return Err("SSH hostname cannot start with '-'.".to_string());
        }
        (hostport.to_string(), None)
    };

    let remote_socket = match remote_socket_override.map(str::trim).filter(|s| !s.is_empty()) {
        Some(override_sock) => validate_remote_socket(override_sock)?,
        None => match url_path {
            Some("/") | None => DEFAULT_REMOTE_DOCKER_SOCKET.to_string(),
            Some(path) => validate_remote_socket(path)?,
        },
    };

    let clean_identity = identity_file
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.chars().any(|c| c.is_control()) {
                Err("SSH identity file path cannot contain control characters.".to_string())
            } else {
                Ok(s.to_string())
            }
        })
        .transpose()?;

    Ok(SshTargetSpec {
        user,
        host,
        port,
        remote_socket,
        identity_file: clean_identity,
        auth_method: SshAuthMethod::Key,
        password: None,
    })
}

/// Locates the local OpenSSH client executable.
pub fn find_ssh_binary() -> String {
    #[cfg(target_os = "windows")]
    {
        if let Some(paths) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&paths) {
                let candidate = dir.join("ssh.exe");
                if candidate.is_file() {
                    return candidate.to_string_lossy().into_owned();
                }
            }
        }
        if let Ok(sys_root) = std::env::var("SystemRoot") {
            let candidate = PathBuf::from(sys_root)
                .join("System32")
                .join("OpenSSH")
                .join("ssh.exe");
            if candidate.is_file() {
                return candidate.to_string_lossy().into_owned();
            }
        }
        "ssh.exe".to_string()
    }
    #[cfg(not(target_os = "windows"))]
    {
        if let Some(paths) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&paths) {
                let candidate = dir.join("ssh");
                if candidate.is_file() {
                    return candidate.to_string_lossy().into_owned();
                }
            }
        }
        let default_bin = Path::new("/usr/bin/ssh");
        if default_bin.is_file() {
            return "/usr/bin/ssh".to_string();
        }
        "ssh".to_string()
    }
}

/// Quotes a single argument safely for POSIX `/bin/sh` execution.
pub fn posix_shell_quote(arg: &str) -> String {
    if !arg.is_empty()
        && arg
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "_./:=+-@".contains(c))
    {
        return arg.to_string();
    }
    format!("'{}'", arg.replace('\'', "'\\''"))
}

fn append_common_ssh_flags(args: &mut Vec<String>, spec: &SshTargetSpec) {
    if let Some(port) = spec.port {
        args.push("-p".to_string());
        args.push(port.to_string());
    }
    if spec.auth_method == SshAuthMethod::Key {
        if let Some(ref key) = spec.identity_file {
            args.push("-i".to_string());
            args.push(key.clone());
        }
    }
}

fn append_auth_mode_flags(args: &mut Vec<String>, spec: &SshTargetSpec) {
    match spec.auth_method {
        SshAuthMethod::Key => {
            args.extend(["-o".to_string(), "BatchMode=yes".to_string()]);
        }
        SshAuthMethod::Password => {
            args.extend([
                "-o".to_string(),
                "BatchMode=no".to_string(),
                "-o".to_string(),
                "PubkeyAuthentication=no".to_string(),
                "-o".to_string(),
                "PreferredAuthentications=password,keyboard-interactive".to_string(),
                "-o".to_string(),
                "NumberOfPasswordPrompts=1".to_string(),
                "-o".to_string(),
                "StrictHostKeyChecking=accept-new".to_string(),
            ]);
        }
    }
}

/// Returns the environment variable pairs needed for OpenSSH to invoke Dockyard's
/// self-askpass helper for password authentication.
pub fn ssh_askpass_env_vars(password: &str) -> Result<Vec<(&'static str, String)>, String> {
    if password.is_empty() {
        return Err("SSH password is required for password authentication.".to_string());
    }
    let askpass_exe = askpass_executable()
        .ok_or_else(|| "Dockyard SSH askpass helper executable is unavailable.".to_string())?;
    Ok(vec![
        ("SSH_ASKPASS", askpass_exe.to_string_lossy().into_owned()),
        ("SSH_ASKPASS_REQUIRE", "force".to_string()),
        ("DISPLAY", "dockyard:0".to_string()),
        ("DOCKYARD_SSH_ASKPASS", "1".to_string()),
        ("DOCKYARD_SSH_PASSWORD", password.to_string()),
    ])
}

fn apply_ssh_auth_env(cmd: &mut Command, spec: &SshTargetSpec) -> Result<(), String> {
    if spec.auth_method != SshAuthMethod::Password {
        return Ok(());
    }
    let pwd = spec
        .password
        .as_deref()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "SSH password is required for password authentication.".to_string())?;
    for (key, val) in ssh_askpass_env_vars(pwd)? {
        cmd.env(key, val);
    }
    Ok(())
}

/// Builds OpenSSH CLI arguments for a persistent `-L` StreamLocal tunnel.
pub fn build_ssh_tunnel_args(spec: &SshTargetSpec, local_port: u16) -> Vec<String> {
    let mut args = vec!["-N".to_string(), "-T".to_string()];
    append_auth_mode_flags(&mut args, spec);
    args.extend([
        "-o".to_string(),
        "ExitOnForwardFailure=yes".to_string(),
        "-o".to_string(),
        "ConnectTimeout=10".to_string(),
        "-o".to_string(),
        "ServerAliveInterval=15".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
        "-L".to_string(),
        format!("127.0.0.1:{local_port}:{}", spec.remote_socket),
    ]);
    append_common_ssh_flags(&mut args, spec);
    args.push("--".to_string());
    args.push(spec.destination());
    args
}

/// Builds OpenSSH CLI arguments for a single `docker system dial-stdio` fallback stream.
pub fn build_ssh_dial_stdio_args(spec: &SshTargetSpec) -> Vec<String> {
    let mut args = vec!["-T".to_string()];
    append_auth_mode_flags(&mut args, spec);
    args.extend(["-o".to_string(), "ConnectTimeout=10".to_string()]);
    append_common_ssh_flags(&mut args, spec);
    args.push("--".to_string());
    args.push(spec.destination());
    let remote_cmd = if spec.remote_socket == DEFAULT_REMOTE_DOCKER_SOCKET {
        "docker system dial-stdio".to_string()
    } else {
        let host_arg = posix_shell_quote(&format!("unix://{}", spec.remote_socket));
        format!("docker -H {host_arg} system dial-stdio")
    };
    args.push(remote_cmd);
    args
}

/// Builds OpenSSH CLI arguments for running a non-interactive remote shell command.
pub fn build_ssh_exec_args(spec: &SshTargetSpec, remote_cmd: &str) -> Vec<String> {
    let mut args = vec!["-T".to_string()];
    append_auth_mode_flags(&mut args, spec);
    args.extend([
        "-o".to_string(),
        "ConnectTimeout=15".to_string(),
        "-o".to_string(),
        "ServerAliveInterval=15".to_string(),
        "-o".to_string(),
        "ServerAliveCountMax=3".to_string(),
    ]);
    append_common_ssh_flags(&mut args, spec);
    args.push("--".to_string());
    args.push(spec.destination());
    args.push(remote_cmd.to_string());
    args
}

/// Builds a non-interactive Tokio SSH command configured with Dockyard's askpass / key flags.
pub fn build_ssh_exec_command(spec: &SshTargetSpec, remote_cmd: &str) -> Result<Command, String> {
    let ssh_bin = find_ssh_binary();
    let args = build_ssh_exec_args(spec, remote_cmd);
    let mut cmd = hidden_command(&ssh_bin);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_ssh_auth_env(&mut cmd, spec)?;
    Ok(cmd)
}

/// Builds OpenSSH CLI arguments for an interactive shell session (used by Host Terminal).
pub fn build_ssh_interactive_args(spec: &SshTargetSpec, cwd: Option<&str>) -> Vec<String> {
    let mut args = Vec::new();
    if spec.auth_method == SshAuthMethod::Password {
        args.extend([
            "-o".to_string(),
            "PubkeyAuthentication=no".to_string(),
            "-o".to_string(),
            "PreferredAuthentications=password,keyboard-interactive".to_string(),
        ]);
    }
    append_common_ssh_flags(&mut args, spec);
    if let Some(dir) = cwd.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("-t".to_string());
        args.push("--".to_string());
        args.push(spec.destination());
        args.push(format!(
            "cd {} && exec \"${{SHELL:-sh}}\" -l",
            posix_shell_quote(dir)
        ));
    } else {
        args.push("--".to_string());
        args.push(spec.destination());
    }
    args
}

/// Returns true if SSH stderr indicates `AllowTcpForwarding` / `AllowStreamLocalForwarding` is disabled.
pub fn is_forwarding_prohibited(stderr: &str) -> bool {
    let lower = stderr.to_lowercase();
    lower.contains("administratively prohibited")
        || lower.contains("forwarding failed")
        || lower.contains("port forwarding is disabled")
}

/// Maps raw SSH / Docker tunnel failures to clear troubleshooting guidance.
pub fn ssh_error_hint(spec: &SshTargetSpec, raw_error: &str, ssh_connected: bool) -> String {
    let lower = raw_error.to_lowercase();
    if lower.contains("host key verification failed")
        || lower.contains("remote host identification has changed")
    {
        return format!(
            "Host key not yet trusted. Run `ssh {}` once (or open an SSH Host Terminal in Dockyard) to verify and save the host fingerprint.",
            spec.destination()
        );
    }
    if !ssh_connected && lower.contains("permission denied") {
        if spec.auth_method == SshAuthMethod::Password {
            return "SSH password authentication failed. Verify your username and password, and ensure `PasswordAuthentication yes` is enabled in sshd_config on the server.".to_string();
        }
        return "SSH authentication failed. Ensure your public key is authorized on the server, ssh-agent is running, or select the right IdentityFile in Settings.".to_string();
    }
    if lower.contains("could not resolve hostname")
        || lower.contains("name or service not known")
        || lower.contains("connection refused")
        || lower.contains("no route to host")
        || lower.contains("timed out")
    {
        return format!(
            "Could not reach SSH server at {}. Verify the hostname/alias, SSH port, VPN/firewall rules, and that sshd is running.",
            spec.display_label()
        );
    }
    if ssh_connected
        || lower.contains("open failed")
        || lower.contains("no such file")
        || lower.contains("docker.sock")
    {
        return format!(
            "SSH connected, but remote Docker socket {} could not be accessed. Ensure Docker is running on the VPS and your SSH user is in the `docker` group (sudo usermod -aG docker $USER).",
            spec.remote_socket
        );
    }
    if lower.contains("failed to spawn")
        || lower.contains("program not found")
        || lower.contains("cannot find the file")
    {
        return "OpenSSH client (`ssh`) was not found. Install the OpenSSH Client and ensure it is in your PATH.".to_string();
    }
    format!(
        "Verify SSH key authentication and that Docker is running on {} ({}).",
        spec.display_label(),
        spec.remote_socket
    )
}

fn strip_ssh_comment(line: &str) -> &str {
    let mut in_quotes = false;
    for (idx, ch) in line.char_indices() {
        match ch {
            '"' => in_quotes = !in_quotes,
            '#' if !in_quotes => return &line[..idx],
            _ => {}
        }
    }
    line
}

fn split_ssh_directive(line: &str) -> Option<(&str, &str)> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let eq_pos = trimmed.find('=');
    let ws_pos = trimmed.find(char::is_whitespace);
    let split_idx = match (eq_pos, ws_pos) {
        (Some(e), Some(w)) => e.min(w),
        (Some(e), None) => e,
        (None, Some(w)) => w,
        (None, None) => return None,
    };
    let key = trimmed[..split_idx].trim();
    let mut rest = trimmed[split_idx + 1..].trim();
    if let Some(after_eq) = rest.strip_prefix('=') {
        rest = after_eq.trim();
    }
    if key.is_empty() || rest.is_empty() {
        None
    } else {
        Some((key, rest))
    }
}

fn unquote_ssh_value(val: &str) -> String {
    let trimmed = val.trim();
    if trimmed.len() >= 2 && trimmed.starts_with('"') && trimmed.ends_with('"') {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        trimmed.to_string()
    }
}

/// Parses `~/.ssh/config` content into concrete (non-wildcard) host entries.
pub fn parse_ssh_config_str(content: &str) -> Vec<SshConfigHostInfo> {
    struct Block {
        aliases: Vec<String>,
        host_name: Option<String>,
        user: Option<String>,
        port: Option<u16>,
        identity_file: Option<String>,
    }

    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;

    for raw_line in content.lines() {
        let cleaned = strip_ssh_comment(raw_line).trim();
        if cleaned.is_empty() {
            continue;
        }
        let Some((key, val)) = split_ssh_directive(cleaned) else {
            continue;
        };
        if key.eq_ignore_ascii_case("host") {
            if let Some(prev) = current.take() {
                blocks.push(prev);
            }
            let aliases: Vec<String> = val
                .split_whitespace()
                .map(unquote_ssh_value)
                .filter(|pat| {
                    !pat.is_empty()
                        && !pat.contains('*')
                        && !pat.contains('?')
                        && !pat.starts_with('!')
                        && !pat.starts_with('-')
                })
                .collect();
            current = Some(Block {
                aliases,
                host_name: None,
                user: None,
                port: None,
                identity_file: None,
            });
            continue;
        }

        if key.eq_ignore_ascii_case("match") {
            if let Some(prev) = current.take() {
                blocks.push(prev);
            }
            continue;
        }

        let Some(ref mut blk) = current else {
            continue;
        };

        let value = unquote_ssh_value(val);
        if key.eq_ignore_ascii_case("hostname") && blk.host_name.is_none() {
            blk.host_name = Some(value);
        } else if key.eq_ignore_ascii_case("user") && blk.user.is_none() {
            blk.user = Some(value);
        } else if key.eq_ignore_ascii_case("port") && blk.port.is_none() {
            if let Ok(p) = value.parse::<u16>() {
                if p >= 1 {
                    blk.port = Some(p);
                }
            }
        } else if key.eq_ignore_ascii_case("identityfile") && blk.identity_file.is_none() {
            blk.identity_file = Some(value);
        }
    }
    if let Some(last) = current {
        blocks.push(last);
    }

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for blk in blocks {
        for alias in blk.aliases {
            if seen.insert(alias.clone()) {
                out.push(SshConfigHostInfo {
                    alias,
                    host_name: blk.host_name.clone(),
                    user: blk.user.clone(),
                    port: blk.port,
                    identity_file: blk.identity_file.clone(),
                });
            }
        }
    }
    out
}

pub fn user_ssh_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    let home = std::env::var("USERPROFILE").ok();
    #[cfg(not(target_os = "windows"))]
    let home = std::env::var("HOME").ok();

    home.map(|h| PathBuf::from(h.trim()).join(".ssh"))
}

/// Discovers configured SSH host aliases from the user's `~/.ssh/config`.
pub fn list_ssh_config_hosts() -> Vec<SshConfigHostInfo> {
    let Some(ssh_dir) = user_ssh_dir() else {
        return Vec::new();
    };
    let config_path = ssh_dir.join("config");
    let Ok(content) = std::fs::read_to_string(config_path) else {
        return Vec::new();
    };
    parse_ssh_config_str(&content)
}

pub struct SshDockerBridge {
    pub spec: SshTargetSpec,
    port: u16,
    shutdown_tx: watch::Sender<bool>,
    tunnel_child: Arc<Mutex<Option<Child>>>,
    stderr_buf: Arc<Mutex<String>>,
}

impl SshDockerBridge {
    fn pick_ephemeral_port() -> Result<u16, String> {
        let listener = StdTcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
            .map_err(|e| format!("Failed to allocate local tunnel port: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to inspect allocated port: {e}"))?
            .port();
        drop(listener);
        Ok(port)
    }

    async fn try_start_tunnel_once(
        spec: &SshTargetSpec,
        local_port: u16,
        timeout_ms: u64,
    ) -> Result<Self, String> {
        let ssh_bin = find_ssh_binary();
        let args = build_ssh_tunnel_args(spec, local_port);
        let mut cmd = hidden_command(&ssh_bin);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        apply_ssh_auth_env(&mut cmd, spec)?;

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to spawn {ssh_bin}: {e}"))?;

        let stderr_buf = Arc::new(Mutex::new(String::new()));
        if let Some(mut stderr) = child.stderr.take() {
            let buf_clone = stderr_buf.clone();
            tokio::spawn(async move {
                let mut chunk = [0u8; 1024];
                loop {
                    match stderr.read(&mut chunk).await {
                        Ok(0) | Err(_) => break,
                        Ok(n) => {
                            let text = String::from_utf8_lossy(&chunk[..n]);
                            let mut guard = buf_clone.lock().await;
                            if guard.len() < MAX_STDERR_BYTES {
                                let remaining = MAX_STDERR_BYTES - guard.len();
                                let slice: String = text.chars().take(remaining).collect();
                                guard.push_str(&slice);
                            }
                        }
                    }
                }
            });
        }

        let deadline = tokio::time::Instant::now() + Duration::from_millis(timeout_ms);
        loop {
            match child.try_wait() {
                Ok(Some(status)) => {
                    sleep(Duration::from_millis(50)).await;
                    let captured = stderr_buf.lock().await.trim().to_string();
                    let msg = if captured.is_empty() {
                        format!(
                            "SSH tunnel exited with status {}.",
                            status.code().map_or_else(|| "signal".to_string(), |c| c.to_string())
                        )
                    } else {
                        captured
                    };
                    return Err(msg);
                }
                Ok(None) => {}
                Err(e) => {
                    let _ = child.kill().await;
                    let _ = child.wait().await;
                    return Err(format!("Failed checking SSH process status: {e}"));
                }
            }

            if let Ok(Ok(stream)) = timeout(
                Duration::from_millis(200),
                TcpStream::connect(("127.0.0.1", local_port)),
            )
            .await
            {
                drop(stream);
                let (shutdown_tx, _) = watch::channel(false);
                return Ok(Self {
                    spec: spec.clone(),
                    port: local_port,
                    shutdown_tx,
                    tunnel_child: Arc::new(Mutex::new(Some(child))),
                    stderr_buf,
                });
            }

            if tokio::time::Instant::now() >= deadline {
                let _ = child.kill().await;
                let _ = child.wait().await;
                let captured = stderr_buf.lock().await.trim().to_string();
                let msg = if captured.is_empty() {
                    format!(
                        "Timed out after {}s establishing SSH tunnel to {}.",
                        timeout_ms.div_ceil(1000),
                        spec.display_label()
                    )
                } else {
                    captured
                };
                return Err(msg);
            }

            sleep(Duration::from_millis(120)).await;
        }
    }

    /// Starts a persistent multiplexed `ssh -N -L` tunnel to the remote Docker socket.
    pub async fn start_tunnel(spec: SshTargetSpec, timeout_ms: u64) -> Result<Self, String> {
        let mut last_err = String::new();
        for attempt in 0..3 {
            let local_port = Self::pick_ephemeral_port()?;
            match Self::try_start_tunnel_once(&spec, local_port, timeout_ms).await {
                Ok(bridge) => return Ok(bridge),
                Err(err) => {
                    let lower = err.to_lowercase();
                    let port_race = lower.contains("address already in use")
                        || lower.contains("cannot listen to port");
                    last_err = err;
                    if !port_race || attempt == 2 {
                        break;
                    }
                }
            }
        }
        Err(last_err)
    }

    /// Starts a local TCP listener that relays each connection through `ssh ... docker system dial-stdio`.
    pub async fn start_dial_stdio_fallback(spec: SshTargetSpec) -> Result<Self, String> {
        if spec.auth_method == SshAuthMethod::Password {
            if spec.password.as_deref().unwrap_or("").is_empty() {
                return Err("SSH password is required for password authentication.".to_string());
            }
            if askpass_executable().is_none() {
                return Err("Dockyard SSH askpass helper executable is unavailable.".to_string());
            }
        }
        let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
            .await
            .map_err(|e| format!("Failed to bind SSH dial-stdio listener: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read SSH relay local addr: {e}"))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let sem = Arc::new(Semaphore::new(16));
        let spec_clone = spec.clone();
        let ssh_bin = find_ssh_binary();
        let stderr_buf = Arc::new(Mutex::new(String::new()));
        let stderr_buf_clone = stderr_buf.clone();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        let Ok((mut socket, _)) = accepted else {
                            break;
                        };
                        let Ok(permit) = sem.clone().acquire_owned().await else {
                            break;
                        };
                        let spec_inner = spec_clone.clone();
                        let bin_inner = ssh_bin.clone();
                        let err_buf = stderr_buf_clone.clone();
                        let mut rx = shutdown_rx.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            let args = build_ssh_dial_stdio_args(&spec_inner);
                            let mut cmd = hidden_command(&bin_inner);
                            cmd.args(&args)
                                .stdin(Stdio::piped())
                                .stdout(Stdio::piped())
                                .stderr(Stdio::piped())
                                .kill_on_drop(true);
                            if apply_ssh_auth_env(&mut cmd, &spec_inner).is_err() {
                                let _ = socket.shutdown().await;
                                return;
                            }

                            let Ok(mut child) = cmd.spawn() else {
                                let _ = socket.shutdown().await;
                                return;
                            };

                            if let Some(mut child_stderr) = child.stderr.take() {
                                let err_inner = err_buf.clone();
                                tokio::spawn(async move {
                                    let mut tmp = [0u8; 512];
                                    if let Ok(n) = child_stderr.read(&mut tmp).await {
                                        if n > 0 {
                                            let text = String::from_utf8_lossy(&tmp[..n]).into_owned();
                                            *err_inner.lock().await = text;
                                        }
                                    }
                                });
                            }

                            let Some(mut child_stdin) = child.stdin.take() else {
                                let _ = child.kill().await;
                                let _ = child.wait().await;
                                return;
                            };
                            let Some(mut child_stdout) = child.stdout.take() else {
                                let _ = child.kill().await;
                                let _ = child.wait().await;
                                return;
                            };

                            let (mut sock_read, mut sock_write) = socket.split();
                            let to_child = async {
                                let _ = io::copy(&mut sock_read, &mut child_stdin).await;
                                let _ = child_stdin.shutdown().await;
                                drop(child_stdin);
                            };
                            let from_child = async {
                                let _ = io::copy(&mut child_stdout, &mut sock_write).await;
                                let _ = sock_write.shutdown().await;
                            };

                            tokio::pin!(to_child);
                            tokio::pin!(from_child);

                            tokio::select! {
                                _ = rx.changed() => {}
                                _ = async {
                                    tokio::select! {
                                        _ = &mut to_child => {
                                            let _ = timeout(Duration::from_secs(1), &mut from_child).await;
                                        }
                                        _ = &mut from_child => {}
                                    }
                                } => {}
                            }

                            let _ = child.kill().await;
                            let _ = child.wait().await;
                        });
                    }
                }
            }
        });

        Ok(Self {
            spec,
            port,
            shutdown_tx,
            tunnel_child: Arc::new(Mutex::new(None)),
            stderr_buf,
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub async fn recent_stderr(&self) -> String {
        self.stderr_buf.lock().await.clone()
    }

    pub async fn close(&self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(mut child) = self.tunnel_child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }
}

async fn ping_bridged_docker(bridge: &SshDockerBridge) -> Result<Docker, String> {
    let url = format!("http://127.0.0.1:{}", bridge.port());
    let client = Docker::connect_with_http(&url, 120, API_DEFAULT_VERSION)
        .map_err(|e| format!("Failed to initialize Docker HTTP client: {e}"))?;
    let mut last_err = String::from("Docker daemon did not respond to ping");
    for attempt in 0..2 {
        match timeout(Duration::from_secs(5), client.ping()).await {
            Ok(Ok(_)) => return Ok(client),
            Ok(Err(e)) => last_err = e.to_string(),
            Err(_) => last_err = "Docker Engine ping timed out over SSH tunnel.".to_string(),
        }
        if attempt == 0 {
            sleep(Duration::from_millis(300)).await;
        }
    }
    Err(last_err)
}

/// Tests an SSH target configuration without interrupting the active Docker connection.
pub async fn test_ssh_target(req: &SshTargetTestRequest) -> SshTargetTestResult {
    let parsed = match parse_ssh_url(
        &req.url,
        req.identity_file.as_deref(),
        req.remote_socket.as_deref(),
    ) {
        Ok(s) => s,
        Err(err) => {
            return SshTargetTestResult {
                ok: false,
                server_version: None,
                os: None,
                architecture: None,
                resolved_endpoint: None,
                error: Some(err),
                hint: Some("Use ssh://[user@]host[:port][/var/run/docker.sock] format.".to_string()),
            };
        }
    };

    let resolved_password = if req.auth_method == SshAuthMethod::Password {
        req.password
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| req.target_id.as_deref().and_then(ssh_secrets::get_password))
    } else {
        None
    };

    if req.auth_method == SshAuthMethod::Password && resolved_password.is_none() {
        return SshTargetTestResult {
            ok: false,
            server_version: None,
            os: None,
            architecture: None,
            resolved_endpoint: Some(parsed.canonical_url()),
            error: Some("Password is required for password authentication.".to_string()),
            hint: Some("Enter the SSH password and try again.".to_string()),
        };
    }

    let spec = parsed.with_auth(req.auth_method, resolved_password);

    let mut bridge = match SshDockerBridge::start_tunnel(spec.clone(), 12000).await {
        Ok(b) => b,
        Err(err) => {
            let hint = ssh_error_hint(&spec, &err, false);
            return SshTargetTestResult {
                ok: false,
                server_version: None,
                os: None,
                architecture: None,
                resolved_endpoint: Some(spec.canonical_url()),
                error: Some(err),
                hint: Some(hint),
            };
        }
    };

    let mut ping_res = ping_bridged_docker(&bridge).await;
    if ping_res.is_err() {
        let stderr = bridge.recent_stderr().await;
        if is_forwarding_prohibited(&stderr) {
            bridge.close().await;
            match SshDockerBridge::start_dial_stdio_fallback(spec.clone()).await {
                Ok(fallback) => {
                    bridge = fallback;
                    ping_res = ping_bridged_docker(&bridge).await;
                }
                Err(fallback_err) => {
                    let hint = ssh_error_hint(&spec, &fallback_err, true);
                    return SshTargetTestResult {
                        ok: false,
                        server_version: None,
                        os: None,
                        architecture: None,
                        resolved_endpoint: Some(spec.canonical_url()),
                        error: Some(fallback_err),
                        hint: Some(hint),
                    };
                }
            }
        }
    }

    match ping_res {
        Ok(client) => {
            let version = client.version().await.ok();
            let info = client.info().await.ok();
            let server_version = version
                .as_ref()
                .and_then(|v| v.version.clone())
                .or_else(|| info.as_ref().and_then(|i| i.server_version.clone()));
            let os = info
                .as_ref()
                .and_then(|i| i.operating_system.clone())
                .or_else(|| version.as_ref().and_then(|v| v.os.clone()));
            let architecture = info
                .as_ref()
                .and_then(|i| i.architecture.clone())
                .or_else(|| version.as_ref().and_then(|v| v.arch.clone()));
            bridge.close().await;
            SshTargetTestResult {
                ok: true,
                server_version,
                os,
                architecture,
                resolved_endpoint: Some(spec.canonical_url()),
                error: None,
                hint: None,
            }
        }
        Err(err) => {
            let stderr = bridge.recent_stderr().await;
            bridge.close().await;
            let combined = if stderr.trim().is_empty() {
                err
            } else {
                format!("{err} ({})", stderr.trim())
            };
            let hint = ssh_error_hint(&spec, &combined, true);
            SshTargetTestResult {
                ok: false,
                server_version: None,
                os: None,
                architecture: None,
                resolved_endpoint: Some(spec.canonical_url()),
                error: Some(combined),
                hint: Some(hint),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_valid_ssh_urls() {
        let basic = parse_ssh_url("ssh://deploy@vps.example.com", None, None).unwrap();
        assert_eq!(basic.user.as_deref(), Some("deploy"));
        assert_eq!(basic.host, "vps.example.com");
        assert_eq!(basic.port, None);
        assert_eq!(basic.remote_socket, "/var/run/docker.sock");
        assert_eq!(basic.canonical_url(), "ssh://deploy@vps.example.com");

        let with_port_and_sock = parse_ssh_url(
            "ssh://root@192.168.10.5:2222/run/user/1000/docker.sock",
            Some("  ~/.ssh/id_ed25519  "),
            None,
        )
        .unwrap();
        assert_eq!(with_port_and_sock.port, Some(2222));
        assert_eq!(
            with_port_and_sock.remote_socket,
            "/run/user/1000/docker.sock"
        );
        assert_eq!(
            with_port_and_sock.identity_file.as_deref(),
            Some("~/.ssh/id_ed25519")
        );
        assert_eq!(
            with_port_and_sock.canonical_url(),
            "ssh://root@192.168.10.5:2222/run/user/1000/docker.sock"
        );

        let ipv6 = parse_ssh_url("ssh://ops@[2001:db8::1]:2200", None, Some("/var/run/podman.sock"))
            .unwrap();
        assert_eq!(ipv6.host, "2001:db8::1");
        assert_eq!(ipv6.port, Some(2200));
        assert_eq!(ipv6.remote_socket, "/var/run/podman.sock");
        assert_eq!(ipv6.display_label(), "ops@[2001:db8::1]:2200");
        assert_eq!(ipv6.canonical_url(), "ssh://ops@[2001:db8::1]:2200/var/run/podman.sock");
    }

    #[test]
    fn rejects_invalid_or_option_injecting_ssh_urls() {
        for bad in [
            "",
            "tcp://1.2.3.4:2375",
            "ssh://",
            "ssh://@host",
            "ssh://a@b@host",
            "ssh://-oProxyCommand=calc@host",
            "ssh://-oProxyCommand=calc",
            "ssh://user@host name",
            "ssh://user@host:0",
            "ssh://user@host:99999",
            "ssh://user@host:abc",
            "ssh://[::1",
            "ssh://[]",
            "ssh://user@host/bad:sock",
        ] {
            assert!(
                parse_ssh_url(bad, None, None).is_err(),
                "expected '{bad}' to be rejected"
            );
        }
        assert!(parse_ssh_url("ssh://user@host", None, Some("relative/sock")).is_err());
    }

    #[test]
    fn builds_tunnel_dial_stdio_and_interactive_args() {
        let spec = parse_ssh_url(
            "ssh://deploy@prod.example.com:2222/run/user/1000/docker.sock",
            Some("/home/me/.ssh/prod_key"),
            None,
        )
        .unwrap();

        let tunnel = build_ssh_tunnel_args(&spec, 51234);
        assert!(tunnel.windows(2).any(|w| w == ["-L", "127.0.0.1:51234:/run/user/1000/docker.sock"]));
        assert!(tunnel.windows(2).any(|w| w == ["-p", "2222"]));
        assert!(tunnel.windows(2).any(|w| w == ["-i", "/home/me/.ssh/prod_key"]));
        assert_eq!(
            &tunnel[tunnel.len() - 2..],
            ["--", "deploy@prod.example.com"]
        );

        let dial = build_ssh_dial_stdio_args(&spec);
        assert_eq!(dial[dial.len() - 3], "--");
        assert_eq!(dial[dial.len() - 2], "deploy@prod.example.com");
        assert_eq!(
            dial[dial.len() - 1],
            "docker -H unix:///run/user/1000/docker.sock system dial-stdio"
        );

        let interactive = build_ssh_interactive_args(&spec, Some("/opt/my app"));
        assert!(interactive.contains(&"-t".to_string()));
        assert_eq!(interactive[interactive.len() - 2], "deploy@prod.example.com");
        assert!(interactive[interactive.len() - 1].contains("cd '/opt/my app'"));
    }

    #[test]
    fn parses_ssh_config_ignoring_wildcards_and_comments() {
        let cfg = r#"
# Global defaults
Host *
    ServerAliveInterval 60

Host prod-vps prod.internal
    HostName 203.0.113.10 # production IP
    User deploy
    Port 2222
    IdentityFile "~/.ssh/id_prod"

Host staging-*.internal !staging-bad
    HostName 10.0.0.2

Host staging
    HostName=10.0.0.3
    User=ubuntu
"#;
        let hosts = parse_ssh_config_str(cfg);
        assert_eq!(hosts.len(), 3);
        assert_eq!(hosts[0].alias, "prod-vps");
        assert_eq!(hosts[0].host_name.as_deref(), Some("203.0.113.10"));
        assert_eq!(hosts[0].user.as_deref(), Some("deploy"));
        assert_eq!(hosts[0].port, Some(2222));
        assert_eq!(hosts[0].identity_file.as_deref(), Some("~/.ssh/id_prod"));
        assert_eq!(hosts[1].alias, "prod.internal");
        assert_eq!(hosts[2].alias, "staging");
        assert_eq!(hosts[2].host_name.as_deref(), Some("10.0.0.3"));
        assert_eq!(hosts[2].user.as_deref(), Some("ubuntu"));
    }

    #[test]
    fn generates_actionable_ssh_error_hints() {
        let spec = parse_ssh_url("ssh://deploy@vps.test", None, None).unwrap();
        assert!(
            ssh_error_hint(&spec, "Host key verification failed.", false)
                .contains("ssh deploy@vps.test")
        );
        assert!(
            ssh_error_hint(&spec, "Permission denied (publickey).", false)
                .contains("ssh-agent")
        );
        assert!(
            ssh_error_hint(&spec, "Permission denied connecting to docker.sock", true)
                .contains("usermod -aG docker")
        );
        assert!(is_forwarding_prohibited("channel 2: open failed: administratively prohibited: open failed"));

        let pw_spec = spec.clone().with_auth(SshAuthMethod::Password, Some("secret".into()));
        assert!(
            ssh_error_hint(&pw_spec, "Permission denied, please try again.", false)
                .contains("PasswordAuthentication")
        );
    }

    #[test]
    fn builds_password_auth_args_and_redacts_debug_secret() {
        let spec = parse_ssh_url(
            "ssh://deploy@vps.example.com:2222",
            Some("/keys/ignored"),
            None,
        )
        .unwrap()
        .with_auth(SshAuthMethod::Password, Some("super-secret-pw".into()));

        assert_eq!(spec.identity_file, None);
        let debug_str = format!("{spec:?}");
        assert!(!debug_str.contains("super-secret-pw"));
        assert!(debug_str.contains("<redacted>"));

        let tunnel = build_ssh_tunnel_args(&spec, 54321);
        assert!(tunnel.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "PubkeyAuthentication=no"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "PreferredAuthentications=password,keyboard-interactive"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "NumberOfPasswordPrompts=1"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "StrictHostKeyChecking=accept-new"]));
        assert!(!tunnel.contains(&"-i".to_string()));

        let dial = build_ssh_dial_stdio_args(&spec);
        assert!(dial.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(!dial.contains(&"-i".to_string()));

        let interactive = build_ssh_interactive_args(&spec, None);
        assert!(interactive.windows(2).any(|w| w == ["-o", "PubkeyAuthentication=no"]));
        assert!(!interactive.contains(&"-i".to_string()));

        assert!(should_reject_askpass_prompt("Are you sure you want to continue connecting (yes/no/[fingerprint])?"));
        assert!(!should_reject_askpass_prompt("deploy@vps.example.com's password:"));
    }

    #[test]
    fn builds_non_interactive_ssh_exec_args() {
        let key_spec = parse_ssh_url(
            "ssh://deploy@vps.example.com:2222",
            Some("/home/me/.ssh/id_ed25519"),
            None,
        )
        .unwrap();
        let key_args = build_ssh_exec_args(&key_spec, "sh -c 'id -u'");
        assert!(key_args.contains(&"-T".to_string()));
        assert!(key_args.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));
        assert!(key_args.windows(2).any(|w| w == ["-p", "2222"]));
        assert!(key_args.windows(2).any(|w| w == ["-i", "/home/me/.ssh/id_ed25519"]));
        assert_eq!(
            &key_args[key_args.len() - 3..],
            ["--", "deploy@vps.example.com", "sh -c 'id -u'"]
        );

        let pw_spec = key_spec.with_auth(SshAuthMethod::Password, Some("pw".into()));
        let pw_args = build_ssh_exec_args(&pw_spec, "uname -a");
        assert!(pw_args.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(pw_args.windows(2).any(|w| w == ["-o", "PubkeyAuthentication=no"]));
        assert!(!pw_args.contains(&"-i".to_string()));
        assert_eq!(
            &pw_args[pw_args.len() - 3..],
            ["--", "deploy@vps.example.com", "uname -a"]
        );
    }
}
