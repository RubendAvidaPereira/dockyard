use base64::Engine as _;
use bollard::Docker;
use std::collections::HashSet;
use std::fmt;
use std::io::Write as _;
use std::net::{SocketAddr, TcpListener as StdTcpListener};
use std::path::{Path, PathBuf};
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
use crate::infrastructure::docker_client::connect_pooled_http;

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

/// Returns the askpass executable path formatted safely for OpenSSH.
/// On Windows, paths containing whitespace are converted to their 8.3 short path
/// when available so older OpenSSH builds do not split them in `CreateProcessW`.
pub fn askpass_executable_for_ssh() -> Option<String> {
    let exe = askpass_executable()?;
    let raw = exe.to_string_lossy().into_owned();
    #[cfg(target_os = "windows")]
    {
        if raw.chars().any(|c| c.is_whitespace()) {
            use std::os::windows::ffi::OsStrExt;
            use windows_sys::Win32::Storage::FileSystem::GetShortPathNameW;

            let wide: Vec<u16> = exe
                .as_os_str()
                .encode_wide()
                .chain(std::iter::once(0))
                .collect();
            let mut buf = vec![0u16; wide.len().max(260)];
            let len = unsafe { GetShortPathNameW(wide.as_ptr(), buf.as_mut_ptr(), buf.len() as u32) };
            if len > 0 {
                let len_usize = len as usize;
                let final_buf = if len_usize >= buf.len() {
                    let mut larger = vec![0u16; len_usize + 1];
                    let len2 = unsafe {
                        GetShortPathNameW(wide.as_ptr(), larger.as_mut_ptr(), larger.len() as u32)
                    };
                    if len2 > 0 && (len2 as usize) < larger.len() {
                        larger.truncate(len2 as usize);
                        Some(larger)
                    } else {
                        None
                    }
                } else {
                    buf.truncate(len_usize);
                    Some(buf)
                };
                if let Some(short_wide) = final_buf {
                    let short = String::from_utf16_lossy(&short_wide);
                    if !short.is_empty() {
                        return Some(short);
                    }
                }
            }
        }
    }
    Some(raw)
}

/// Trims whitespace and strips matching surrounding single or double quotes from an identity file path.
pub fn normalize_identity_file_path(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].trim().to_string()
    } else {
        trimmed.to_string()
    }
}

/// Returns true if an OpenSSH askpass prompt is asking to trust a host key instead of a password.
pub fn should_reject_askpass_prompt(prompt: &str) -> bool {
    let lower = prompt.to_lowercase();
    lower.contains("continue connecting")
        || lower.contains("yes/no")
        || lower.contains("authenticity of host")
        || lower.contains("fingerprint")
}

/// Returns true if an OpenSSH askpass prompt is asking to unlock a private key passphrase.
pub fn is_passphrase_prompt(prompt: &str) -> bool {
    if should_reject_askpass_prompt(prompt) {
        return false;
    }
    let lower = prompt.to_lowercase();
    lower.contains("passphrase") || lower.contains("enter pin for")
}

