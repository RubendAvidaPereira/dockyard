use bollard::{API_DEFAULT_VERSION, BollardRequest, Docker};
use futures_util::StreamExt;
use hyper_util::client::legacy::Client;
use hyper_util::client::legacy::connect::HttpConnector;
use hyper_util::rt::TokioExecutor;
use std::collections::VecDeque;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::{Mutex, RwLock, broadcast};
use tokio::task::JoinHandle;
use tokio::time::{Duration, sleep};

use crate::config::settings::load_settings;
use crate::config::ssh_secrets;
use crate::infrastructure::ssh::{
    SshDockerBridge, SshKeyAuthDiagnosis, SshTargetSpec, diagnose_ssh_key_auth_failure,
    is_forwarding_prohibited, is_ssh_url, parse_ssh_url, ssh_error_hint,
};
#[cfg(target_os = "windows")]
use crate::infrastructure::wsl::{list_wsl_distros, rank_wsl_candidates};
use crate::infrastructure::wsl::{WslDockerBridge, wait_for_wsl_docker_ready};
use dockyard_domain::{
    ConnectionMode, DockerConnectionConfig, DockerEngineStatus, DockerEventMessage, ResolvedTarget,
    SshAuthMethod,
};

const RECONNECT_DELAYS_MS: [u64; 4] = [4000, 6000, 10000, 15000];

pub fn discover_linux_unix_sockets_from(
    docker_host: Option<&str>,
    xdg_runtime_dir: Option<&str>,
) -> Vec<(String, String)> {
    let mut sockets: Vec<(String, String)> = Vec::new();
    let mut push_unique = |path: String, label: &str| {
        if !path.is_empty() && !sockets.iter().any(|(existing, _)| existing == &path) {
            sockets.push((path, label.to_string()));
        }
    };

    if let Some(host) = docker_host.map(str::trim).filter(|s| !s.is_empty()) {
        if let Some(sock) = host.strip_prefix("unix://") {
            push_unique(sock.to_string(), "Linux · DOCKER_HOST");
        } else if host.starts_with('/') {
            push_unique(host.to_string(), "Linux · DOCKER_HOST");
        }
    }

    push_unique("/var/run/docker.sock".to_string(), "Linux · docker.sock");

    if let Some(runtime_dir) = xdg_runtime_dir
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let rootless_sock = format!("{}/docker.sock", runtime_dir.trim_end_matches('/'));
        push_unique(rootless_sock, "Linux · Rootless");
    }

    sockets
}

pub fn discover_linux_unix_sockets() -> Vec<(String, String)> {
    let docker_host = std::env::var("DOCKER_HOST").ok();
    let xdg_runtime = std::env::var("XDG_RUNTIME_DIR").ok();
    discover_linux_unix_sockets_from(docker_host.as_deref(), xdg_runtime.as_deref())
}

pub fn linux_socket_error_hint(socket_path: &str, error_msg: &str) -> String {
    let lower = error_msg.to_lowercase();
    if lower.contains("permission denied") || lower.contains("eacces") {
        format!(
            "Permission denied accessing {socket_path}. Add your user to the docker group (sudo usermod -aG docker $USER), then log out and log back in."
        )
    } else if lower.contains("no such file")
        || lower.contains("enoent")
        || lower.contains("connection refused")
    {
        format!(
            "Docker daemon is not running or {socket_path} does not exist. Start it with: sudo systemctl enable --now docker (or systemctl --user start docker for rootless Docker)."
        )
    } else {
        format!("Ensure the Docker daemon is running and {socket_path} is accessible.")
    }
}

pub fn connect_pooled_http(http_url: &str, timeout_secs: u64) -> Result<Docker, String> {
    let mut http_connector = HttpConnector::new();
    http_connector.set_nodelay(true);
    let mut builder = Client::builder(TokioExecutor::new());
    builder
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(15));
    let client = builder.build(http_connector);

    Docker::connect_with_custom_transport(
        move |req: BollardRequest| {
            let client = client.clone();
            async move { client.request(req).await.map_err(bollard::errors::Error::from) }
        },
        Some(http_url),
        timeout_secs,
        API_DEFAULT_VERSION,
    )
    .map_err(|e| format!("Failed to connect to HTTP Docker host {http_url}: {e}"))
}

