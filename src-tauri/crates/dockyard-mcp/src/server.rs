use rmcp::{
    ErrorData,
    handler::server::wrapper::Parameters,
    model::{CallToolResult, ContentBlock, TextContent},
    schemars, tool, tool_router,
};
use serde::{Deserialize, Serialize};

use dockyard_core::infrastructure::docker_client::DockerClientManager;
use dockyard_core::infrastructure::wsl::list_wsl_distros;
use dockyard_core::services::container_fs::{
    delete_container_file, exec_command_in_container, export_container_path,
    get_container_changes, get_container_health, get_container_mounts, get_container_top,
    import_host_path_to_container, list_container_files, read_container_file,
    write_container_file,
};
use dockyard_core::services::containers::{
    commit_container, create_and_start_container, inspect_container, list_containers,
    pause_container, prune_containers, remove_container, rename_container, restart_container,
    start_container, stop_container, unpause_container,
};
use dockyard_core::services::daemon_config::{get_daemon_config, restart_daemon, save_daemon_config};
use dockyard_core::services::engine_updater::EngineUpdateRuntime;
use dockyard_core::services::images::{
    get_image_history, inspect_image, list_images, prune_images, pull_image, remove_image,
    tag_image,
};
use dockyard_core::services::logs::{
    query_container_logs, search_container_logs, summarize_container_logs,
};
use dockyard_core::services::networks::{
    connect_container_to_network, create_network, disconnect_container_from_network,
    inspect_network, list_networks, prune_networks, remove_network,
};
use dockyard_core::services::redaction::{
    redact_file_read_result, redact_json_value, redact_text,
};
use dockyard_core::services::stacks::StackRuntime;
use dockyard_core::services::system::{get_disk_usage, get_engine_stats_snapshot, get_system_info};
use dockyard_core::services::volume_fs::{
    clone_volume, delete_volume_file, exec_in_volume, export_volume_archive,
    get_volume_containers, import_volume_archive, list_volume_files, read_volume_file,
    write_volume_file,
};
use dockyard_core::services::volumes::{
    create_volume, inspect_volume, list_volumes, prune_volumes, remove_volume,
};
use dockyard_domain::{
    ConnectionMode, CreateNetworkRequest, CreateStackRequest, CreateVolumeRequest,
    DeleteStackRequest, DockerConnectionConfig, FsReadFileOptions, FsWriteFileRequest, LogLevel,
    LogQueryRequest, LogSearchRequest, LogSummaryRequest, McpRiskSeverity, NetworkConnectOptions,
    ResolvedTarget, RunContainerRequest, RunEnvVar, RunPortBinding, RunVolumeMount,
    SaveDaemonConfigRequest, SshAuthMethod, StackDownOptions, StackUpOptions, TimeSpec,
    UpdateStackRequest, VolumeExecOptions,
};

use crate::approval::McpSafetyContext;
use crate::policy::{DestructiveToolMeta, container_host_mount_meta, destructive_tool_meta};

#[derive(Clone)]
pub struct HarborMcpServer {
    pub docker: DockerClientManager,
    pub volume_pool: dockyard_core::services::volume_fs::VolumeHelperPool,
    pub stacks: StackRuntime,
    pub engine_updater: EngineUpdateRuntime,
    pub safety: McpSafetyContext,
}