/// Runs in askpass mode when `DOCKYARD_SSH_ASKPASS` is set in the environment,
/// printing `DOCKYARD_SSH_PASSWORD` or `DOCKYARD_SSH_PASSPHRASE` to stdout and exiting immediately.
pub fn run_askpass_helper() -> ! {
    let mode = std::env::var("DOCKYARD_SSH_ASKPASS_MODE")
        .unwrap_or_else(|_| "password".to_string());
    let joined = std::env::args().skip(1).collect::<Vec<_>>().join(" ");
    let prompt = (!joined.trim().is_empty()).then_some(joined);

    let secret = if mode.eq_ignore_ascii_case("passphrase") {
        if let Some(ref p) = prompt {
            if !is_passphrase_prompt(p) {
                std::process::exit(1);
            }
        }
        std::env::var("DOCKYARD_SSH_PASSPHRASE")
    } else {
        if let Some(ref p) = prompt {
            if should_reject_askpass_prompt(p) || is_passphrase_prompt(p) {
                std::process::exit(1);
            }
        }
        std::env::var("DOCKYARD_SSH_PASSWORD")
    };

    let Ok(secret) = secret else {
        std::process::exit(1);
    };
    if secret.is_empty() {
        std::process::exit(1);
    }
    let mut stdout = std::io::stdout().lock();
    if writeln!(stdout, "{secret}").is_err() || stdout.flush().is_err() {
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
    pub key_passphrase: Option<String>,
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
            .field(
                "key_passphrase",
                &self.key_passphrase.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

impl SshTargetSpec {
    /// Attaches authentication method and optional transient secret (password or key passphrase) to a parsed spec.
    pub fn with_auth(mut self, auth_method: SshAuthMethod, secret: Option<String>) -> Self {
        self.auth_method = auth_method;
        if auth_method == SshAuthMethod::Password {
            self.identity_file = None;
            self.key_passphrase = None;
            self.password = secret.filter(|s| !s.is_empty());
        } else {
            self.password = None;
            self.key_passphrase = secret.filter(|s| !s.is_empty());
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
        .map(normalize_identity_file_path)
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s.chars().any(|c| c.is_control()) {
                Err("SSH identity file path cannot contain control characters.".to_string())
            } else {
                Ok(s)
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
        key_passphrase: None,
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
            args.push("-o".to_string());
            args.push("IdentitiesOnly=yes".to_string());
        }
    }
}

fn append_auth_mode_flags(args: &mut Vec<String>, spec: &SshTargetSpec) {
    match spec.auth_method {
        SshAuthMethod::Key => {
            if spec
                .key_passphrase
                .as_deref()
                .is_some_and(|s| !s.is_empty())
            {
                args.extend([
                    "-o".to_string(),
                    "BatchMode=no".to_string(),
                    "-o".to_string(),
                    "PreferredAuthentications=publickey".to_string(),
                    "-o".to_string(),
                    "PasswordAuthentication=no".to_string(),
                    "-o".to_string(),
                    "KbdInteractiveAuthentication=no".to_string(),
                    "-o".to_string(),
                    "StrictHostKeyChecking=accept-new".to_string(),
                ]);
            } else {
                args.extend([
                    "-o".to_string(),
                    "BatchMode=yes".to_string(),
                    "-o".to_string(),
                    "StrictHostKeyChecking=accept-new".to_string(),
                ]);
            }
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
    let askpass_exe = askpass_executable_for_ssh()
        .ok_or_else(|| "Dockyard SSH askpass helper executable is unavailable.".to_string())?;
    Ok(vec![
        ("SSH_ASKPASS", askpass_exe),
        ("SSH_ASKPASS_REQUIRE", "force".to_string()),
        ("DISPLAY", "dockyard:0".to_string()),
        ("DOCKYARD_SSH_ASKPASS", "1".to_string()),
        ("DOCKYARD_SSH_ASKPASS_MODE", "password".to_string()),
        ("DOCKYARD_SSH_PASSWORD", password.to_string()),
    ])
}

/// Returns the environment variable pairs needed for OpenSSH to invoke Dockyard's
/// self-askpass helper to unlock a passphrase-protected SSH private key.
pub fn ssh_passphrase_askpass_env_vars(
    passphrase: &str,
) -> Result<Vec<(&'static str, String)>, String> {
    if passphrase.is_empty() {
        return Err("SSH key passphrase cannot be empty.".to_string());
    }
    let askpass_exe = askpass_executable_for_ssh()
        .ok_or_else(|| "Dockyard SSH askpass helper executable is unavailable.".to_string())?;
    Ok(vec![
        ("SSH_ASKPASS", askpass_exe),
        ("SSH_ASKPASS_REQUIRE", "force".to_string()),
        ("DISPLAY", "dockyard:0".to_string()),
        ("DOCKYARD_SSH_ASKPASS", "1".to_string()),
        ("DOCKYARD_SSH_ASKPASS_MODE", "passphrase".to_string()),
        ("DOCKYARD_SSH_PASSPHRASE", passphrase.to_string()),
    ])
}

#[cfg(unix)]
fn detach_tty_for_askpass(cmd: &mut Command) {
    extern "C" {
        fn setsid() -> std::ffi::c_int;
    }
    unsafe {
        cmd.pre_exec(|| {
            let _ = setsid();
            Ok(())
        });
    }
}

#[cfg(not(unix))]
fn detach_tty_for_askpass(_cmd: &mut Command) {}

fn apply_ssh_auth_env(cmd: &mut Command, spec: &SshTargetSpec) -> Result<(), String> {
    match spec.auth_method {
        SshAuthMethod::Password => {
            let pwd = spec
                .password
                .as_deref()
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "SSH password is required for password authentication.".to_string())?;
            cmd.env_remove("DOCKYARD_SSH_PASSPHRASE");
            for (key, val) in ssh_askpass_env_vars(pwd)? {
                cmd.env(key, val);
            }
            detach_tty_for_askpass(cmd);
        }
        SshAuthMethod::Key => {
            if let Some(passphrase) = spec.key_passphrase.as_deref().filter(|s| !s.is_empty()) {
                cmd.env_remove("DOCKYARD_SSH_PASSWORD");
                for (key, val) in ssh_passphrase_askpass_env_vars(passphrase)? {
                    cmd.env(key, val);
                }
                detach_tty_for_askpass(cmd);
            } else {
                for key in [
                    "SSH_ASKPASS",
                    "SSH_ASKPASS_REQUIRE",
                    "DOCKYARD_SSH_ASKPASS",
                    "DOCKYARD_SSH_ASKPASS_MODE",
                    "DOCKYARD_SSH_PASSPHRASE",
                    "DOCKYARD_SSH_PASSWORD",
                ] {
                    cmd.env_remove(key);
                }
            }
        }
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
    let has_passphrase = spec
        .key_passphrase
        .as_deref()
        .is_some_and(|s| !s.is_empty());
    if spec.auth_method == SshAuthMethod::Password {
        args.extend([
            "-o".to_string(),
            "PubkeyAuthentication=no".to_string(),
            "-o".to_string(),
            "PreferredAuthentications=password,keyboard-interactive".to_string(),
            "-o".to_string(),
            "StrictHostKeyChecking=accept-new".to_string(),
        ]);
    } else if has_passphrase {
        args.extend([
            "-o".to_string(),
            "StrictHostKeyChecking=accept-new".to_string(),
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

/// Expands a leading `~`, `~/`, or `~\` against the user's home directory.
pub fn expand_tilde_path(raw: &str) -> PathBuf {
    let normalized = normalize_identity_file_path(raw);
    let trimmed = normalized.as_str();
    if trimmed == "~" || trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
        let home = {
            #[cfg(target_os = "windows")]
            {
                std::env::var("USERPROFILE")
                    .or_else(|_| std::env::var("HOME"))
                    .ok()
            }
            #[cfg(not(target_os = "windows"))]
            {
                std::env::var("HOME").ok()
            }
        };
        if let Some(home_dir) = home.map(|h| h.trim().to_string()).filter(|h| !h.is_empty()) {
            let suffix = trimmed
                .strip_prefix("~/")
                .or_else(|| trimmed.strip_prefix("~\\"))
                .unwrap_or("");
            if suffix.is_empty() {
                return PathBuf::from(home_dir);
            }
            return PathBuf::from(home_dir).join(suffix);
        }
    }
    PathBuf::from(trimmed)
}

fn read_ssh_string(bytes: &[u8], offset: &mut usize) -> Option<Vec<u8>> {
    let end_len = offset.checked_add(4)?;
    let len_slice = bytes.get(*offset..end_len)?;
    let len = u32::from_be_bytes([len_slice[0], len_slice[1], len_slice[2], len_slice[3]]) as usize;
    *offset = end_len;
    let end_data = offset.checked_add(len)?;
    let data = bytes.get(*offset..end_data)?;
    *offset = end_data;
    Some(data.to_vec())
}

/// Returns true if the contents of an SSH private key file indicate it is encrypted with a passphrase.
pub fn is_ssh_private_key_content_encrypted(content: &str) -> bool {
    if content.contains("-----BEGIN ENCRYPTED PRIVATE KEY-----") {
        return true;
    }

    if let Some(start) = content.find("-----BEGIN OPENSSH PRIVATE KEY-----") {
        let after_header = &content[start + "-----BEGIN OPENSSH PRIVATE KEY-----".len()..];
        let body = after_header
            .split("-----END OPENSSH PRIVATE KEY-----")
            .next()
            .unwrap_or("");
        let compact: String = body.chars().filter(|c| !c.is_whitespace()).collect();
        if let Ok(decoded) = base64::engine::general_purpose::STANDARD.decode(compact) {
            const MAGIC: &[u8] = b"openssh-key-v1\0";
            if decoded.starts_with(MAGIC) {
                let mut offset = MAGIC.len();
                if let (Some(cipher), Some(kdf)) = (
                    read_ssh_string(&decoded, &mut offset),
                    read_ssh_string(&decoded, &mut offset),
                ) {
                    return cipher != b"none" || kdf != b"none";
                }
            }
        }
        return false;
    }

    if content.contains("PRIVATE KEY-----")
        && (content.contains("Proc-Type: 4,ENCRYPTED") || content.contains("DEK-Info:"))
    {
        return true;
    }

    false
}

/// Returns true if the SSH private key at `path` exists and appears to be passphrase-encrypted.
pub fn is_ssh_private_key_file_encrypted(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() > 256 * 1024 {
        return false;
    }
    let Ok(content) = std::fs::read_to_string(path) else {
        return false;
    };
    is_ssh_private_key_content_encrypted(&content)
}

/// Returns true if OpenSSH stderr indicates overly permissive private key file permissions.
pub fn is_bad_key_permissions_error(stderr: &str) -> bool {
    let lower = stderr.to_lowercase();
    lower.contains("unprotected private key")
        || lower.contains("bad permissions")
        || (lower.contains("permissions") && lower.contains("too open"))
}

/// Returns true if OpenSSH stderr indicates an unsupported private key format (e.g. PuTTY `.ppk`).
pub fn is_unsupported_key_format_error(stderr: &str) -> bool {
    let lower = stderr.to_lowercase();
    if lower.contains("putty-user-key-file") {
        return true;
    }
    lower.contains("load key")
        && lower.contains("invalid format")
        && !lower.contains("passphrase")
        && !lower.contains("error in libcrypto")
}

/// Returns true if the file at `path` starts with the PuTTY `.ppk` header.
pub fn is_putty_ppk_file(path: &Path) -> bool {
    use std::io::Read as _;
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut buf = [0u8; 64];
    let Ok(n) = file.read(&mut buf) else {
        return false;
    };
    let head = String::from_utf8_lossy(&buf[..n]);
    head.starts_with("PuTTY-User-Key-File")
}

/// Returns true if OpenSSH stderr indicates a missing or rejected private key passphrase.
pub fn is_passphrase_error(stderr: &str) -> bool {
    if is_bad_key_permissions_error(stderr) {
        return false;
    }
    let lower = stderr.to_lowercase();
    lower.contains("incorrect passphrase")
        || lower.contains("bad passphrase")
        || lower.contains("enter passphrase")
        || lower.contains("error in libcrypto")
        || (lower.contains("load key") && lower.contains("passphrase"))
}

/// Extracts the key path from an OpenSSH `Load key "<path>": ...`, `Trying private key: <path>`,
/// or `Enter passphrase for key '<path>'` line, if present.
pub fn extract_key_path_from_stderr(stderr: &str) -> Option<String> {
    if let Some(idx) = stderr.find("Load key \"") {
        let rest = &stderr[idx + "Load key \"".len()..];
        if let Some(end) = rest.find('"') {
            let path = rest[..end].trim();
            if !path.is_empty() {
                return Some(path.to_string());
            }
        }
    }
    if let Some(idx) = stderr.find("Enter passphrase for key '") {
        let rest = &stderr[idx + "Enter passphrase for key '".len()..];
        if let Some(end) = rest.find('\'') {
            let path = rest[..end].trim();
            if !path.is_empty() {
                return Some(path.to_string());
            }
        }
    }
    if let Some(idx) = stderr.find("Trying private key: ") {
        let rest = &stderr[idx + "Trying private key: ".len()..];
        let line = rest.lines().next().unwrap_or("").trim();
        if !line.is_empty() {
            return Some(line.to_string());
        }
    }
    None
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SshKeyAuthDiagnosis {
    PassphraseRequired { key_path: String },
    BadKeyPermissions { detail: String, hint: String },
    UnsupportedKeyFormat { detail: String, hint: String },
    AskpassFailed { detail: String, hint: String },
    PublicKeyRejected { detail: String, hint: String },
}

fn bad_key_permissions_hint() -> String {
    if cfg!(target_os = "windows") {
        "Private key file permissions are too open. Restrict access to your user only (Windows: right-click → Properties → Security → disable inheritance and remove other users, or run `icacls <key> /inheritance:r /grant:r \"%USERNAME%:R\"`).".to_string()
    } else {
        "Private key file permissions are too open. Run `chmod 600 <key>` and try again."
            .to_string()
    }
}

/// Classifies OpenSSH key authentication failure output (including `-vv` debug output).
pub fn classify_debug_ssh_auth_output(
    spec: &SshTargetSpec,
    debug_stderr: &str,
) -> Option<SshKeyAuthDiagnosis> {
    let lower = debug_stderr.to_lowercase();
    if is_bad_key_permissions_error(debug_stderr) {
        return Some(SshKeyAuthDiagnosis::BadKeyPermissions {
            detail: "SSH private key file permissions are too open.".to_string(),
            hint: bad_key_permissions_hint(),
        });
    }
    if is_unsupported_key_format_error(debug_stderr) {
        return Some(SshKeyAuthDiagnosis::UnsupportedKeyFormat {
            detail: "SSH private key format is not supported by OpenSSH.".to_string(),
            hint: "Convert the key to OpenSSH format (for PuTTY `.ppk` files, open in PuTTYgen → Conversions → Export OpenSSH key) and try again.".to_string(),
        });
    }
    let askpass_exec_failed = lower.contains("createprocessw failed")
        || lower.contains("ssh_askpass: exec")
        || lower.contains("failed to exec")
        || lower.lines().any(|line| {
            line.contains("askpass")
                && (line.contains("no such file")
                    || line.contains("permission denied")
                    || line.contains("not found")
                    || line.contains("error:"))
        });
    if askpass_exec_failed {
        return Some(SshKeyAuthDiagnosis::AskpassFailed {
            detail: "Failed to run Dockyard's SSH askpass helper to supply the passphrase."
                .to_string(),
            hint: "Ensure Dockyard is installed in a readable path or load the key into ssh-agent (`ssh-add`).".to_string(),
        });
    }
    if is_passphrase_error(debug_stderr) {
        let key_path = extract_key_path_from_stderr(debug_stderr)
            .or_else(|| spec.identity_file.clone())
            .unwrap_or_default();
        return Some(SshKeyAuthDiagnosis::PassphraseRequired { key_path });
    }
    if spec.key_passphrase.is_some()
        && lower.contains("sign_and_send_pubkey")
        && (lower.contains("permission denied") || lower.contains("no more authentication methods"))
    {
        return Some(SshKeyAuthDiagnosis::PublicKeyRejected {
            detail: "SSH key unlocked successfully, but the remote server rejected the public key."
                .to_string(),
            hint: format!(
                "Verify that the matching `.pub` key is present in `~/.ssh/authorized_keys` for {} and that the SSH username is correct.",
                spec.destination()
            ),
        });
    }
    None
}

async fn probe_ssh_key_auth_debug(spec: &SshTargetSpec) -> Option<String> {
    let ssh_bin = find_ssh_binary();
    let mut args = vec!["-vv".to_string(), "-T".to_string()];
    append_auth_mode_flags(&mut args, spec);
    args.extend(["-o".to_string(), "ConnectTimeout=5".to_string()]);
    append_common_ssh_flags(&mut args, spec);
    args.push("--".to_string());
    args.push(spec.destination());
    args.push("true".to_string());

    let mut cmd = hidden_command(&ssh_bin);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    apply_ssh_auth_env(&mut cmd, spec).ok()?;

    let output = timeout(Duration::from_secs(6), cmd.output())
        .await
        .ok()?
        .ok()?;
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    (!stderr.trim().is_empty()).then_some(stderr)
}

async fn resolve_candidate_identity_files(spec: &SshTargetSpec) -> Vec<(String, PathBuf)> {
    if let Some(ref raw) = spec.identity_file {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            return vec![(trimmed.to_string(), expand_tilde_path(trimmed))];
        }
    }

    let ssh_bin = find_ssh_binary();
    let mut cmd = hidden_command(&ssh_bin);
    cmd.arg("-G");
    if let Some(port) = spec.port {
        cmd.arg("-p").arg(port.to_string());
    }
    cmd.arg("--").arg(spec.destination());
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Ok(Ok(output)) = timeout(Duration::from_secs(2), cmd.output()).await {
        if output.status.success() {
            let stdout = String::from_utf8_lossy(&output.stdout);
            for line in stdout.lines() {
                if let Some(val) = line.trim().strip_prefix("identityfile ") {
                    let trimmed = val.trim();
                    if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                        out.push((trimmed.to_string(), expand_tilde_path(trimmed)));
                    }
                }
            }
        }
    }

    if !out.is_empty() {
        return out;
    }

    if let Some(ssh_dir) = user_ssh_dir() {
        for name in ["id_ed25519", "id_ecdsa", "id_rsa", "id_dsa"] {
            let path = ssh_dir.join(name);
            let display = format!("~/.ssh/{name}");
            out.push((display, path));
        }
    }
    out
}

/// Diagnoses a failed SSH key authentication attempt to distinguish passphrase prompts/rejections
/// from bad key permissions, unsupported key formats (e.g. `.ppk`), askpass errors, or server rejections.
pub async fn diagnose_ssh_key_auth_failure(
    spec: &SshTargetSpec,
    raw_error: &str,
) -> Option<SshKeyAuthDiagnosis> {
    if spec.auth_method != SshAuthMethod::Key {
        return None;
    }
    if let Some(diag) = classify_debug_ssh_auth_output(spec, raw_error) {
        return Some(diag);
    }
    let lower = raw_error.to_lowercase();
    let is_auth_or_format_failure = lower.contains("permission denied")
        || lower.contains("no more authentication methods")
        || lower.contains("invalid format");
    if is_auth_or_format_failure {
        let candidates = resolve_candidate_identity_files(spec).await;
        for (_, expanded) in &candidates {
            if is_putty_ppk_file(expanded) {
                return Some(SshKeyAuthDiagnosis::UnsupportedKeyFormat {
                    detail: "SSH private key appears to be a PuTTY `.ppk` file.".to_string(),
                    hint: "Convert the `.ppk` key to OpenSSH format (in PuTTYgen → Conversions → Export OpenSSH key) and select the converted file.".to_string(),
                });
            }
        }
        if lower.contains("permission denied")
            || lower.contains("no more authentication methods")
        {
            if spec.key_passphrase.is_some() {
                if let Some(debug_out) = probe_ssh_key_auth_debug(spec).await {
                    if let Some(diag) = classify_debug_ssh_auth_output(spec, &debug_out) {
                        return Some(diag);
                    }
                }
            } else {
                for (display, expanded) in candidates {
                    if is_ssh_private_key_file_encrypted(&expanded) {
                        return Some(SshKeyAuthDiagnosis::PassphraseRequired {
                            key_path: display,
                        });
                    }
                }
            }
        }
    }
    None
}

/// Checks whether a failed SSH key authentication attempt requires a passphrase,
/// returning the key path (which may be empty if unknown) when a passphrase prompt should be shown.
pub async fn detect_passphrase_required(spec: &SshTargetSpec, raw_error: &str) -> Option<String> {
    match diagnose_ssh_key_auth_failure(spec, raw_error).await {
        Some(SshKeyAuthDiagnosis::PassphraseRequired { key_path }) => Some(key_path),
        _ => None,
    }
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
    if !ssh_connected && is_bad_key_permissions_error(raw_error) {
        return bad_key_permissions_hint();
    }
    if !ssh_connected && is_unsupported_key_format_error(raw_error) {
        return "Convert the private key to OpenSSH format (for PuTTY `.ppk` files, use PuTTYgen → Conversions → Export OpenSSH key).".to_string();
    }
    if !ssh_connected && lower.contains("too many authentication failures") {
        return "Too many SSH keys were offered. Specify the exact Identity Key File in Settings so OpenSSH uses `IdentitiesOnly=yes`.".to_string();
    }
    if !ssh_connected && spec.auth_method == SshAuthMethod::Key && is_passphrase_error(raw_error) {
        if spec.key_passphrase.is_some() {
            return "SSH key passphrase was rejected. Re-enter the passphrase and try again."
                .to_string();
        }
        return "This SSH private key is protected by a passphrase. Enter the passphrase to unlock it, or add the key to ssh-agent."
            .to_string();
    }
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
        } else if spec
            .key_passphrase
            .as_deref()
            .is_some_and(|s| !s.is_empty())
            && askpass_executable().is_none()
        {
            return Err("Dockyard SSH askpass helper executable is unavailable.".to_string());
        }
        let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
            .await
            .map_err(|e| format!("Failed to bind SSH dial-stdio listener: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read SSH relay local addr: {e}"))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let sem = Arc::new(Semaphore::new(32));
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
                                            let _ = timeout(Duration::from_secs(5), &mut from_child).await;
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
    let client = connect_pooled_http(&url, 120)?;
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
                passphrase_required: None,
                key_path: None,
            };
        }
    };

    let resolved_secret = match req.auth_method {
        SshAuthMethod::Password => req
            .password
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| req.target_id.as_deref().and_then(ssh_secrets::get_password)),
        SshAuthMethod::Key => req
            .passphrase
            .as_deref()
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| req.target_id.as_deref().and_then(ssh_secrets::get_passphrase)),
    };

    if req.auth_method == SshAuthMethod::Password && resolved_secret.is_none() {
        return SshTargetTestResult {
            ok: false,
            server_version: None,
            os: None,
            architecture: None,
            resolved_endpoint: Some(parsed.canonical_url()),
            error: Some("Password is required for password authentication.".to_string()),
            hint: Some("Enter the SSH password and try again.".to_string()),
            passphrase_required: None,
            key_path: None,
        };
    }

    let spec = parsed.with_auth(req.auth_method, resolved_secret);

    let mut bridge = match SshDockerBridge::start_tunnel(spec.clone(), 12000).await {
        Ok(b) => b,
        Err(err) => {
            if let Some(diag) = diagnose_ssh_key_auth_failure(&spec, &err).await {
                match diag {
                    SshKeyAuthDiagnosis::PassphraseRequired { key_path } => {
                        let msg = if spec.key_passphrase.is_some() {
                            "Incorrect SSH key passphrase.".to_string()
                        } else {
                            "SSH private key requires a passphrase.".to_string()
                        };
                        let hint = if spec.key_passphrase.is_some() {
                            "SSH key passphrase was rejected. Re-enter the passphrase and try again."
                                .to_string()
                        } else {
                            "This SSH private key is protected by a passphrase. Enter the passphrase to unlock it, or add the key to ssh-agent."
                                .to_string()
                        };
                        return SshTargetTestResult {
                            ok: false,
                            server_version: None,
                            os: None,
                            architecture: None,
                            resolved_endpoint: Some(spec.canonical_url()),
                            error: Some(msg),
                            hint: Some(hint),
                            passphrase_required: Some(true),
                            key_path: (!key_path.is_empty()).then_some(key_path),
                        };
                    }
                    SshKeyAuthDiagnosis::BadKeyPermissions { detail, hint }
                    | SshKeyAuthDiagnosis::UnsupportedKeyFormat { detail, hint }
                    | SshKeyAuthDiagnosis::AskpassFailed { detail, hint }
                    | SshKeyAuthDiagnosis::PublicKeyRejected { detail, hint } => {
                        return SshTargetTestResult {
                            ok: false,
                            server_version: None,
                            os: None,
                            architecture: None,
                            resolved_endpoint: Some(spec.canonical_url()),
                            error: Some(detail),
                            hint: Some(hint),
                            passphrase_required: None,
                            key_path: None,
                        };
                    }
                }
            }
            let hint = ssh_error_hint(&spec, &err, false);
            return SshTargetTestResult {
                ok: false,
                server_version: None,
                os: None,
                architecture: None,
                resolved_endpoint: Some(spec.canonical_url()),
                error: Some(err),
                hint: Some(hint),
                passphrase_required: None,
                key_path: None,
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
                        passphrase_required: None,
                        key_path: None,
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
                passphrase_required: None,
                key_path: None,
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
                passphrase_required: None,
                key_path: None,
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

    #[test]
    fn builds_key_passphrase_auth_args_and_redacts_debug_secret() {
        let spec = parse_ssh_url(
            "ssh://deploy@vps.example.com:2222",
            Some("~/.ssh/id_ed25519"),
            None,
        )
        .unwrap()
        .with_auth(SshAuthMethod::Key, Some("my-key-passphrase".into()));

        assert_eq!(spec.identity_file.as_deref(), Some("~/.ssh/id_ed25519"));
        assert_eq!(spec.password, None);
        let debug_str = format!("{spec:?}");
        assert!(!debug_str.contains("my-key-passphrase"));
        assert!(debug_str.contains("<redacted>"));

        let tunnel = build_ssh_tunnel_args(&spec, 54321);
        assert!(tunnel.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "PreferredAuthentications=publickey"]));
        assert!(tunnel.windows(2).any(|w| w == ["-o", "PasswordAuthentication=no"]));
        assert!(tunnel.windows(2).any(|w| w == ["-i", "~/.ssh/id_ed25519"]));

        let dial = build_ssh_dial_stdio_args(&spec);
        assert!(dial.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(dial.windows(2).any(|w| w == ["-o", "PreferredAuthentications=publickey"]));
        assert!(dial.windows(2).any(|w| w == ["-o", "PasswordAuthentication=no"]));
        assert!(dial.windows(2).any(|w| w == ["-i", "~/.ssh/id_ed25519"]));

        let exec = build_ssh_exec_args(&spec, "uname -a");
        assert!(exec.windows(2).any(|w| w == ["-o", "BatchMode=no"]));
        assert!(exec.windows(2).any(|w| w == ["-o", "PreferredAuthentications=publickey"]));
        assert!(exec.windows(2).any(|w| w == ["-o", "PasswordAuthentication=no"]));
        assert!(exec.windows(2).any(|w| w == ["-i", "~/.ssh/id_ed25519"]));

        assert!(is_passphrase_prompt("Enter passphrase for key '/home/me/.ssh/id_ed25519': "));
        assert!(is_passphrase_prompt("Enter PIN for authenticator:"));
        assert!(!is_passphrase_prompt("deploy@vps.example.com's password:"));
        assert!(!is_passphrase_prompt("Are you sure you want to continue connecting (yes/no/[fingerprint])?"));
    }

    fn make_openssh_key_pem(cipher: &str, kdf: &str) -> String {
        let mut raw = Vec::new();
        raw.extend_from_slice(b"openssh-key-v1\0");
        raw.extend_from_slice(&(cipher.len() as u32).to_be_bytes());
        raw.extend_from_slice(cipher.as_bytes());
        raw.extend_from_slice(&(kdf.len() as u32).to_be_bytes());
        raw.extend_from_slice(kdf.as_bytes());
        let b64 = base64::engine::general_purpose::STANDARD.encode(raw);
        format!(
            "-----BEGIN OPENSSH PRIVATE KEY-----\n{b64}\n-----END OPENSSH PRIVATE KEY-----\n"
        )
    }

    #[test]
    fn detects_encrypted_ssh_private_key_formats() {
        let plain_openssh = make_openssh_key_pem("none", "none");
        assert!(!is_ssh_private_key_content_encrypted(&plain_openssh));

        let encrypted_openssh = make_openssh_key_pem("aes256-ctr", "bcrypt");
        assert!(is_ssh_private_key_content_encrypted(&encrypted_openssh));

        let pkcs8_encrypted = "-----BEGIN ENCRYPTED PRIVATE KEY-----\nAAAA\n-----END ENCRYPTED PRIVATE KEY-----\n";
        assert!(is_ssh_private_key_content_encrypted(pkcs8_encrypted));

        let legacy_encrypted = "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,001122\n\nAAAA\n-----END RSA PRIVATE KEY-----\n";
        assert!(is_ssh_private_key_content_encrypted(legacy_encrypted));

        let legacy_plain = "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----\n";
        assert!(!is_ssh_private_key_content_encrypted(legacy_plain));
    }

    #[test]
    fn detects_passphrase_errors_and_extracts_key_path() {
        let stderr = "Load key \"C:\\Users\\dev\\.ssh\\id_ed25519\": incorrect passphrase supplied to decrypt private key\r\n";
        assert!(is_passphrase_error(stderr));
        assert_eq!(
            extract_key_path_from_stderr(stderr).as_deref(),
            Some("C:\\Users\\dev\\.ssh\\id_ed25519")
        );

        assert!(is_passphrase_error("Enter passphrase for key '/home/me/.ssh/id_rsa':"));
        assert!(is_passphrase_error("Load key \"~/.ssh/id_ed25519\": error in libcrypto"));
        assert!(!is_passphrase_error("Permission denied (publickey)."));
        assert!(!is_passphrase_error("WARNING: UNPROTECTED PRIVATE KEY FILE!\nPermissions 0644 are too open.\nLoad key \"~/.ssh/id_ed25519\": bad permissions"));
        assert!(!is_passphrase_error("Load key \"C:\\keys\\vps.ppk\": invalid format"));

        let no_pp = parse_ssh_url("ssh://deploy@vps.test", Some("~/.ssh/id_ed25519"), None).unwrap();
        assert!(ssh_error_hint(&no_pp, stderr, false).contains("protected by a passphrase"));

        let with_pp = no_pp.with_auth(SshAuthMethod::Key, Some("wrong".into()));
        assert!(ssh_error_hint(&with_pp, stderr, false).contains("rejected"));
    }

    #[test]
    fn normalizes_quoted_identity_file_paths() {
        assert_eq!(
            normalize_identity_file_path("  \"C:\\Users\\dev\\.ssh\\id_ed25519\"  "),
            "C:\\Users\\dev\\.ssh\\id_ed25519"
        );
        assert_eq!(
            normalize_identity_file_path("'~/.ssh/id_rsa'"),
            "~/.ssh/id_rsa"
        );
        assert_eq!(normalize_identity_file_path("\"\""), "");

        let spec = parse_ssh_url(
            "ssh://deploy@vps.test",
            Some("\"C:\\Users\\dev\\.ssh\\id_ed25519\""),
            None,
        )
        .unwrap();
        assert_eq!(
            spec.identity_file.as_deref(),
            Some("C:\\Users\\dev\\.ssh\\id_ed25519")
        );
    }

    #[test]
    fn sets_strict_host_key_and_identities_only_flags_for_key_auth() {
        let with_key = parse_ssh_url("ssh://deploy@vps.test", Some("~/.ssh/custom"), None).unwrap();
        let tunnel_with_key = build_ssh_tunnel_args(&with_key, 50000);
        assert!(tunnel_with_key.windows(2).any(|w| w == ["-o", "IdentitiesOnly=yes"]));
        assert!(tunnel_with_key.windows(2).any(|w| w == ["-o", "StrictHostKeyChecking=accept-new"]));
        assert!(tunnel_with_key.windows(2).any(|w| w == ["-o", "BatchMode=yes"]));

        let with_pp = with_key.with_auth(SshAuthMethod::Key, Some("pp".into()));
        let exec_with_pp = build_ssh_exec_args(&with_pp, "true");
        assert!(exec_with_pp.windows(2).any(|w| w == ["-o", "IdentitiesOnly=yes"]));
        assert!(exec_with_pp.windows(2).any(|w| w == ["-o", "StrictHostKeyChecking=accept-new"]));
        assert!(exec_with_pp.windows(2).any(|w| w == ["-o", "KbdInteractiveAuthentication=no"]));

        let no_key = parse_ssh_url("ssh://deploy@vps.test", None, None).unwrap();
        let tunnel_no_key = build_ssh_tunnel_args(&no_key, 50000);
        assert!(!tunnel_no_key.windows(2).any(|w| w == ["-o", "IdentitiesOnly=yes"]));
        assert!(tunnel_no_key.windows(2).any(|w| w == ["-o", "StrictHostKeyChecking=accept-new"]));
    }

    #[test]
    fn classifies_debug_ssh_key_auth_failures_accurately() {
        let spec = parse_ssh_url("ssh://deploy@vps.test", Some("~/.ssh/id_ed25519"), None)
            .unwrap()
            .with_auth(SshAuthMethod::Key, Some("wrong-pass".into()));

        let bad_pp = "debug1: Trying private key: /home/me/.ssh/id_ed25519\ndebug1: read_passphrase: requested to askpass\ndebug2: bad passphrase given, try again...\ndeploy@vps.test: Permission denied (publickey).";
        assert_eq!(
            classify_debug_ssh_auth_output(&spec, bad_pp),
            Some(SshKeyAuthDiagnosis::PassphraseRequired {
                key_path: "/home/me/.ssh/id_ed25519".to_string(),
            })
        );

        let bad_perms = "WARNING: UNPROTECTED PRIVATE KEY FILE!\nPermissions 0644 for '/home/me/.ssh/id_ed25519' are too open.\nLoad key \"/home/me/.ssh/id_ed25519\": bad permissions";
        assert!(matches!(
            classify_debug_ssh_auth_output(&spec, bad_perms),
            Some(SshKeyAuthDiagnosis::BadKeyPermissions { .. })
        ));

        let ppk_err = "Load key \"C:\\keys\\vps.ppk\": invalid format\ndeploy@vps.test: Permission denied (publickey).";
        assert!(matches!(
            classify_debug_ssh_auth_output(&spec, ppk_err),
            Some(SshKeyAuthDiagnosis::UnsupportedKeyFormat { .. })
        ));

        let askpass_err = "debug1: read_passphrase: requested to askpass\nCreateProcessW failed error:2\ndeploy@vps.test: Permission denied (publickey).";
        assert!(matches!(
            classify_debug_ssh_auth_output(&spec, askpass_err),
            Some(SshKeyAuthDiagnosis::AskpassFailed { .. })
        ));

        let rejected = "debug1: Trying private key: /home/me/.ssh/id_ed25519\ndebug1: read_passphrase: requested to askpass\ndebug3: sign_and_send_pubkey: signing using ssh-ed25519 SHA256:abc\ndebug1: No more authentication methods to try.\ndeploy@vps.test: Permission denied (publickey).";
        assert!(matches!(
            classify_debug_ssh_auth_output(&spec, rejected),
            Some(SshKeyAuthDiagnosis::PublicKeyRejected { .. })
        ));
    }
}