pub fn connect_docker_endpoint(host: &str) -> Result<Docker, String> {
    let trimmed = host.trim();
    if trimmed.is_empty() {
        return Err("Custom Docker host is empty.".to_string());
    }
    if let Some(pipe) = trimmed.strip_prefix("npipe://") {
        #[cfg(windows)]
        return Docker::connect_with_named_pipe(pipe, 120, API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect to named pipe {pipe}: {e}"));
        #[cfg(not(windows))]
        return Err(format!("Windows named pipe {pipe} is not supported on this platform"));
    }
    if trimmed.starts_with("//./pipe/") || trimmed.starts_with(r"\\.\pipe\") {
        #[cfg(windows)]
        return Docker::connect_with_named_pipe(trimmed, 120, API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect to named pipe {trimmed}: {e}"));
        #[cfg(not(windows))]
        return Err(format!("Windows named pipe {trimmed} is not supported on this platform"));
    }
    if let Some(sock) = trimmed.strip_prefix("unix://") {
        #[cfg(unix)]
        return Docker::connect_with_unix(sock, 120, API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect to unix socket {sock}: {e}"));
        #[cfg(not(unix))]
        return Err(format!("Unix socket {sock} is not supported on Windows"));
    }
    if trimmed.starts_with('/') {
        #[cfg(unix)]
        return Docker::connect_with_unix(trimmed, 120, API_DEFAULT_VERSION)
            .map_err(|e| format!("Failed to connect to unix socket {trimmed}: {e}"));
        #[cfg(not(unix))]
        return Err(format!("Unix socket {trimmed} is not supported on Windows"));
    }
    if trimmed.starts_with("tcp://") || trimmed.starts_with("http://") {
        let http_url = trimmed.replacen("tcp://", "http://", 1);
        return connect_pooled_http(&http_url, 120);
    }
    if trimmed.starts_with("https://") {
        return Docker::connect_with_host(trimmed)
            .map_err(|e| format!("Failed to connect to HTTPS Docker host {trimmed}: {e}"));
    }
    let http_url = format!("http://{trimmed}:2375");
    connect_pooled_http(&http_url, 120)
}

#[derive(Clone)]
pub struct DockerClientManager {
    docker: Arc<RwLock<Option<Docker>>>,
    status: Arc<RwLock<DockerEngineStatus>>,
    recent_events: Arc<RwLock<VecDeque<DockerEventMessage>>>,
    last_config: Arc<RwLock<Option<DockerConnectionConfig>>>,
    wsl_bridge: Arc<Mutex<Option<WslDockerBridge>>>,
    ssh_bridge: Arc<Mutex<Option<SshDockerBridge>>>,
    event_task: Arc<Mutex<Option<JoinHandle<()>>>>,
    reconnect_task: Arc<Mutex<Option<JoinHandle<()>>>>,
    reconnect_attempt: Arc<AtomicU64>,
    connect_generation: Arc<AtomicU64>,
    event_tx: broadcast::Sender<DockerEventMessage>,
    status_tx: broadcast::Sender<DockerEngineStatus>,
}

impl Default for DockerClientManager {
    fn default() -> Self {
        Self::new()
    }
}

impl DockerClientManager {
    pub fn new() -> Self {
        let (event_tx, _) = broadcast::channel(256);
        let (status_tx, _) = broadcast::channel(64);
        Self {
            docker: Arc::new(RwLock::new(None)),
            status: Arc::new(RwLock::new(DockerEngineStatus {
                connected: false,
                connecting: Some(true),
                target_label: "Connecting...".to_string(),
                mode: ConnectionMode::Auto,
                resolved_target: ResolvedTarget::None,
                wsl_distro: None,
                ssh_target_id: None,
                endpoint: String::new(),
                error: None,
                hint: None,
                ssh_passphrase_required: None,
                ssh_key_path: None,
            })),
            recent_events: Arc::new(RwLock::new(VecDeque::with_capacity(200))),
            last_config: Arc::new(RwLock::new(None)),
            wsl_bridge: Arc::new(Mutex::new(None)),
            ssh_bridge: Arc::new(Mutex::new(None)),
            event_task: Arc::new(Mutex::new(None)),
            reconnect_task: Arc::new(Mutex::new(None)),
            reconnect_attempt: Arc::new(AtomicU64::new(0)),
            connect_generation: Arc::new(AtomicU64::new(0)),
            event_tx,
            status_tx,
        }
    }

    pub async fn active_ssh_tunnel_url(&self) -> Option<String> {
        let guard = self.ssh_bridge.lock().await;
        guard
            .as_ref()
            .map(|b| format!("http://127.0.0.1:{}", b.port()))
    }

    pub async fn active_ssh_spec(&self) -> Option<SshTargetSpec> {
        let guard = self.ssh_bridge.lock().await;
        guard.as_ref().map(|b| b.spec.clone())
    }

    pub fn subscribe_events(&self) -> broadcast::Receiver<DockerEventMessage> {
        self.event_tx.subscribe()
    }

    pub fn subscribe_status(&self) -> broadcast::Receiver<DockerEngineStatus> {
        self.status_tx.subscribe()
    }

    pub async fn get_client(&self) -> Result<Docker, String> {
        let status = self.status.read().await;
        let docker = self.docker.read().await;
        if let Some(ref client) = *docker {
            if status.connected {
                return Ok(client.clone());
            }
        }
        Err(status
            .error
            .clone()
            .unwrap_or_else(|| "Docker Engine is not connected".to_string()))
    }

    pub async fn get_status(&self) -> DockerEngineStatus {
        self.status.read().await.clone()
    }

    pub async fn get_recent_events(
        &self,
        limit: usize,
        event_type: Option<&str>,
    ) -> Vec<DockerEventMessage> {
        let guard = self.recent_events.read().await;
        let clamped = limit.clamp(1, 200);
        guard
            .iter()
            .filter(|e| match event_type {
                Some(t) => e.event_type.eq_ignore_ascii_case(t),
                None => true,
            })
            .take(clamped)
            .cloned()
            .collect()
    }

    async fn clear_reconnect_timer(&self) {
        let mut guard = self.reconnect_task.lock().await;
        if let Some(handle) = guard.take() {
            handle.abort();
        }
    }

    async fn schedule_auto_reconnect(&self) {
        self.clear_reconnect_timer().await;
        let Some(config) = self.last_config.read().await.clone() else {
            return;
        };
        if self.status.read().await.connected {
            return;
        }
        let attempt = self.reconnect_attempt.fetch_add(1, Ordering::Relaxed) as usize;
        let delay = RECONNECT_DELAYS_MS[attempt.min(RECONNECT_DELAYS_MS.len() - 1)];
        let mgr = self.clone();
        let handle = tokio::spawn(async move {
            sleep(Duration::from_millis(delay)).await;
            if !mgr.status.read().await.connected {
                let _ = mgr.connect_internal(config, true).await;
            }
        });
        *self.reconnect_task.lock().await = Some(handle);
    }

    fn resolve_ssh_label(config: &DockerConnectionConfig) -> String {
        if let Some(ref id) = config.ssh_target_id {
            if let Some(target) = load_settings().ssh_targets.into_iter().find(|t| &t.id == id) {
                return target.name;
            }
        }
        if let Some(ref host) = config.ssh_host {
            let trimmed = host.trim();
            if !trimmed.is_empty() {
                return trimmed
                    .strip_prefix("ssh://")
                    .unwrap_or(trimmed)
                    .to_string();
            }
        }
        if let Some(ref custom) = config.custom_host {
            let trimmed = custom.trim();
            if is_ssh_url(trimmed) {
                return trimmed[6..].to_string();
            }
        }
        "Remote".to_string()
    }

    async fn emit_connecting(&self, config: &DockerConnectionConfig, label: &str) {
        let endpoint = if config.mode == ConnectionMode::Ssh {
            config.ssh_host.clone().unwrap_or_default()
        } else {
            config.custom_host.clone().unwrap_or_default()
        };
        let next = DockerEngineStatus {
            connected: false,
            connecting: Some(true),
            target_label: label.to_string(),
            mode: config.mode,
            resolved_target: ResolvedTarget::None,
            wsl_distro: config.wsl_distro.clone(),
            ssh_target_id: config.ssh_target_id.clone(),
            endpoint,
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        *self.status.write().await = next.clone();
        let _ = self.status_tx.send(next);
    }

    async fn set_disconnected(
        &self,
        config: &DockerConnectionConfig,
        error: String,
        hint: Option<String>,
    ) -> DockerEngineStatus {
        self.set_disconnected_with_ssh_auth(config, error, hint, None, None)
            .await
    }

    async fn set_disconnected_with_ssh_auth(
        &self,
        config: &DockerConnectionConfig,
        error: String,
        hint: Option<String>,
        ssh_passphrase_required: Option<bool>,
        ssh_key_path: Option<String>,
    ) -> DockerEngineStatus {
        *self.docker.write().await = None;
        let target_label = match config.mode {
            ConnectionMode::Wsl if config.wsl_distro.is_some() => format!(
                "WSL · {} (Offline)",
                config.wsl_distro.as_deref().unwrap_or("")
            ),
            ConnectionMode::Windows => "Windows (Offline)".to_string(),
            ConnectionMode::Unix => "Linux (Offline)".to_string(),
            ConnectionMode::Ssh => format!("SSH · {} (Offline)", Self::resolve_ssh_label(config)),
            _ => "Docker Offline".to_string(),
        };
        let endpoint = if config.mode == ConnectionMode::Ssh {
            config.ssh_host.clone().unwrap_or_default()
        } else {
            config.custom_host.clone().unwrap_or_default()
        };
        let next = DockerEngineStatus {
            connected: false,
            connecting: Some(false),
            target_label,
            mode: config.mode,
            resolved_target: ResolvedTarget::None,
            wsl_distro: config.wsl_distro.clone(),
            ssh_target_id: config.ssh_target_id.clone(),
            endpoint,
            error: Some(error),
            hint,
            ssh_passphrase_required,
            ssh_key_path,
        };
        *self.status.write().await = next.clone();
        let _ = self.status_tx.send(next.clone());
        next
    }

    pub async fn connect(&self, config: DockerConnectionConfig) -> DockerEngineStatus {
        self.connect_internal(config, false).await
    }

    pub async fn reconnect(&self) -> DockerEngineStatus {
        let config = self
            .last_config
            .read()
            .await
            .clone()
            .unwrap_or_else(|| load_settings().connection);
        self.connect(config).await
    }

    fn connect_internal(
        &self,
        config: DockerConnectionConfig,
        is_bg: bool,
    ) -> std::pin::Pin<Box<dyn std::future::Future<Output = DockerEngineStatus> + Send + '_>> {
        Box::pin(async move {
            let gen = self.connect_generation.fetch_add(1, Ordering::SeqCst) + 1;
            self.clear_reconnect_timer().await;
            *self.last_config.write().await = Some(config.clone());

            if !is_bg {
                self.reconnect_attempt.store(0, Ordering::Relaxed);
                let label = match config.mode {
                    ConnectionMode::Wsl if config.wsl_distro.is_some() => format!(
                        "Connecting · WSL {}",
                        config.wsl_distro.as_deref().unwrap_or("")
                    ),
                    ConnectionMode::Windows => "Connecting · Windows".to_string(),
                    ConnectionMode::Unix => "Connecting · Linux".to_string(),
                    ConnectionMode::Ssh => format!("Connecting · SSH {}", Self::resolve_ssh_label(&config)),
                    ConnectionMode::Custom => "Connecting · Custom".to_string(),
                    _ => "Connecting...".to_string(),
                };
                self.emit_connecting(&config, &label).await;
            }

            self.teardown_connection_only().await;
            if gen != self.connect_generation.load(Ordering::SeqCst) {
                return self.get_status().await;
            }

            let final_status = match config.mode {
                ConnectionMode::Windows => {
                    #[cfg(target_os = "windows")]
                    {
                        self.try_windows(&config, gen, true).await
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        self.try_linux_auto_or_unix(&config, gen).await
                    }
                }
                ConnectionMode::Unix => {
                    #[cfg(not(target_os = "windows"))]
                    {
                        self.try_linux_auto_or_unix(&config, gen).await
                    }
                    #[cfg(target_os = "windows")]
                    {
                        self.set_disconnected(
                            &config,
                            "Unix socket mode is only available on Linux/macOS.".to_string(),
                            Some("Switch to Auto-Detect, Windows Named Pipe, or WSL2 mode in Settings.".to_string()),
                        )
                        .await
                    }
                }
                ConnectionMode::Wsl => {
                    #[cfg_attr(not(target_os = "windows"), allow(unused_mut))]
                    let mut target_distro = config.wsl_distro.clone();
                    #[cfg(target_os = "windows")]
                    if target_distro.is_none() {
                        let distros = list_wsl_distros().await;
                        target_distro = rank_wsl_candidates(&distros, None).into_iter().next();
                    }
                    if let Some(distro) = target_distro {
                        self.try_wsl(&config, &distro, gen, is_bg, true).await
                    } else {
                        self.set_disconnected(
                            &config,
                            "No WSL2 distribution found.".to_string(),
                            Some("Install a WSL2 distribution or switch to Windows/Custom mode in Settings.".to_string()),
                        )
                        .await
                    }
                }
                ConnectionMode::Ssh => {
                    let saved_target = config.ssh_target_id.as_deref().and_then(|id| {
                        load_settings().ssh_targets.into_iter().find(|t| t.id == id)
                    });
                    if let Some(target) = saved_target {
                        let auth_method = config.ssh_auth_method.unwrap_or(target.auth_method);
                        let secret = match auth_method {
                            SshAuthMethod::Password => config
                                .ssh_password
                                .clone()
                                .filter(|s| !s.is_empty())
                                .or_else(|| ssh_secrets::get_password(&target.id)),
                            SshAuthMethod::Key => config
                                .ssh_passphrase
                                .clone()
                                .filter(|s| !s.is_empty())
                                .or_else(|| ssh_secrets::get_passphrase(&target.id)),
                        };
                        if auth_method == SshAuthMethod::Password && secret.is_none() {
                            self.set_disconnected(
                                &config,
                                "No password stored for this SSH target.".to_string(),
                                Some("Enter the SSH password in Settings → Remote SSH Targets to connect.".to_string()),
                            )
                            .await
                        } else {
                            let identity = config.ssh_identity_file.clone().or(target.identity_file);
                            let remote_sock = config.ssh_remote_socket.clone().or(target.remote_socket);
                            self.try_ssh(
                                &config,
                                &target.url,
                                auth_method,
                                identity.as_deref(),
                                secret,
                                remote_sock.as_deref(),
                                Some(&target.name),
                                gen,
                                is_bg,
                            )
                            .await
                        }
                    } else if config.ssh_target_id.is_some()
                        && config
                            .ssh_host
                            .as_deref()
                            .map(str::trim)
                            .unwrap_or("")
                            .is_empty()
                    {
                        self.set_disconnected(
                            &config,
                            "Selected SSH target no longer exists.".to_string(),
                            Some("Add or select an SSH target in Settings.".to_string()),
                        )
                        .await
                    } else {
                        let ssh_url = config.ssh_host.as_deref().unwrap_or("").trim();
                        if ssh_url.is_empty() {
                            self.set_disconnected(
                                &config,
                                "No SSH host configured.".to_string(),
                                Some("Configure an ssh:// target in Settings.".to_string()),
                            )
                            .await
                        } else {
                            let auth_method = config.ssh_auth_method.unwrap_or(SshAuthMethod::Key);
                            let secret = match auth_method {
                                SshAuthMethod::Password => {
                                    config.ssh_password.clone().filter(|s| !s.is_empty())
                                }
                                SshAuthMethod::Key => {
                                    config.ssh_passphrase.clone().filter(|s| !s.is_empty())
                                }
                            };
                            if auth_method == SshAuthMethod::Password && secret.is_none() {
                                self.set_disconnected(
                                    &config,
                                    "Password is required for password authentication.".to_string(),
                                    Some("Enter your SSH password in Settings.".to_string()),
                                )
                                .await
                            } else {
                                self.try_ssh(
                                    &config,
                                    ssh_url,
                                    auth_method,
                                    config.ssh_identity_file.as_deref(),
                                    secret,
                                    config.ssh_remote_socket.as_deref(),
                                    None,
                                    gen,
                                    is_bg,
                                )
                                .await
                            }
                        }
                    }
                }
                ConnectionMode::Custom => {
                    let host = config.custom_host.as_deref().unwrap_or("").trim();
                    if host.is_empty() {
                        self.set_disconnected(
                            &config,
                            "Custom Docker host is empty.".to_string(),
                            Some("Enter a valid ssh://, tcp://, npipe://, or unix:// endpoint in Settings.".to_string()),
                        )
                        .await
                    } else if is_ssh_url(host) {
                        let auth_method = config.ssh_auth_method.unwrap_or(SshAuthMethod::Key);
                        let secret = match auth_method {
                            SshAuthMethod::Password => {
                                config.ssh_password.clone().filter(|s| !s.is_empty())
                            }
                            SshAuthMethod::Key => {
                                config.ssh_passphrase.clone().filter(|s| !s.is_empty())
                            }
                        };
                        self.try_ssh(
                            &config,
                            host,
                            auth_method,
                            config.ssh_identity_file.as_deref(),
                            secret,
                            config.ssh_remote_socket.as_deref(),
                            None,
                            gen,
                            is_bg,
                        )
                        .await
                    } else {
                        self.try_custom(&config, host, gen).await
                    }
                }
                ConnectionMode::Auto => {
                    #[cfg(target_os = "windows")]
                    {
                        let native = self.try_windows(&config, gen, false).await;
                        if native.connected || gen != self.connect_generation.load(Ordering::SeqCst) {
                            native
                        } else {
                            let distros = list_wsl_distros().await;
                            let candidates =
                                rank_wsl_candidates(&distros, config.wsl_distro.as_deref());
                            let mut wsl_result: Option<DockerEngineStatus> = None;
                            for distro in candidates {
                                if gen != self.connect_generation.load(Ordering::SeqCst) {
                                    break;
                                }
                                let attempt =
                                    self.try_wsl(&config, &distro, gen, is_bg, false).await;
                                if attempt.connected {
                                    *self.last_config.write().await = Some(DockerConnectionConfig {
                                        wsl_distro: Some(distro),
                                        ..config.clone()
                                    });
                                    wsl_result = Some(attempt);
                                    break;
                                }
                                wsl_result = Some(attempt);
                            }

                            if gen != self.connect_generation.load(Ordering::SeqCst) {
                                return self.get_status().await;
                            }

                            if let Some(res) = wsl_result.as_ref().filter(|r| r.connected).cloned() {
                                res
                            } else {
                                let err_msg = wsl_result
                                    .and_then(|r| r.error)
                                    .or(native.error)
                                    .unwrap_or_else(|| {
                                        "Could not reach Docker Engine on Windows or WSL2."
                                            .to_string()
                                    });
                                self.set_disconnected(
                                    &config,
                                    err_msg,
                                    Some("Start Docker Desktop on Windows, start the docker service inside WSL2 (sudo service docker start), or switch targets from the Engine Switcher.".to_string()),
                                )
                                .await
                            }
                        }
                    }
                    #[cfg(not(target_os = "windows"))]
                    {
                        self.try_linux_auto_or_unix(&config, gen).await
                    }
                }
            };

            if gen == self.connect_generation.load(Ordering::SeqCst)
                && !final_status.connected
                && final_status.ssh_passphrase_required != Some(true)
            {
                self.schedule_auto_reconnect().await;
            }

            final_status
        })
    }

    #[cfg(target_os = "windows")]
    async fn try_windows(
        &self,
        config: &DockerConnectionConfig,
        gen: u64,
        emit_on_fail: bool,
    ) -> DockerEngineStatus {
        let is_win = cfg!(target_os = "windows");
        let socket_path = if is_win {
            "//./pipe/docker_engine"
        } else {
            "/var/run/docker.sock"
        };

        #[cfg(windows)]
        let client_res = Docker::connect_with_named_pipe(socket_path, 120, API_DEFAULT_VERSION);
        #[cfg(unix)]
        let client_res = Docker::connect_with_unix(socket_path, 120, API_DEFAULT_VERSION);
        #[cfg(not(any(windows, unix)))]
        let client_res: Result<Docker, bollard::errors::Error> =
            Docker::connect_with_http_defaults();

        let attempt = match client_res {
            Ok(client) => client.ping().await.map(|_| client).map_err(|e| e.to_string()),
            Err(e) => Err(e.to_string()),
        };

        match attempt {
            Ok(client) => {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    return self.get_status().await;
                }
                *self.docker.write().await = Some(client.clone());
                self.reconnect_attempt.store(0, Ordering::Relaxed);
                let next = DockerEngineStatus {
                    connected: true,
                    connecting: Some(false),
                    target_label: if is_win {
                        "Windows · docker_engine".to_string()
                    } else {
                        "Unix · docker.sock".to_string()
                    },
                    mode: config.mode,
                    resolved_target: if is_win {
                        ResolvedTarget::Windows
                    } else {
                        ResolvedTarget::Unix
                    },
                    wsl_distro: None,
                    ssh_target_id: None,
                    endpoint: socket_path.to_string(),
                    error: None,
                    hint: None,
                    ssh_passphrase_required: None,
                    ssh_key_path: None,
                };
                *self.status.write().await = next.clone();
                self.start_event_watcher(client, gen).await;
                let _ = self.status_tx.send(next.clone());
                next
            }
            Err(message) => {
                let hint = if is_win {
                    "Ensure Docker Desktop or Docker Engine for Windows is running.".to_string()
                } else {
                    "Ensure the Docker daemon is running and /var/run/docker.sock is accessible."
                        .to_string()
                };
                if emit_on_fail && gen == self.connect_generation.load(Ordering::SeqCst) {
                    return self.set_disconnected(config, message, Some(hint)).await;
                }
                DockerEngineStatus {
                    connected: false,
                    connecting: Some(false),
                    target_label: if is_win {
                        "Windows (Offline)".to_string()
                    } else {
                        "Docker Offline".to_string()
                    },
                    mode: config.mode,
                    resolved_target: ResolvedTarget::None,
                    wsl_distro: None,
                    ssh_target_id: None,
                    endpoint: socket_path.to_string(),
                    error: Some(message),
                    hint: Some(hint),
                    ssh_passphrase_required: None,
                    ssh_key_path: None,
                }
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    async fn try_unix_socket(
        &self,
        config: &DockerConnectionConfig,
        socket_path: &str,
        label: &str,
        gen: u64,
    ) -> Result<DockerEngineStatus, String> {
        #[cfg(unix)]
        let client_res = Docker::connect_with_unix(socket_path, 120, API_DEFAULT_VERSION);
        #[cfg(not(unix))]
        let client_res: Result<Docker, bollard::errors::Error> =
            Docker::connect_with_http_defaults();

        let client = client_res.map_err(|e| e.to_string())?;
        client.ping().await.map_err(|e| e.to_string())?;

        if gen != self.connect_generation.load(Ordering::SeqCst) {
            return Ok(self.get_status().await);
        }
        *self.docker.write().await = Some(client.clone());
        self.reconnect_attempt.store(0, Ordering::Relaxed);
        let next = DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: label.to_string(),
            mode: config.mode,
            resolved_target: ResolvedTarget::Unix,
            wsl_distro: None,
            ssh_target_id: None,
            endpoint: format!("unix://{socket_path}"),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        *self.status.write().await = next.clone();
        self.start_event_watcher(client, gen).await;
        let _ = self.status_tx.send(next.clone());
        Ok(next)
    }

    #[cfg(not(target_os = "windows"))]
    async fn try_linux_auto_or_unix(
        &self,
        config: &DockerConnectionConfig,
        gen: u64,
    ) -> DockerEngineStatus {
        if config.mode == ConnectionMode::Auto {
            if let Ok(docker_host) = std::env::var("DOCKER_HOST") {
                let trimmed = docker_host.trim();
                if is_ssh_url(trimmed) {
                    let res = self
                        .try_ssh(
                            config,
                            trimmed,
                            SshAuthMethod::Key,
                            None,
                            None,
                            None,
                            None,
                            gen,
                            false,
                        )
                        .await;
                    if res.connected || gen != self.connect_generation.load(Ordering::SeqCst) {
                        return res;
                    }
                } else if trimmed.starts_with("tcp://")
                    || trimmed.starts_with("http://")
                    || trimmed.starts_with("https://")
                {
                    let res = self.try_custom(config, trimmed, gen).await;
                    if res.connected || gen != self.connect_generation.load(Ordering::SeqCst) {
                        return res;
                    }
                }
            }
        }

        let candidates = discover_linux_unix_sockets();
        let mut first_error: Option<(String, String)> = None;

        for (socket_path, label) in &candidates {
            if gen != self.connect_generation.load(Ordering::SeqCst) {
                return self.get_status().await;
            }
            match self.try_unix_socket(config, socket_path, label, gen).await {
                Ok(status) => return status,
                Err(err) => {
                    if first_error.is_none() {
                        first_error = Some((socket_path.clone(), err));
                    }
                }
            }
        }

        let (failed_sock, err_msg) = first_error.unwrap_or_else(|| {
            (
                "/var/run/docker.sock".to_string(),
                "Could not reach Docker Engine.".to_string(),
            )
        });
        let hint = linux_socket_error_hint(&failed_sock, &err_msg);
        self.set_disconnected(config, err_msg, Some(hint)).await
    }

    async fn try_wsl(
        &self,
        config: &DockerConnectionConfig,
        distro: &str,
        gen: u64,
        is_bg: bool,
        emit_on_fail: bool,
    ) -> DockerEngineStatus {
        if !is_bg && gen == self.connect_generation.load(Ordering::SeqCst) {
            let mut c = config.clone();
            c.wsl_distro = Some(distro.to_string());
            self.emit_connecting(&c, &format!("Waking WSL · {distro}..."))
                .await;
        }

        wait_for_wsl_docker_ready(distro, if is_bg { 6000 } else { 12000 }).await;
        if gen != self.connect_generation.load(Ordering::SeqCst) {
            return self.get_status().await;
        }

        let bridge = match WslDockerBridge::start(distro.to_string()).await {
            Ok(b) => b,
            Err(e) => {
                if emit_on_fail && gen == self.connect_generation.load(Ordering::SeqCst) {
                    let mut c = config.clone();
                    c.wsl_distro = Some(distro.to_string());
                    return self.set_disconnected(&c, e, None).await;
                }
                return DockerEngineStatus {
                    connected: false,
                    connecting: Some(false),
                    target_label: format!("WSL · {distro} (Offline)"),
                    mode: config.mode,
                    resolved_target: ResolvedTarget::None,
                    wsl_distro: Some(distro.to_string()),
                    ssh_target_id: None,
                    endpoint: format!("wsl://{distro}/var/run/docker.sock"),
                    error: Some(e),
                    hint: None,
                    ssh_passphrase_required: None,
                    ssh_key_path: None,
                };
            }
        };

        let url = format!("http://127.0.0.1:{}", bridge.port());
        let client_res = connect_pooled_http(&url, 120);
        let mut last_err = String::from("Docker daemon did not respond to ping");
        let mut connected_client: Option<Docker> = None;

        if let Ok(client) = client_res {
            for attempt in 0..6 {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    bridge.close().await;
                    return self.get_status().await;
                }
                match client.ping().await {
                    Ok(_) => {
                        connected_client = Some(client);
                        break;
                    }
                    Err(e) => {
                        last_err = e.to_string();
                        if attempt < 5 {
                            sleep(Duration::from_millis(750)).await;
                        }
                    }
                }
            }
        } else if let Err(e) = client_res {
            last_err = e.to_string();
        }

        if let Some(client) = connected_client {
            if gen != self.connect_generation.load(Ordering::SeqCst) {
                bridge.close().await;
                return self.get_status().await;
            }
            *self.wsl_bridge.lock().await = Some(bridge);
            *self.docker.write().await = Some(client.clone());
            self.reconnect_attempt.store(0, Ordering::Relaxed);
            let next = DockerEngineStatus {
                connected: true,
                connecting: Some(false),
                target_label: format!("WSL · {distro}"),
                mode: config.mode,
                resolved_target: ResolvedTarget::Wsl,
                wsl_distro: Some(distro.to_string()),
                ssh_target_id: None,
                endpoint: format!("wsl://{distro}/var/run/docker.sock"),
                error: None,
                hint: None,
                ssh_passphrase_required: None,
                ssh_key_path: None,
            };
            *self.status.write().await = next.clone();
            self.start_event_watcher(client, gen).await;
            let _ = self.status_tx.send(next.clone());
            next
        } else {
            bridge.close().await;
            let hint = format!(
                "Verify Docker is running in WSL2 ({distro}) and that socat or python3 is installed."
            );
            if emit_on_fail && gen == self.connect_generation.load(Ordering::SeqCst) {
                let mut c = config.clone();
                c.wsl_distro = Some(distro.to_string());
                return self.set_disconnected(&c, last_err, Some(hint)).await;
            }
            DockerEngineStatus {
                connected: false,
                connecting: Some(false),
                target_label: format!("WSL · {distro} (Offline)"),
                mode: config.mode,
                resolved_target: ResolvedTarget::None,
                wsl_distro: Some(distro.to_string()),
                ssh_target_id: None,
                endpoint: format!("wsl://{distro}/var/run/docker.sock"),
                error: Some(last_err),
                hint: Some(hint),
                ssh_passphrase_required: None,
                ssh_key_path: None,
            }
        }
    }

    async fn try_custom(
        &self,
        config: &DockerConnectionConfig,
        custom_host: &str,
        gen: u64,
    ) -> DockerEngineStatus {
        let res = match connect_docker_endpoint(custom_host) {
            Ok(client) => client.ping().await.map(|_| client).map_err(|e| e.to_string()),
            Err(e) => Err(e),
        };
        match res {
            Ok(client) => {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    return self.get_status().await;
                }
                *self.docker.write().await = Some(client.clone());
                self.reconnect_attempt.store(0, Ordering::Relaxed);
                let next = DockerEngineStatus {
                    connected: true,
                    connecting: Some(false),
                    target_label: format!("Custom · {custom_host}"),
                    mode: config.mode,
                    resolved_target: ResolvedTarget::Custom,
                    wsl_distro: None,
                    ssh_target_id: None,
                    endpoint: custom_host.to_string(),
                    error: None,
                    hint: None,
                    ssh_passphrase_required: None,
                    ssh_key_path: None,
                };
                *self.status.write().await = next.clone();
                self.start_event_watcher(client, gen).await;
                let _ = self.status_tx.send(next.clone());
                next
            }
            Err(err) => {
                self.set_disconnected(
                    config,
                    err,
                    Some(format!(
                        "Verify the Docker daemon is reachable at {custom_host}."
                    )),
                )
                .await
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn try_ssh(
        &self,
        config: &DockerConnectionConfig,
        ssh_url: &str,
        auth_method: SshAuthMethod,
        identity_file: Option<&str>,
        secret: Option<String>,
        remote_socket: Option<&str>,
        display_name: Option<&str>,
        gen: u64,
        is_bg: bool,
    ) -> DockerEngineStatus {
        let parsed = match parse_ssh_url(ssh_url, identity_file, remote_socket) {
            Ok(s) => s,
            Err(err) => {
                return self
                    .set_disconnected(
                        config,
                        err,
                        Some("Use ssh://[user@]host[:port][/var/run/docker.sock] format.".to_string()),
                    )
                    .await;
            }
        };
        let spec = parsed.with_auth(auth_method, secret);

        let label = display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| spec.display_label());

        if !is_bg && gen == self.connect_generation.load(Ordering::SeqCst) {
            self.emit_connecting(config, &format!("SSH · {label} (Tunneling...)"))
                .await;
        }

        let mut bridge = match SshDockerBridge::start_tunnel(
            spec.clone(),
            if is_bg { 8000 } else { 15000 },
        )
        .await
        {
            Ok(b) => b,
            Err(err) => {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    return self.get_status().await;
                }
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
                            return self
                                .set_disconnected_with_ssh_auth(
                                    config,
                                    msg,
                                    Some(hint),
                                    Some(true),
                                    (!key_path.is_empty()).then_some(key_path),
                                )
                                .await;
                        }
                        SshKeyAuthDiagnosis::BadKeyPermissions { detail, hint }
                        | SshKeyAuthDiagnosis::UnsupportedKeyFormat { detail, hint }
                        | SshKeyAuthDiagnosis::AskpassFailed { detail, hint }
                        | SshKeyAuthDiagnosis::PublicKeyRejected { detail, hint } => {
                            return self.set_disconnected(config, detail, Some(hint)).await;
                        }
                    }
                }
                let hint = ssh_error_hint(&spec, &err, false);
                return self.set_disconnected(config, err, Some(hint)).await;
            }
        };

        if gen != self.connect_generation.load(Ordering::SeqCst) {
            bridge.close().await;
            return self.get_status().await;
        }

        let ping_port = |port: u16| async move {
            let url = format!("http://127.0.0.1:{port}");
            let client = connect_pooled_http(&url, 120)?;
            let mut last_err = String::from("Docker daemon did not respond to ping");
            for attempt in 0..2 {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    return Err("__STALE__".to_string());
                }
                match tokio::time::timeout(Duration::from_secs(5), client.ping()).await {
                    Ok(Ok(_)) => return Ok(client),
                    Ok(Err(e)) => last_err = e.to_string(),
                    Err(_) => last_err = "Docker Engine ping timed out over SSH tunnel.".to_string(),
                }
                if attempt == 0 {
                    sleep(Duration::from_millis(300)).await;
                }
            }
            Err(last_err)
        };

        let mut ping_res = ping_port(bridge.port()).await;
        if ping_res.is_err() && gen == self.connect_generation.load(Ordering::SeqCst) {
            let stderr = bridge.recent_stderr().await;
            if is_forwarding_prohibited(&stderr) {
                bridge.close().await;
                match SshDockerBridge::start_dial_stdio_fallback(spec.clone()).await {
                    Ok(fallback) => {
                        bridge = fallback;
                        ping_res = ping_port(bridge.port()).await;
                    }
                    Err(fallback_err) => {
                        let hint = ssh_error_hint(&spec, &fallback_err, true);
                        return self.set_disconnected(config, fallback_err, Some(hint)).await;
                    }
                }
            }
        }

        match ping_res {
            Ok(client) => {
                if gen != self.connect_generation.load(Ordering::SeqCst) {
                    bridge.close().await;
                    return self.get_status().await;
                }
                *self.ssh_bridge.lock().await = Some(bridge);
                *self.docker.write().await = Some(client.clone());
                self.reconnect_attempt.store(0, Ordering::Relaxed);
                let next = DockerEngineStatus {
                    connected: true,
                    connecting: Some(false),
                    target_label: format!("SSH · {label}"),
                    mode: config.mode,
                    resolved_target: ResolvedTarget::Ssh,
                    wsl_distro: None,
                    ssh_target_id: config.ssh_target_id.clone(),
                    endpoint: spec.canonical_url(),
                    error: None,
                    hint: None,
                    ssh_passphrase_required: None,
                    ssh_key_path: None,
                };
                *self.status.write().await = next.clone();
                self.start_event_watcher(client, gen).await;
                let _ = self.status_tx.send(next.clone());
                next
            }
            Err(err) => {
                let stderr = bridge.recent_stderr().await;
                bridge.close().await;
                if gen != self.connect_generation.load(Ordering::SeqCst) || err == "__STALE__" {
                    return self.get_status().await;
                }
                let combined = if stderr.trim().is_empty() {
                    err
                } else {
                    format!("{err} ({})", stderr.trim())
                };
                let hint = ssh_error_hint(&spec, &combined, true);
                self.set_disconnected(config, combined, Some(hint)).await
            }
        }
    }

    async fn start_event_watcher(&self, watched_docker: Docker, gen: u64) {
        let mut guard = self.event_task.lock().await;
        if let Some(handle) = guard.take() {
            handle.abort();
        }

        let mgr = self.clone();
        let handle = tokio::spawn(async move {
            loop {
                if gen != mgr.connect_generation.load(Ordering::SeqCst) {
                    break;
                }
                let mut stream = watched_docker.events(None);
                while let Some(item) = stream.next().await {
                    match item {
                        Ok(evt) => {
                            let msg = DockerEventMessage {
                                event_type: evt
                                    .typ
                                    .map(|t| format!("{t:?}").to_lowercase())
                                    .unwrap_or_else(|| "system".to_string()),
                                action: evt.action.unwrap_or_else(|| "unknown".to_string()),
                                id: evt.actor.and_then(|a| a.id),
                                time: evt
                                    .time
                                    .unwrap_or_else(|| chrono::Utc::now().timestamp()),
                            };
                            {
                                let mut ring = mgr.recent_events.write().await;
                                if ring.len() >= 200 {
                                    ring.pop_back();
                                }
                                ring.push_front(msg.clone());
                            }
                            let _ = mgr.event_tx.send(msg);
                        }
                        Err(_) => break,
                    }
                }

                if gen != mgr.connect_generation.load(Ordering::SeqCst)
                    || !mgr.status.read().await.connected
                {
                    break;
                }

                let mut ping_ok = false;
                for attempt in 0..2 {
                    if let Ok(Ok(_)) =
                        tokio::time::timeout(Duration::from_secs(5), watched_docker.ping()).await
                    {
                        ping_ok = true;
                        break;
                    }
                    if attempt == 0 {
                        sleep(Duration::from_secs(1)).await;
                    }
                }

                if ping_ok {
                    sleep(Duration::from_secs(1)).await;
                    continue;
                }

                if gen == mgr.connect_generation.load(Ordering::SeqCst)
                    && mgr.status.read().await.connected
                {
                    let st = mgr.status.read().await.clone();
                    let cfg = mgr
                        .last_config
                        .read()
                        .await
                        .clone()
                        .unwrap_or(DockerConnectionConfig {
                            mode: st.mode,
                            wsl_distro: st.wsl_distro,
                            ssh_target_id: st.ssh_target_id,
                            ..Default::default()
                        });
                    mgr.set_disconnected(
                        &cfg,
                        "Docker Engine connection lost.".to_string(),
                        Some("Reconnecting automatically...".to_string()),
                    )
                    .await;
                    mgr.schedule_auto_reconnect().await;
                }
                break;
            }
        });
        *guard = Some(handle);
    }

    async fn teardown_connection_only(&self) {
        if let Some(handle) = self.event_task.lock().await.take() {
            handle.abort();
        }
        if let Some(bridge) = self.wsl_bridge.lock().await.take() {
            bridge.close().await;
        }
        if let Some(bridge) = self.ssh_bridge.lock().await.take() {
            bridge.close().await;
        }
        *self.docker.write().await = None;
    }

    pub async fn teardown(&self) {
        self.connect_generation.fetch_add(1, Ordering::SeqCst);
        self.clear_reconnect_timer().await;
        self.teardown_connection_only().await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn discovers_linux_sockets_in_priority_order() {
        let sockets = discover_linux_unix_sockets_from(
            Some("unix:///run/custom/docker.sock"),
            Some("/run/user/1000/"),
        );
        assert_eq!(
            sockets,
            vec![
                (
                    "/run/custom/docker.sock".to_string(),
                    "Linux · DOCKER_HOST".to_string()
                ),
                (
                    "/var/run/docker.sock".to_string(),
                    "Linux · docker.sock".to_string()
                ),
                (
                    "/run/user/1000/docker.sock".to_string(),
                    "Linux · Rootless".to_string()
                ),
            ]
        );

        let deduped = discover_linux_unix_sockets_from(Some("unix:///var/run/docker.sock"), None);
        assert_eq!(deduped.len(), 1);
        assert_eq!(deduped[0].0, "/var/run/docker.sock");
    }

    #[test]
    fn formats_actionable_linux_socket_hints() {
        let perm = linux_socket_error_hint("/var/run/docker.sock", "Permission denied (os error 13)");
        assert!(perm.contains("usermod -aG docker"));

        let missing = linux_socket_error_hint("/var/run/docker.sock", "No such file or directory");
        assert!(missing.contains("systemctl enable --now docker"));
    }
}