fn err_tool(msg: impl Into<String>) -> ErrorData {
    ErrorData::internal_error(msg.into(), None)
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct EmptyParams {}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct EngineUpdateCheckParams {
    pub refresh_repo: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct SwitchEngineParams {
    pub mode: String,
    pub wsl_distro: Option<String>,
    pub custom_host: Option<String>,
    pub ssh_target_id: Option<String>,
    pub ssh_host: Option<String>,
    pub ssh_auth_method: Option<String>,
    pub ssh_identity_file: Option<String>,
    pub ssh_remote_socket: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct RecentEventsParams {
    pub limit: Option<usize>,
    #[serde(rename = "type")]
    pub event_type: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct WslDistroOptParams {
    pub wsl_distro: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct SaveDaemonConfigParams {
    pub content: String,
    pub restart: Option<bool>,
    pub wsl_distro: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct IdParams {
    pub id: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RemoveIdParams {
    pub id: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RenameContainerParams {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct CreateContainerParams {
    pub image: String,
    pub name: Option<String>,
    pub ports: Option<Vec<RunPortBindingJson>>,
    pub env: Option<Vec<RunEnvVarJson>>,
    pub volumes: Option<Vec<RunVolumeMountJson>>,
    pub restart_policy: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RunPortBindingJson {
    pub host_port: String,
    pub container_port: String,
    pub protocol: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RunEnvVarJson {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RunVolumeMountJson {
    pub host_path: String,
    pub container_path: String,
    pub read_only: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerExecParams {
    pub id: String,
    pub cmd: String,
    pub workdir: Option<String>,
    pub user: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerLogsParams {
    pub id: String,
    pub tail: Option<usize>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct CommitContainerParams {
    pub id: String,
    pub repo: String,
    pub tag: Option<String>,
    pub comment: Option<String>,
    pub author: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerFilesListParams {
    pub id: String,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerFileReadParams {
    pub id: String,
    pub path: String,
    pub max_bytes: Option<usize>,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerFileWriteParams {
    pub id: String,
    pub path: String,
    pub content: String,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerFileDeleteParams {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerCopyFromHostParams {
    pub id: String,
    pub host_src_path: String,
    pub container_dest_dir: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerCopyToHostParams {
    pub id: String,
    pub container_path: String,
    pub host_dest_path: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct ContainerTopParams {
    pub id: String,
    pub ps_args: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct LogsQueryParams {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub tail_per_container: Option<usize>,
    pub max_lines: Option<usize>,
    pub stream: Option<String>,
    pub levels: Option<Vec<LogLevel>>,
    pub sort: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct LogsSearchParams {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub tail_per_container: Option<usize>,
    pub max_matches: Option<usize>,
    pub stream: Option<String>,
    pub levels: Option<Vec<LogLevel>>,
    pub query: Option<String>,
    pub regex: Option<bool>,
    pub case_sensitive: Option<bool>,
    pub exclude: Option<String>,
    pub exclude_regex: Option<bool>,
    pub context_lines: Option<usize>,
    pub sort: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema, Default)]
pub struct LogsSummaryParams {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<String>,
    pub until: Option<String>,
    pub tail_per_container: Option<usize>,
    pub include_warnings: Option<bool>,
    pub max_groups: Option<usize>,
    pub max_recent_errors: Option<usize>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct TagImageParams {
    pub id: String,
    pub repo: String,
    pub tag: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct PullImageParams {
    pub image_ref: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct CreateNetworkParams {
    pub name: String,
    pub driver: Option<String>,
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub internal: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct NetworkConnectParams {
    pub network_id: String,
    pub container_id: String,
    pub aliases: Option<Vec<String>>,
    pub ipv4_address: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct NetworkDisconnectParams {
    pub network_id: String,
    pub container_id: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct NameParams {
    pub name: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct CreateVolumeParams {
    pub name: String,
    pub driver: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct RemoveVolumeParams {
    pub name: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeFilesListParams {
    pub name: String,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeFileReadParams {
    pub name: String,
    pub path: String,
    pub max_bytes: Option<usize>,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeFileWriteParams {
    pub name: String,
    pub path: String,
    pub content: String,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeFileDeleteParams {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeExecParams {
    pub name: String,
    pub cmd: String,
    pub subpath: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeExportParams {
    pub name: String,
    pub host_dest_path: String,
    pub subpath: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeImportParams {
    pub name: String,
    pub host_src_path: String,
    pub target_subpath: Option<String>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct VolumeCloneParams {
    pub source_name: String,
    pub target_name: String,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct StackCreateParams {
    pub name: String,
    pub source_type: String,
    pub compose_yaml: Option<String>,
    pub env_content: Option<String>,
    pub compose_file_path: Option<String>,
    pub env_file_path: Option<String>,
    pub auto_start: Option<bool>,
    pub launch_now: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct StackUpdateParams {
    pub id: String,
    pub name: Option<String>,
    pub compose_yaml: Option<String>,
    pub env_content: Option<String>,
    pub compose_file_path: Option<String>,
    pub env_file_path: Option<String>,
    pub auto_start: Option<bool>,
    pub redeploy: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct StackUpParams {
    pub id: String,
    pub build: Option<bool>,
    pub pull: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct StackDownParams {
    pub id: String,
    pub remove_volumes: Option<bool>,
}

#[derive(Debug, Deserialize, Serialize, schemars::JsonSchema)]
pub struct StackDeleteParams {
    pub id: String,
    pub down_first: Option<bool>,
    pub remove_volumes: Option<bool>,
}

#[tool_router(server_handler)]
impl HarborMcpServer {
    pub fn new(
        docker: DockerClientManager,
        volume_pool: dockyard_core::services::volume_fs::VolumeHelperPool,
        stacks: StackRuntime,
        engine_updater: EngineUpdateRuntime,
        safety: McpSafetyContext,
    ) -> Self {
        Self {
            docker,
            volume_pool,
            stacks,
            engine_updater,
            safety,
        }
    }

    async fn json_ok<T: serde::Serialize>(&self, val: &T) -> Result<CallToolResult, ErrorData> {
        let raw_val =
            serde_json::to_value(val).map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        let final_val = if self.safety.should_redact().await {
            redact_json_value(raw_val).value
        } else {
            raw_val
        };
        let text = serde_json::to_string_pretty(&final_val)
            .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
        Ok(CallToolResult::success(vec![ContentBlock::Text(
            TextContent::new(text),
        )]))
    }

    async fn text_ok(&self, msg: impl Into<String>) -> Result<CallToolResult, ErrorData> {
        let raw = msg.into();
        let text = if self.safety.should_redact().await {
            redact_text(&raw).value
        } else {
            raw
        };
        Ok(CallToolResult::success(vec![ContentBlock::Text(
            TextContent::new(text),
        )]))
    }

    fn blocked_result(msg: String) -> CallToolResult {
        CallToolResult::error(vec![ContentBlock::Text(TextContent::new(msg))])
    }

    async fn guard_with_meta(
        &self,
        tool_name: &str,
        meta: DestructiveToolMeta,
        summary: String,
        arguments: serde_json::Value,
    ) -> Result<Option<CallToolResult>, ErrorData> {
        let status = self.docker.get_status().await;
        let is_remote_target = matches!(
            status.resolved_target,
            ResolvedTarget::Ssh | ResolvedTarget::Custom
        );
        match self
            .safety
            .check_approval(
                tool_name,
                meta.category,
                meta.severity,
                summary,
                meta.impact,
                arguments,
                status.target_label,
                is_remote_target,
            )
            .await
        {
            Ok(()) => Ok(None),
            Err(msg) => Ok(Some(Self::blocked_result(msg))),
        }
    }

    async fn guard_destructive(
        &self,
        tool_name: &str,
        summary: String,
        arguments: serde_json::Value,
        severity_override: Option<McpRiskSeverity>,
        impact_override: Option<&'static str>,
    ) -> Result<Option<CallToolResult>, ErrorData> {
        let Some(mut meta) = destructive_tool_meta(tool_name) else {
            return Ok(None);
        };
        if let Some(sev) = severity_override {
            meta.severity = sev;
        }
        if let Some(imp) = impact_override {
            meta.impact = imp;
        }
        self.guard_with_meta(tool_name, meta, summary, arguments)
            .await
    }

    // --- Engine ---
    #[tool(
        name = "engine_status",
        description = "Get current Docker Engine connection status.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_status(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&self.docker.get_status().await).await
    }

    #[tool(
        name = "engine_info",
        description = "Get Docker Engine system info and version.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_info(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_system_info(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "engine_disk_usage",
        description = "Get Docker disk usage breakdown.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_disk_usage(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_disk_usage(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "engine_stats_snapshot",
        description = "Sample live CPU, memory, network, and disk I/O across running containers.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_stats_snapshot(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_engine_stats_snapshot(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "engine_update_check",
        description = "Check if a newer Docker Engine release is available for the active target, including detected package manager, companion packages, and upgrade guidance.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_update_check(
        &self,
        Parameters(p): Parameters<EngineUpdateCheckParams>,
    ) -> Result<CallToolResult, ErrorData> {
        let res = self
            .engine_updater
            .check_for_updates(&self.docker, p.refresh_repo.unwrap_or(false))
            .await
            .map_err(err_tool)?;
        self.json_ok(&res).await
    }

    #[tool(
        name = "engine_list_wsl_distros",
        description = "List installed WSL2 distributions and check Docker socket availability.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_list_wsl_distros(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_wsl_distros().await).await
    }

    #[tool(
        name = "engine_list_ssh_targets",
        description = "List saved SSH remote Docker Engine targets configured in Dockyard.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_list_ssh_targets(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&dockyard_core::config::settings::load_settings().ssh_targets)
            .await
    }

    #[tool(
        name = "engine_switch_connection",
        description = "Switch Docker Engine target (auto, windows, wsl, unix, ssh, custom).",
        annotations(destructive_hint = true)
    )]
    async fn engine_switch_connection(&self, Parameters(p): Parameters<SwitchEngineParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "engine_switch_connection",
                format!("Switch Docker Engine connection mode to `{}`", p.mode),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        let mode = match p.mode.to_lowercase().as_str() {
            "windows" => ConnectionMode::Windows,
            "wsl" => ConnectionMode::Wsl,
            "unix" => ConnectionMode::Unix,
            "ssh" => ConnectionMode::Ssh,
            "custom" => ConnectionMode::Custom,
            _ => ConnectionMode::Auto,
        };
        let ssh_auth_method = p.ssh_auth_method.as_deref().map(|s| {
            if s.eq_ignore_ascii_case("password") {
                SshAuthMethod::Password
            } else {
                SshAuthMethod::Key
            }
        });
        let status = self.docker.connect(DockerConnectionConfig {
            mode,
            wsl_distro: p.wsl_distro,
            custom_host: p.custom_host,
            ssh_target_id: p.ssh_target_id,
            ssh_host: p.ssh_host,
            ssh_auth_method,
            ssh_identity_file: p.ssh_identity_file,
            ssh_remote_socket: p.ssh_remote_socket,
            ssh_password: None,
            ssh_passphrase: None,
        }).await;
        self.json_ok(&status).await
    }

    #[tool(
        name = "engine_events_recent",
        description = "Get recent Docker Engine events.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_events_recent(&self, Parameters(p): Parameters<RecentEventsParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&self.docker.get_recent_events(p.limit.unwrap_or(50), p.event_type.as_deref()).await)
            .await
    }

    #[tool(
        name = "engine_daemon_config_get",
        description = "Read daemon.json configuration for the active target or specified WSL distro.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn engine_daemon_config_get(&self, Parameters(p): Parameters<WslDistroOptParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_daemon_config(&self.docker, p.wsl_distro.as_deref()).await)
            .await
    }

    #[tool(
        name = "engine_daemon_config_save",
        description = "Validate and save daemon.json, optionally restarting the daemon.",
        annotations(destructive_hint = true)
    )]
    async fn engine_daemon_config_save(&self, Parameters(p): Parameters<SaveDaemonConfigParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "engine_daemon_config_save",
                format!(
                    "Save daemon.json{}",
                    if p.restart.unwrap_or(false) { " and restart Docker daemon" } else { "" }
                ),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(
            &save_daemon_config(
                &self.docker,
                SaveDaemonConfigRequest {
                    content: p.content,
                    restart: p.restart,
                    wsl_distro: p.wsl_distro,
                },
            )
            .await,
        )
        .await
    }

    #[tool(
        name = "engine_daemon_restart",
        description = "Restart the Docker daemon.",
        annotations(destructive_hint = true)
    )]
    async fn engine_daemon_restart(&self, Parameters(p): Parameters<WslDistroOptParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "engine_daemon_restart",
                "Restart the Docker daemon".to_string(),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&restart_daemon(&self.docker, p.wsl_distro.as_deref()).await)
            .await
    }

    // --- Containers ---
    #[tool(
        name = "containers_list",
        description = "List all Docker containers.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn containers_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_containers(&self.docker, false).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_inspect",
        description = "Inspect a container by ID or name.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&inspect_container(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_create_and_start",
        description = "Create and start a new Docker container.",
        annotations(destructive_hint = false)
    )]
    async fn container_create_and_start(&self, Parameters(p): Parameters<CreateContainerParams>) -> Result<CallToolResult, ErrorData> {
        if p.volumes.as_ref().is_some_and(|v| !v.is_empty()) {
            let args = serde_json::to_value(&p).unwrap_or_default();
            if let Some(blocked) = self
                .guard_with_meta(
                    "container_create_and_start",
                    container_host_mount_meta(),
                    format!("Create & start `{}` with host volume mount(s)", p.image),
                    args,
                )
                .await?
            {
                return Ok(blocked);
            }
        }
        let req = RunContainerRequest {
            image: p.image,
            name: p.name,
            ports: p.ports.unwrap_or_default().into_iter().map(|x| RunPortBinding { host_port: x.host_port, container_port: x.container_port, protocol: x.protocol }).collect(),
            env: p.env.unwrap_or_default().into_iter().map(|x| RunEnvVar { key: x.key, value: x.value }).collect(),
            volumes: p.volumes.unwrap_or_default().into_iter().map(|x| RunVolumeMount { host_path: x.host_path, container_path: x.container_path, read_only: x.read_only }).collect(),
            restart_policy: p.restart_policy,
        };
        self.json_ok(&create_and_start_container(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_start",
        description = "Start a stopped container.",
        annotations(destructive_hint = false)
    )]
    async fn container_start(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        start_container(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Container started").await
    }

    #[tool(
        name = "container_stop",
        description = "Gracefully stop a running container.",
        annotations(destructive_hint = false)
    )]
    async fn container_stop(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        stop_container(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Container stopped").await
    }

    #[tool(
        name = "container_restart",
        description = "Restart a container.",
        annotations(destructive_hint = false)
    )]
    async fn container_restart(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        restart_container(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Container restarted").await
    }

    #[tool(
        name = "container_pause",
        description = "Pause all processes within a running container.",
        annotations(destructive_hint = false)
    )]
    async fn container_pause(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        pause_container(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Container paused").await
    }

    #[tool(
        name = "container_unpause",
        description = "Unpause a paused container.",
        annotations(destructive_hint = false)
    )]
    async fn container_unpause(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        unpause_container(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Container unpaused").await
    }

    #[tool(
        name = "container_remove",
        description = "Remove a container.",
        annotations(destructive_hint = true)
    )]
    async fn container_remove(&self, Parameters(p): Parameters<RemoveIdParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_remove",
                format!(
                    "Remove container `{}`{}",
                    p.id,
                    if p.force.unwrap_or(false) { " (force)" } else { "" }
                ),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        remove_container(&self.docker, &p.id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        self.text_ok("Container removed").await
    }

    #[tool(
        name = "container_rename",
        description = "Rename a container.",
        annotations(destructive_hint = false)
    )]
    async fn container_rename(&self, Parameters(p): Parameters<RenameContainerParams>) -> Result<CallToolResult, ErrorData> {
        rename_container(&self.docker, &p.id, &p.name).await.map_err(err_tool)?;
        self.text_ok("Container renamed").await
    }

    #[tool(
        name = "containers_prune",
        description = "Remove all stopped containers.",
        annotations(destructive_hint = true)
    )]
    async fn containers_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        if let Some(blocked) = self
            .guard_destructive(
                "containers_prune",
                "Prune all stopped containers".to_string(),
                serde_json::json!({}),
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&prune_containers(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_exec",
        description = "Execute a non-interactive command inside a running container.",
        annotations(destructive_hint = true)
    )]
    async fn container_exec(&self, Parameters(p): Parameters<ContainerExecParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_exec",
                format!("Execute command in container `{}`: {}", p.id, p.cmd),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        let res = exec_command_in_container(&self.docker, &p.id, vec!["sh".into(), "-c".into(), p.cmd], p.workdir.as_deref(), None, p.user.as_deref(), p.timeout_ms).await.map_err(err_tool)?;
        self.json_ok(&res).await
    }

    #[tool(
        name = "container_logs",
        description = "Fetch recent logs for a single container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_logs(&self, Parameters(p): Parameters<ContainerLogsParams>) -> Result<CallToolResult, ErrorData> {
        let res = query_container_logs(&self.docker, LogQueryRequest { container_ids: Some(vec![p.id]), tail_per_container: Some(p.tail.unwrap_or(200)), running_only: Some(false), ..Default::default() }).await.map_err(err_tool)?;
        self.json_ok(&res).await
    }

    #[tool(
        name = "container_stats",
        description = "Get live health info for a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_health(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_container_health(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_commit",
        description = "Create a new image from a container's changes.",
        annotations(destructive_hint = false)
    )]
    async fn container_commit(&self, Parameters(p): Parameters<CommitContainerParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&commit_container(&self.docker, &p.id, &p.repo, p.tag.as_deref(), p.comment.as_deref(), p.author.as_deref()).await.map_err(err_tool)?)
            .await
    }

    // --- Container FS ---
    #[tool(
        name = "container_files_list",
        description = "List files and directories inside a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_files_list(&self, Parameters(p): Parameters<ContainerFilesListParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_container_files(&self.docker, &p.id, p.path.as_deref()).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_file_read",
        description = "Read a file inside a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_file_read(&self, Parameters(p): Parameters<ContainerFileReadParams>) -> Result<CallToolResult, ErrorData> {
        let mut res = read_container_file(&self.docker, &p.id, &p.path, Some(FsReadFileOptions { max_bytes: p.max_bytes, encoding: p.encoding })).await.map_err(err_tool)?;
        if self.safety.should_redact().await {
            res = redact_file_read_result(res);
        }
        self.json_ok(&res).await
    }

    #[tool(
        name = "container_file_write",
        description = "Write or overwrite a file inside a container.",
        annotations(destructive_hint = true)
    )]
    async fn container_file_write(&self, Parameters(p): Parameters<ContainerFileWriteParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_file_write",
                format!("Write file `{}` in container `{}`", p.path, p.id),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        write_container_file(&self.docker, &p.id, FsWriteFileRequest { path: p.path, content: p.content, encoding: p.encoding, mode: None }).await.map_err(err_tool)?;
        self.text_ok("File written").await
    }

    #[tool(
        name = "container_file_delete",
        description = "Delete a file or directory inside a running container.",
        annotations(destructive_hint = true)
    )]
    async fn container_file_delete(&self, Parameters(p): Parameters<ContainerFileDeleteParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_file_delete",
                format!("Delete `{}` inside container `{}`", p.path, p.id),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        delete_container_file(&self.docker, &p.id, &p.path).await.map_err(err_tool)?;
        self.text_ok("Path deleted").await
    }

    #[tool(
        name = "container_copy_from_host",
        description = "Copy a local host file or directory into a container.",
        annotations(destructive_hint = true)
    )]
    async fn container_copy_from_host(&self, Parameters(p): Parameters<ContainerCopyFromHostParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_copy_from_host",
                format!("Copy host `{}` into container `{}:{}`", p.host_src_path, p.id, p.container_dest_dir),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        import_host_path_to_container(&self.docker, &p.id, &p.host_src_path, &p.container_dest_dir).await.map_err(err_tool)?;
        self.text_ok("Copied from host to container").await
    }

    #[tool(
        name = "container_copy_to_host",
        description = "Copy a file or directory from a container to a local host path.",
        annotations(destructive_hint = true)
    )]
    async fn container_copy_to_host(&self, Parameters(p): Parameters<ContainerCopyToHostParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "container_copy_to_host",
                format!("Copy `{}:{}` to host `{}`", p.id, p.container_path, p.host_dest_path),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&export_container_path(&self.docker, &p.id, &p.container_path, &p.host_dest_path).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_changes",
        description = "Inspect filesystem changes in a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_changes(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_container_changes(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_top",
        description = "List running processes inside a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_top(&self, Parameters(p): Parameters<ContainerTopParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_container_top(&self.docker, &p.id, p.ps_args.as_deref()).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "container_mounts",
        description = "List structured mounts attached to a container.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn container_mounts(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_container_mounts(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    // --- Logs ---
    #[tool(
        name = "logs_query",
        description = "Query logs across containers or a Compose stack.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn logs_query(&self, Parameters(p): Parameters<LogsQueryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogQueryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, max_lines: p.max_lines,
            stream: p.stream, levels: p.levels, sort: p.sort,
        };
        self.json_ok(&query_container_logs(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "logs_search",
        description = "Search logs across containers with text/regex and context lines.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn logs_search(&self, Parameters(p): Parameters<LogsSearchParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSearchRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, max_matches: p.max_matches,
            stream: p.stream, levels: p.levels, query: p.query, regex: p.regex,
            case_sensitive: p.case_sensitive, exclude: p.exclude, exclude_regex: p.exclude_regex,
            context_lines: p.context_lines, sort: p.sort, max_lines: None,
        };
        self.json_ok(&search_container_logs(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "logs_errors",
        description = "Fetch recent error logs across containers.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn logs_errors(&self, Parameters(p): Parameters<LogsSummaryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSummaryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, include_warnings: p.include_warnings,
            max_groups: p.max_groups, max_recent_errors: p.max_recent_errors,
        };
        self.json_ok(&summarize_container_logs(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "logs_summary",
        description = "Summarize container logs with error signature grouping.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn logs_summary(&self, Parameters(p): Parameters<LogsSummaryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSummaryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, include_warnings: p.include_warnings,
            max_groups: p.max_groups, max_recent_errors: p.max_recent_errors,
        };
        self.json_ok(&summarize_container_logs(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    // --- Images & Networks ---
    #[tool(
        name = "images_list",
        description = "List local Docker images.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn images_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_images(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "image_inspect",
        description = "Inspect a Docker image.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn image_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&inspect_image(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "image_history",
        description = "Get layer history for a Docker image.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn image_history(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_image_history(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "image_tag",
        description = "Tag a Docker image.",
        annotations(destructive_hint = false)
    )]
    async fn image_tag(&self, Parameters(p): Parameters<TagImageParams>) -> Result<CallToolResult, ErrorData> {
        tag_image(&self.docker, &p.id, &p.repo, p.tag.as_deref()).await.map_err(err_tool)?;
        self.text_ok("Image tagged").await
    }

    #[tool(
        name = "image_pull",
        description = "Pull a Docker image from a registry.",
        annotations(destructive_hint = false)
    )]
    async fn image_pull(&self, Parameters(p): Parameters<PullImageParams>) -> Result<CallToolResult, ErrorData> {
        pull_image(&self.docker, &p.image_ref, "mcp-pull", |_| {}).await.map_err(err_tool)?;
        self.text_ok(format!("Pulled {}", p.image_ref)).await
    }

    #[tool(
        name = "image_remove",
        description = "Remove a Docker image.",
        annotations(destructive_hint = true)
    )]
    async fn image_remove(&self, Parameters(p): Parameters<RemoveIdParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "image_remove",
                format!(
                    "Remove image `{}`{}",
                    p.id,
                    if p.force.unwrap_or(false) { " (force)" } else { "" }
                ),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        remove_image(&self.docker, &p.id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        self.text_ok("Image removed").await
    }

    #[tool(
        name = "images_prune",
        description = "Prune unused Docker images.",
        annotations(destructive_hint = true)
    )]
    async fn images_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        if let Some(blocked) = self
            .guard_destructive(
                "images_prune",
                "Prune unused Docker images".to_string(),
                serde_json::json!({}),
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&prune_images(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "networks_list",
        description = "List Docker networks.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn networks_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_networks(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "network_inspect",
        description = "Inspect a Docker network.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn network_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&inspect_network(&self.docker, &p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "network_create",
        description = "Create a Docker network.",
        annotations(destructive_hint = false)
    )]
    async fn network_create(&self, Parameters(p): Parameters<CreateNetworkParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&create_network(&self.docker, CreateNetworkRequest { name: p.name, driver: p.driver, subnet: p.subnet, gateway: p.gateway, internal: p.internal }).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "network_connect",
        description = "Connect a container to a Docker network.",
        annotations(destructive_hint = false)
    )]
    async fn network_connect(&self, Parameters(p): Parameters<NetworkConnectParams>) -> Result<CallToolResult, ErrorData> {
        connect_container_to_network(&self.docker, &p.network_id, &p.container_id, Some(NetworkConnectOptions { aliases: p.aliases, ipv4_address: p.ipv4_address })).await.map_err(err_tool)?;
        self.text_ok("Connected container to network").await
    }

    #[tool(
        name = "network_disconnect",
        description = "Disconnect a container from a Docker network.",
        annotations(destructive_hint = true)
    )]
    async fn network_disconnect(&self, Parameters(p): Parameters<NetworkDisconnectParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "network_disconnect",
                format!("Disconnect container `{}` from network `{}`", p.container_id, p.network_id),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        disconnect_container_from_network(&self.docker, &p.network_id, &p.container_id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        self.text_ok("Disconnected container from network").await
    }

    #[tool(
        name = "network_remove",
        description = "Remove a Docker network.",
        annotations(destructive_hint = true)
    )]
    async fn network_remove(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "network_remove",
                format!("Remove Docker network `{}`", p.id),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        remove_network(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Network removed").await
    }

    #[tool(
        name = "networks_prune",
        description = "Prune unused Docker networks.",
        annotations(destructive_hint = true)
    )]
    async fn networks_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        if let Some(blocked) = self
            .guard_destructive(
                "networks_prune",
                "Prune unused Docker networks".to_string(),
                serde_json::json!({}),
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&prune_networks(&self.docker).await.map_err(err_tool)?)
            .await
    }

    // --- Volumes ---
    #[tool(
        name = "volumes_list",
        description = "List Docker volumes.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn volumes_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_volumes(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_inspect",
        description = "Inspect a Docker volume.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn volume_inspect(&self, Parameters(p): Parameters<NameParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&inspect_volume(&self.docker, &p.name).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_create",
        description = "Create a named Docker volume.",
        annotations(destructive_hint = false)
    )]
    async fn volume_create(&self, Parameters(p): Parameters<CreateVolumeParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&create_volume(&self.docker, CreateVolumeRequest { name: p.name, driver: p.driver }).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_remove",
        description = "Remove a Docker volume.",
        annotations(destructive_hint = true)
    )]
    async fn volume_remove(&self, Parameters(p): Parameters<RemoveVolumeParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_remove",
                format!("Remove Docker volume `{}`", p.name),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        remove_volume(&self.docker, &p.name, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        self.text_ok("Volume removed").await
    }

    #[tool(
        name = "volumes_prune",
        description = "Prune unused Docker volumes.",
        annotations(destructive_hint = true)
    )]
    async fn volumes_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        if let Some(blocked) = self
            .guard_destructive(
                "volumes_prune",
                "Prune all unused Docker volumes".to_string(),
                serde_json::json!({}),
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&prune_volumes(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_containers",
        description = "List containers mounting a Docker volume.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn volume_containers(&self, Parameters(p): Parameters<NameParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&get_volume_containers(&self.docker, &p.name).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_files_list",
        description = "List files inside a Docker volume.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn volume_files_list(&self, Parameters(p): Parameters<VolumeFilesListParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&list_volume_files(&self.docker, &self.volume_pool, &p.name, p.path.as_deref()).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_file_read",
        description = "Read a file inside a Docker volume.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn volume_file_read(&self, Parameters(p): Parameters<VolumeFileReadParams>) -> Result<CallToolResult, ErrorData> {
        let mut res = read_volume_file(&self.docker, &self.volume_pool, &p.name, &p.path, Some(FsReadFileOptions { max_bytes: p.max_bytes, encoding: p.encoding })).await.map_err(err_tool)?;
        if self.safety.should_redact().await {
            res = redact_file_read_result(res);
        }
        self.json_ok(&res).await
    }

    #[tool(
        name = "volume_file_write",
        description = "Write a file inside a Docker volume.",
        annotations(destructive_hint = true)
    )]
    async fn volume_file_write(&self, Parameters(p): Parameters<VolumeFileWriteParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_file_write",
                format!("Write file `{}` inside volume `{}`", p.path, p.name),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        write_volume_file(&self.docker, &self.volume_pool, &p.name, FsWriteFileRequest { path: p.path, content: p.content, encoding: p.encoding, mode: None }).await.map_err(err_tool)?;
        self.text_ok("Volume file written").await
    }

    #[tool(
        name = "volume_file_delete",
        description = "Delete a file or directory inside a Docker volume.",
        annotations(destructive_hint = true)
    )]
    async fn volume_file_delete(&self, Parameters(p): Parameters<VolumeFileDeleteParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_file_delete",
                format!("Delete `{}` inside volume `{}`", p.path, p.name),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        delete_volume_file(&self.docker, &self.volume_pool, &p.name, &p.path).await.map_err(err_tool)?;
        self.text_ok("Volume path deleted").await
    }

    #[tool(
        name = "volume_exec",
        description = "Execute a command inside a Docker volume helper.",
        annotations(destructive_hint = true)
    )]
    async fn volume_exec(&self, Parameters(p): Parameters<VolumeExecParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_exec",
                format!("Execute command in volume `{}`: {}", p.name, p.cmd),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&exec_in_volume(&self.docker, &self.volume_pool, &p.name, vec![p.cmd], true, Some(VolumeExecOptions { subpath: p.subpath, timeout_ms: p.timeout_ms })).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_export",
        description = "Export a Docker volume to a host tar.gz archive.",
        annotations(destructive_hint = true)
    )]
    async fn volume_export(&self, Parameters(p): Parameters<VolumeExportParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_export",
                format!("Export volume `{}` to `{}`", p.name, p.host_dest_path),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        self.json_ok(&export_volume_archive(&self.docker, &self.volume_pool, &p.name, &p.host_dest_path, p.subpath.as_deref()).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "volume_import",
        description = "Import a host archive into a Docker volume.",
        annotations(destructive_hint = true)
    )]
    async fn volume_import(&self, Parameters(p): Parameters<VolumeImportParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "volume_import",
                format!("Import `{}` into volume `{}`", p.host_src_path, p.name),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        import_volume_archive(&self.docker, &self.volume_pool, &p.name, &p.host_src_path, p.target_subpath.as_deref()).await.map_err(err_tool)?;
        self.text_ok("Archive imported into volume").await
    }

    #[tool(
        name = "volume_clone",
        description = "Clone an existing Docker volume into a new volume.",
        annotations(destructive_hint = false)
    )]
    async fn volume_clone(&self, Parameters(p): Parameters<VolumeCloneParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&clone_volume(&self.docker, &self.volume_pool, &p.source_name, &p.target_name).await.map_err(err_tool)?)
            .await
    }

    // --- Stacks ---
    #[tool(
        name = "stacks_list",
        description = "List managed and discovered Docker Compose stacks.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn stacks_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&self.stacks.list_stacks(&self.docker).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "stack_get_files",
        description = "Read a stack's compose.yaml and .env file contents.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn stack_get_files(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&self.stacks.get_stack_files(&p.id).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "stack_create",
        description = "Create a new Docker Compose stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_create(&self, Parameters(p): Parameters<StackCreateParams>) -> Result<CallToolResult, ErrorData> {
        let req = CreateStackRequest {
            name: p.name, source_type: p.source_type, compose_yaml: p.compose_yaml, env_content: p.env_content,
            compose_file_path: p.compose_file_path, env_file_path: p.env_file_path,
            auto_start: p.auto_start.unwrap_or(false), launch_now: p.launch_now,
        };
        self.json_ok(&self.stacks.create_stack(&self.docker, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "stack_update",
        description = "Update a managed stack's compose.yaml, .env, or autoStart setting.",
        annotations(destructive_hint = true)
    )]
    async fn stack_update(&self, Parameters(p): Parameters<StackUpdateParams>) -> Result<CallToolResult, ErrorData> {
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "stack_update",
                format!(
                    "Update stack `{}`{}",
                    p.id,
                    if p.redeploy.unwrap_or(false) { " and redeploy" } else { "" }
                ),
                args,
                None,
                None,
            )
            .await?
        {
            return Ok(blocked);
        }
        let req = UpdateStackRequest {
            name: p.name, compose_yaml: p.compose_yaml, env_content: p.env_content,
            compose_file_path: p.compose_file_path, env_file_path: p.env_file_path,
            auto_start: p.auto_start, redeploy: p.redeploy,
        };
        self.json_ok(&self.stacks.update_stack(&self.docker, &p.id, req).await.map_err(err_tool)?)
            .await
    }

    #[tool(
        name = "stack_up",
        description = "Run docker compose up -d for a stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_up(&self, Parameters(p): Parameters<StackUpParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.up_stack(&self.docker, &p.id, Some(StackUpOptions { build: p.build, pull: p.pull })).await.map_err(err_tool)?;
        self.json_ok(&self.stacks.get_stack_output(&p.id).await).await
    }

    #[tool(
        name = "stack_down",
        description = "Run docker compose down for a stack.",
        annotations(destructive_hint = true)
    )]
    async fn stack_down(&self, Parameters(p): Parameters<StackDownParams>) -> Result<CallToolResult, ErrorData> {
        let remove_vols = p.remove_volumes.unwrap_or(false);
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "stack_down",
                format!(
                    "Tear down stack `{}`{}",
                    p.id,
                    if remove_vols { " (removing named volumes!)" } else { "" }
                ),
                args,
                if remove_vols { Some(McpRiskSeverity::Critical) } else { None },
                if remove_vols {
                    Some("Stops and removes stack containers, networks, AND permanently deletes named volumes (-v).")
                } else {
                    None
                },
            )
            .await?
        {
            return Ok(blocked);
        }
        self.stacks.down_stack(&self.docker, &p.id, Some(StackDownOptions { remove_volumes: p.remove_volumes })).await.map_err(err_tool)?;
        self.json_ok(&self.stacks.get_stack_output(&p.id).await).await
    }

    #[tool(
        name = "stack_start",
        description = "Start existing services in a stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_start(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.start_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Stack started").await
    }

    #[tool(
        name = "stack_stop",
        description = "Stop running services in a stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_stop(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.stop_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Stack stopped").await
    }

    #[tool(
        name = "stack_restart",
        description = "Restart all services in a stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_restart(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.restart_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        self.text_ok("Stack restarted").await
    }

    #[tool(
        name = "stack_pull",
        description = "Pull latest images for all services in a stack.",
        annotations(destructive_hint = false)
    )]
    async fn stack_pull(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.pull_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        self.json_ok(&self.stacks.get_stack_output(&p.id).await).await
    }

    #[tool(
        name = "stack_get_output",
        description = "Get recent Docker Compose operation output for a stack.",
        annotations(read_only_hint = true, destructive_hint = false)
    )]
    async fn stack_get_output(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.json_ok(&self.stacks.get_stack_output(&p.id).await).await
    }

    #[tool(
        name = "stack_delete",
        description = "Delete a managed stack from Dockyard.",
        annotations(destructive_hint = true)
    )]
    async fn stack_delete(&self, Parameters(p): Parameters<StackDeleteParams>) -> Result<CallToolResult, ErrorData> {
        let remove_vols = p.remove_volumes.unwrap_or(false);
        let args = serde_json::to_value(&p).unwrap_or_default();
        if let Some(blocked) = self
            .guard_destructive(
                "stack_delete",
                format!(
                    "Delete stack `{}`{}",
                    p.id,
                    if remove_vols { " (and remove volumes!)" } else { "" }
                ),
                args,
                None,
                if remove_vols {
                    Some("Deletes the managed stack, tears down services, and permanently deletes named volumes.")
                } else {
                    None
                },
            )
            .await?
        {
            return Ok(blocked);
        }
        self.stacks.delete_stack(&self.docker, DeleteStackRequest { id: p.id, down_first: p.down_first, remove_volumes: p.remove_volumes }).await.map_err(err_tool)?;
        self.text_ok("Stack deleted").await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_update_check_is_strictly_read_only_in_policy() {
        assert!(destructive_tool_meta("engine_update_check").is_none());
    }
}
