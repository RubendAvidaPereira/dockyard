use rmcp::{
    ErrorData,
    handler::server::wrapper::Parameters,
    model::{CallToolResult, ContentBlock, TextContent},
    schemars, tool, tool_router,
};
use serde::Deserialize;

use dockyard_core::infrastructure::docker_client::DockerClientManager;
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
use dockyard_core::services::images::{
    get_image_history, inspect_image, list_images, prune_images, pull_image, remove_image,
    tag_image,
};
use dockyard_core::services::logs::{query_container_logs, search_container_logs, summarize_container_logs};
use dockyard_core::services::networks::{
    connect_container_to_network, create_network, disconnect_container_from_network,
    inspect_network, list_networks, prune_networks, remove_network,
};
use dockyard_core::services::stacks::StackRuntime;
use dockyard_core::services::system::{get_disk_usage, get_engine_stats_snapshot, get_system_info};
use dockyard_core::services::volume_fs::{
    clone_volume, delete_volume_file, exec_in_volume, export_volume_archive,
    get_volume_containers, import_volume_archive, list_volume_files, read_volume_file,
    write_volume_file,
};
use dockyard_core::services::volumes::{create_volume, inspect_volume, list_volumes, prune_volumes, remove_volume};
use dockyard_core::infrastructure::wsl::list_wsl_distros;
use dockyard_domain::{
    ConnectionMode, CreateNetworkRequest, CreateStackRequest, CreateVolumeRequest,
    DeleteStackRequest, DockerConnectionConfig, FsReadFileOptions, FsWriteFileRequest,
    LogLevel, LogQueryRequest, LogSearchRequest, LogSummaryRequest, NetworkConnectOptions,
    RunContainerRequest, RunEnvVar, RunPortBinding, RunVolumeMount, SaveDaemonConfigRequest,
    StackDownOptions, StackUpOptions, TimeSpec, UpdateStackRequest, VolumeExecOptions,
};

#[derive(Clone)]
pub struct HarborMcpServer {
    pub docker: DockerClientManager,
    pub volume_pool: dockyard_core::services::volume_fs::VolumeHelperPool,
    pub stacks: StackRuntime,
}

fn json_ok<T: serde::Serialize>(val: &T) -> Result<CallToolResult, ErrorData> {
    let text = serde_json::to_string_pretty(val)
        .map_err(|e| ErrorData::internal_error(e.to_string(), None))?;
    Ok(CallToolResult::success(vec![ContentBlock::Text(
        TextContent::new(text),
    )]))
}

fn text_ok(msg: impl Into<String>) -> Result<CallToolResult, ErrorData> {
    Ok(CallToolResult::success(vec![ContentBlock::Text(
        TextContent::new(msg.into()),
    )]))
}

fn err_tool(msg: impl Into<String>) -> ErrorData {
    ErrorData::internal_error(msg.into(), None)
}

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
pub struct EmptyParams {}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SwitchEngineParams {
    pub mode: String,
    pub wsl_distro: Option<String>,
    pub custom_host: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
pub struct RecentEventsParams {
    pub limit: Option<usize>,
    #[serde(rename = "type")]
    pub event_type: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
pub struct WslDistroOptParams {
    pub wsl_distro: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct SaveDaemonConfigParams {
    pub content: String,
    pub restart: Option<bool>,
    pub wsl_distro: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct IdParams {
    pub id: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RemoveIdParams {
    pub id: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RenameContainerParams {
    pub id: String,
    pub name: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CreateContainerParams {
    pub image: String,
    pub name: Option<String>,
    pub ports: Option<Vec<RunPortBindingJson>>,
    pub env: Option<Vec<RunEnvVarJson>>,
    pub volumes: Option<Vec<RunVolumeMountJson>>,
    pub restart_policy: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RunPortBindingJson {
    pub host_port: String,
    pub container_port: String,
    pub protocol: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RunEnvVarJson {
    pub key: String,
    pub value: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RunVolumeMountJson {
    pub host_path: String,
    pub container_path: String,
    pub read_only: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerExecParams {
    pub id: String,
    pub cmd: String,
    pub workdir: Option<String>,
    pub user: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerLogsParams {
    pub id: String,
    pub tail: Option<usize>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CommitContainerParams {
    pub id: String,
    pub repo: String,
    pub tag: Option<String>,
    pub comment: Option<String>,
    pub author: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerFilesListParams {
    pub id: String,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerFileReadParams {
    pub id: String,
    pub path: String,
    pub max_bytes: Option<usize>,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerFileWriteParams {
    pub id: String,
    pub path: String,
    pub content: String,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerFileDeleteParams {
    pub id: String,
    pub path: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerCopyFromHostParams {
    pub id: String,
    pub host_src_path: String,
    pub container_dest_dir: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerCopyToHostParams {
    pub id: String,
    pub container_path: String,
    pub host_dest_path: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct ContainerTopParams {
    pub id: String,
    pub ps_args: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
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

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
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

#[derive(Debug, Deserialize, schemars::JsonSchema, Default)]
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

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct TagImageParams {
    pub id: String,
    pub repo: String,
    pub tag: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct PullImageParams {
    pub image_ref: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CreateNetworkParams {
    pub name: String,
    pub driver: Option<String>,
    pub subnet: Option<String>,
    pub gateway: Option<String>,
    pub internal: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct NetworkConnectParams {
    pub network_id: String,
    pub container_id: String,
    pub aliases: Option<Vec<String>>,
    pub ipv4_address: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct NetworkDisconnectParams {
    pub network_id: String,
    pub container_id: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct NameParams {
    pub name: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct CreateVolumeParams {
    pub name: String,
    pub driver: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct RemoveVolumeParams {
    pub name: String,
    pub force: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeFilesListParams {
    pub name: String,
    pub path: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeFileReadParams {
    pub name: String,
    pub path: String,
    pub max_bytes: Option<usize>,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeFileWriteParams {
    pub name: String,
    pub path: String,
    pub content: String,
    pub encoding: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeFileDeleteParams {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeExecParams {
    pub name: String,
    pub cmd: String,
    pub subpath: Option<String>,
    pub timeout_ms: Option<u64>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeExportParams {
    pub name: String,
    pub host_dest_path: String,
    pub subpath: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeImportParams {
    pub name: String,
    pub host_src_path: String,
    pub target_subpath: Option<String>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct VolumeCloneParams {
    pub source_name: String,
    pub target_name: String,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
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

#[derive(Debug, Deserialize, schemars::JsonSchema)]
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

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct StackUpParams {
    pub id: String,
    pub build: Option<bool>,
    pub pull: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
pub struct StackDownParams {
    pub id: String,
    pub remove_volumes: Option<bool>,
}

#[derive(Debug, Deserialize, schemars::JsonSchema)]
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
    ) -> Self {
        Self {
            docker,
            volume_pool,
            stacks,
        }
    }

    // --- Engine ---
    #[tool(name = "engine_status", description = "Get current Docker Engine connection status.")]
    async fn engine_status(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&self.docker.get_status().await)
    }

    #[tool(name = "engine_info", description = "Get Docker Engine system info and version.")]
    async fn engine_info(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_system_info(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "engine_disk_usage", description = "Get Docker disk usage breakdown.")]
    async fn engine_disk_usage(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_disk_usage(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "engine_stats_snapshot", description = "Sample live CPU, memory, network, and disk I/O across running containers.")]
    async fn engine_stats_snapshot(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_engine_stats_snapshot(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "engine_list_wsl_distros", description = "List installed WSL2 distributions and check Docker socket availability.")]
    async fn engine_list_wsl_distros(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_wsl_distros().await)
    }

    #[tool(name = "engine_switch_connection", description = "Switch Docker Engine target (auto, windows, wsl, unix, custom).")]
    async fn engine_switch_connection(&self, Parameters(p): Parameters<SwitchEngineParams>) -> Result<CallToolResult, ErrorData> {
        let mode = match p.mode.to_lowercase().as_str() {
            "windows" => ConnectionMode::Windows,
            "wsl" => ConnectionMode::Wsl,
            "unix" => ConnectionMode::Unix,
            "custom" => ConnectionMode::Custom,
            _ => ConnectionMode::Auto,
        };
        let status = self.docker.connect(DockerConnectionConfig { mode, wsl_distro: p.wsl_distro, custom_host: p.custom_host }).await;
        json_ok(&status)
    }

    #[tool(name = "engine_events_recent", description = "Get recent Docker Engine events.")]
    async fn engine_events_recent(&self, Parameters(p): Parameters<RecentEventsParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&self.docker.get_recent_events(p.limit.unwrap_or(50), p.event_type.as_deref()).await)
    }

    #[tool(name = "engine_daemon_config_get", description = "Read daemon.json configuration for the active target or specified WSL distro.")]
    async fn engine_daemon_config_get(&self, Parameters(p): Parameters<WslDistroOptParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_daemon_config(&self.docker, p.wsl_distro.as_deref()).await)
    }

    #[tool(name = "engine_daemon_config_save", description = "Validate and save daemon.json, optionally restarting the daemon.")]
    async fn engine_daemon_config_save(&self, Parameters(p): Parameters<SaveDaemonConfigParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&save_daemon_config(&self.docker, SaveDaemonConfigRequest { content: p.content, restart: p.restart, wsl_distro: p.wsl_distro }).await)
    }

    #[tool(name = "engine_daemon_restart", description = "Restart the Docker daemon.")]
    async fn engine_daemon_restart(&self, Parameters(p): Parameters<WslDistroOptParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&restart_daemon(&self.docker, p.wsl_distro.as_deref()).await)
    }

    // --- Containers ---
    #[tool(name = "containers_list", description = "List all Docker containers.")]
    async fn containers_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_containers(&self.docker, false).await.map_err(err_tool)?)
    }

    #[tool(name = "container_inspect", description = "Inspect a container by ID or name.")]
    async fn container_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&inspect_container(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "container_create_and_start", description = "Create and start a new Docker container.")]
    async fn container_create_and_start(&self, Parameters(p): Parameters<CreateContainerParams>) -> Result<CallToolResult, ErrorData> {
        let req = RunContainerRequest {
            image: p.image,
            name: p.name,
            ports: p.ports.unwrap_or_default().into_iter().map(|x| RunPortBinding { host_port: x.host_port, container_port: x.container_port, protocol: x.protocol }).collect(),
            env: p.env.unwrap_or_default().into_iter().map(|x| RunEnvVar { key: x.key, value: x.value }).collect(),
            volumes: p.volumes.unwrap_or_default().into_iter().map(|x| RunVolumeMount { host_path: x.host_path, container_path: x.container_path, read_only: x.read_only }).collect(),
            restart_policy: p.restart_policy,
        };
        json_ok(&create_and_start_container(&self.docker, req).await.map_err(err_tool)?)
    }

    #[tool(name = "container_start", description = "Start a stopped container.")]
    async fn container_start(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        start_container(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Container started")
    }

    #[tool(name = "container_stop", description = "Gracefully stop a running container.")]
    async fn container_stop(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        stop_container(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Container stopped")
    }

    #[tool(name = "container_restart", description = "Restart a container.")]
    async fn container_restart(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        restart_container(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Container restarted")
    }

    #[tool(name = "container_pause", description = "Pause all processes within a running container.")]
    async fn container_pause(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        pause_container(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Container paused")
    }

    #[tool(name = "container_unpause", description = "Unpause a paused container.")]
    async fn container_unpause(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        unpause_container(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Container unpaused")
    }

    #[tool(name = "container_remove", description = "Remove a container.")]
    async fn container_remove(&self, Parameters(p): Parameters<RemoveIdParams>) -> Result<CallToolResult, ErrorData> {
        remove_container(&self.docker, &p.id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        text_ok("Container removed")
    }

    #[tool(name = "container_rename", description = "Rename a container.")]
    async fn container_rename(&self, Parameters(p): Parameters<RenameContainerParams>) -> Result<CallToolResult, ErrorData> {
        rename_container(&self.docker, &p.id, &p.name).await.map_err(err_tool)?;
        text_ok("Container renamed")
    }

    #[tool(name = "containers_prune", description = "Remove all stopped containers.")]
    async fn containers_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&prune_containers(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "container_exec", description = "Execute a non-interactive command inside a running container.")]
    async fn container_exec(&self, Parameters(p): Parameters<ContainerExecParams>) -> Result<CallToolResult, ErrorData> {
        let res = exec_command_in_container(&self.docker, &p.id, vec!["sh".into(), "-c".into(), p.cmd], p.workdir.as_deref(), None, p.user.as_deref(), p.timeout_ms).await.map_err(err_tool)?;
        json_ok(&res)
    }

    #[tool(name = "container_logs", description = "Fetch recent logs for a single container.")]
    async fn container_logs(&self, Parameters(p): Parameters<ContainerLogsParams>) -> Result<CallToolResult, ErrorData> {
        let res = query_container_logs(&self.docker, LogQueryRequest { container_ids: Some(vec![p.id]), tail_per_container: Some(p.tail.unwrap_or(200)), running_only: Some(false), ..Default::default() }).await.map_err(err_tool)?;
        json_ok(&res)
    }

    #[tool(name = "container_stats", description = "Get live health info for a container.")]
    async fn container_health(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_container_health(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "container_commit", description = "Create a new image from a container's changes.")]
    async fn container_commit(&self, Parameters(p): Parameters<CommitContainerParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&commit_container(&self.docker, &p.id, &p.repo, p.tag.as_deref(), p.comment.as_deref(), p.author.as_deref()).await.map_err(err_tool)?)
    }

    // --- Container FS ---
    #[tool(name = "container_files_list", description = "List files and directories inside a container.")]
    async fn container_files_list(&self, Parameters(p): Parameters<ContainerFilesListParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_container_files(&self.docker, &p.id, p.path.as_deref()).await.map_err(err_tool)?)
    }

    #[tool(name = "container_file_read", description = "Read a file inside a container.")]
    async fn container_file_read(&self, Parameters(p): Parameters<ContainerFileReadParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&read_container_file(&self.docker, &p.id, &p.path, Some(FsReadFileOptions { max_bytes: p.max_bytes, encoding: p.encoding })).await.map_err(err_tool)?)
    }

    #[tool(name = "container_file_write", description = "Write or overwrite a file inside a container.")]
    async fn container_file_write(&self, Parameters(p): Parameters<ContainerFileWriteParams>) -> Result<CallToolResult, ErrorData> {
        write_container_file(&self.docker, &p.id, FsWriteFileRequest { path: p.path, content: p.content, encoding: p.encoding, mode: None }).await.map_err(err_tool)?;
        text_ok("File written")
    }

    #[tool(name = "container_file_delete", description = "Delete a file or directory inside a running container.")]
    async fn container_file_delete(&self, Parameters(p): Parameters<ContainerFileDeleteParams>) -> Result<CallToolResult, ErrorData> {
        delete_container_file(&self.docker, &p.id, &p.path).await.map_err(err_tool)?;
        text_ok("Path deleted")
    }

    #[tool(name = "container_copy_from_host", description = "Copy a local host file or directory into a container.")]
    async fn container_copy_from_host(&self, Parameters(p): Parameters<ContainerCopyFromHostParams>) -> Result<CallToolResult, ErrorData> {
        import_host_path_to_container(&self.docker, &p.id, &p.host_src_path, &p.container_dest_dir).await.map_err(err_tool)?;
        text_ok("Copied from host to container")
    }

    #[tool(name = "container_copy_to_host", description = "Copy a file or directory from a container to a local host path.")]
    async fn container_copy_to_host(&self, Parameters(p): Parameters<ContainerCopyToHostParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&export_container_path(&self.docker, &p.id, &p.container_path, &p.host_dest_path).await.map_err(err_tool)?)
    }

    #[tool(name = "container_changes", description = "Inspect filesystem changes in a container.")]
    async fn container_changes(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_container_changes(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "container_top", description = "List running processes inside a container.")]
    async fn container_top(&self, Parameters(p): Parameters<ContainerTopParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_container_top(&self.docker, &p.id, p.ps_args.as_deref()).await.map_err(err_tool)?)
    }

    #[tool(name = "container_mounts", description = "List structured mounts attached to a container.")]
    async fn container_mounts(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_container_mounts(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    // --- Logs ---
    #[tool(name = "logs_query", description = "Query logs across containers or a Compose stack.")]
    async fn logs_query(&self, Parameters(p): Parameters<LogsQueryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogQueryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, max_lines: p.max_lines,
            stream: p.stream, levels: p.levels, sort: p.sort,
        };
        json_ok(&query_container_logs(&self.docker, req).await.map_err(err_tool)?)
    }

    #[tool(name = "logs_search", description = "Search logs across containers with text/regex and context lines.")]
    async fn logs_search(&self, Parameters(p): Parameters<LogsSearchParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSearchRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, max_matches: p.max_matches,
            stream: p.stream, levels: p.levels, query: p.query, regex: p.regex,
            case_sensitive: p.case_sensitive, exclude: p.exclude, exclude_regex: p.exclude_regex,
            context_lines: p.context_lines, sort: p.sort, max_lines: None,
        };
        json_ok(&search_container_logs(&self.docker, req).await.map_err(err_tool)?)
    }

    #[tool(name = "logs_errors", description = "Fetch recent error logs across containers.")]
    async fn logs_errors(&self, Parameters(p): Parameters<LogsSummaryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSummaryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, include_warnings: p.include_warnings,
            max_groups: p.max_groups, max_recent_errors: p.max_recent_errors,
        };
        json_ok(&summarize_container_logs(&self.docker, req).await.map_err(err_tool)?)
    }

    #[tool(name = "logs_summary", description = "Summarize container logs with error signature grouping.")]
    async fn logs_summary(&self, Parameters(p): Parameters<LogsSummaryParams>) -> Result<CallToolResult, ErrorData> {
        let req = LogSummaryRequest {
            container_ids: p.container_ids, stack: p.stack, running_only: p.running_only,
            since: p.since.map(TimeSpec::String), until: p.until.map(TimeSpec::String),
            tail_per_container: p.tail_per_container, include_warnings: p.include_warnings,
            max_groups: p.max_groups, max_recent_errors: p.max_recent_errors,
        };
        json_ok(&summarize_container_logs(&self.docker, req).await.map_err(err_tool)?)
    }

    // --- Images & Networks ---
    #[tool(name = "images_list", description = "List local Docker images.")]
    async fn images_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_images(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "image_inspect", description = "Inspect a Docker image.")]
    async fn image_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&inspect_image(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "image_history", description = "Get layer history for a Docker image.")]
    async fn image_history(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_image_history(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "image_tag", description = "Tag a Docker image.")]
    async fn image_tag(&self, Parameters(p): Parameters<TagImageParams>) -> Result<CallToolResult, ErrorData> {
        tag_image(&self.docker, &p.id, &p.repo, p.tag.as_deref()).await.map_err(err_tool)?;
        text_ok("Image tagged")
    }

    #[tool(name = "image_pull", description = "Pull a Docker image from a registry.")]
    async fn image_pull(&self, Parameters(p): Parameters<PullImageParams>) -> Result<CallToolResult, ErrorData> {
        pull_image(&self.docker, &p.image_ref, "mcp-pull", |_| {}).await.map_err(err_tool)?;
        text_ok(format!("Pulled {}", p.image_ref))
    }

    #[tool(name = "image_remove", description = "Remove a Docker image.")]
    async fn image_remove(&self, Parameters(p): Parameters<RemoveIdParams>) -> Result<CallToolResult, ErrorData> {
        remove_image(&self.docker, &p.id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        text_ok("Image removed")
    }

    #[tool(name = "images_prune", description = "Prune unused Docker images.")]
    async fn images_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&prune_images(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "networks_list", description = "List Docker networks.")]
    async fn networks_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_networks(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "network_inspect", description = "Inspect a Docker network.")]
    async fn network_inspect(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&inspect_network(&self.docker, &p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "network_create", description = "Create a Docker network.")]
    async fn network_create(&self, Parameters(p): Parameters<CreateNetworkParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&create_network(&self.docker, CreateNetworkRequest { name: p.name, driver: p.driver, subnet: p.subnet, gateway: p.gateway, internal: p.internal }).await.map_err(err_tool)?)
    }

    #[tool(name = "network_connect", description = "Connect a container to a Docker network.")]
    async fn network_connect(&self, Parameters(p): Parameters<NetworkConnectParams>) -> Result<CallToolResult, ErrorData> {
        connect_container_to_network(&self.docker, &p.network_id, &p.container_id, Some(NetworkConnectOptions { aliases: p.aliases, ipv4_address: p.ipv4_address })).await.map_err(err_tool)?;
        text_ok("Connected container to network")
    }

    #[tool(name = "network_disconnect", description = "Disconnect a container from a Docker network.")]
    async fn network_disconnect(&self, Parameters(p): Parameters<NetworkDisconnectParams>) -> Result<CallToolResult, ErrorData> {
        disconnect_container_from_network(&self.docker, &p.network_id, &p.container_id, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        text_ok("Disconnected container from network")
    }

    #[tool(name = "network_remove", description = "Remove a Docker network.")]
    async fn network_remove(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        remove_network(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Network removed")
    }

    #[tool(name = "networks_prune", description = "Prune unused Docker networks.")]
    async fn networks_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&prune_networks(&self.docker).await.map_err(err_tool)?)
    }

    // --- Volumes ---
    #[tool(name = "volumes_list", description = "List Docker volumes.")]
    async fn volumes_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_volumes(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_inspect", description = "Inspect a Docker volume.")]
    async fn volume_inspect(&self, Parameters(p): Parameters<NameParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&inspect_volume(&self.docker, &p.name).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_create", description = "Create a named Docker volume.")]
    async fn volume_create(&self, Parameters(p): Parameters<CreateVolumeParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&create_volume(&self.docker, CreateVolumeRequest { name: p.name, driver: p.driver }).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_remove", description = "Remove a Docker volume.")]
    async fn volume_remove(&self, Parameters(p): Parameters<RemoveVolumeParams>) -> Result<CallToolResult, ErrorData> {
        remove_volume(&self.docker, &p.name, p.force.unwrap_or(false)).await.map_err(err_tool)?;
        text_ok("Volume removed")
    }

    #[tool(name = "volumes_prune", description = "Prune unused Docker volumes.")]
    async fn volumes_prune(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&prune_volumes(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_containers", description = "List containers mounting a Docker volume.")]
    async fn volume_containers(&self, Parameters(p): Parameters<NameParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&get_volume_containers(&self.docker, &p.name).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_files_list", description = "List files inside a Docker volume.")]
    async fn volume_files_list(&self, Parameters(p): Parameters<VolumeFilesListParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&list_volume_files(&self.docker, &self.volume_pool, &p.name, p.path.as_deref()).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_file_read", description = "Read a file inside a Docker volume.")]
    async fn volume_file_read(&self, Parameters(p): Parameters<VolumeFileReadParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&read_volume_file(&self.docker, &self.volume_pool, &p.name, &p.path, Some(FsReadFileOptions { max_bytes: p.max_bytes, encoding: p.encoding })).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_file_write", description = "Write a file inside a Docker volume.")]
    async fn volume_file_write(&self, Parameters(p): Parameters<VolumeFileWriteParams>) -> Result<CallToolResult, ErrorData> {
        write_volume_file(&self.docker, &self.volume_pool, &p.name, FsWriteFileRequest { path: p.path, content: p.content, encoding: p.encoding, mode: None }).await.map_err(err_tool)?;
        text_ok("Volume file written")
    }

    #[tool(name = "volume_file_delete", description = "Delete a file or directory inside a Docker volume.")]
    async fn volume_file_delete(&self, Parameters(p): Parameters<VolumeFileDeleteParams>) -> Result<CallToolResult, ErrorData> {
        delete_volume_file(&self.docker, &self.volume_pool, &p.name, &p.path).await.map_err(err_tool)?;
        text_ok("Volume path deleted")
    }

    #[tool(name = "volume_exec", description = "Execute a command inside a Docker volume helper.")]
    async fn volume_exec(&self, Parameters(p): Parameters<VolumeExecParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&exec_in_volume(&self.docker, &self.volume_pool, &p.name, vec![p.cmd], true, Some(VolumeExecOptions { subpath: p.subpath, timeout_ms: p.timeout_ms })).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_export", description = "Export a Docker volume to a host tar.gz archive.")]
    async fn volume_export(&self, Parameters(p): Parameters<VolumeExportParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&export_volume_archive(&self.docker, &self.volume_pool, &p.name, &p.host_dest_path, p.subpath.as_deref()).await.map_err(err_tool)?)
    }

    #[tool(name = "volume_import", description = "Import a host archive into a Docker volume.")]
    async fn volume_import(&self, Parameters(p): Parameters<VolumeImportParams>) -> Result<CallToolResult, ErrorData> {
        import_volume_archive(&self.docker, &self.volume_pool, &p.name, &p.host_src_path, p.target_subpath.as_deref()).await.map_err(err_tool)?;
        text_ok("Archive imported into volume")
    }

    #[tool(name = "volume_clone", description = "Clone an existing Docker volume into a new volume.")]
    async fn volume_clone(&self, Parameters(p): Parameters<VolumeCloneParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&clone_volume(&self.docker, &self.volume_pool, &p.source_name, &p.target_name).await.map_err(err_tool)?)
    }

    // --- Stacks ---
    #[tool(name = "stacks_list", description = "List managed and discovered Docker Compose stacks.")]
    async fn stacks_list(&self, _: Parameters<EmptyParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&self.stacks.list_stacks(&self.docker).await.map_err(err_tool)?)
    }

    #[tool(name = "stack_get_files", description = "Read a stack's compose.yaml and .env file contents.")]
    async fn stack_get_files(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&self.stacks.get_stack_files(&p.id).await.map_err(err_tool)?)
    }

    #[tool(name = "stack_create", description = "Create a new Docker Compose stack.")]
    async fn stack_create(&self, Parameters(p): Parameters<StackCreateParams>) -> Result<CallToolResult, ErrorData> {
        let req = CreateStackRequest {
            name: p.name, source_type: p.source_type, compose_yaml: p.compose_yaml, env_content: p.env_content,
            compose_file_path: p.compose_file_path, env_file_path: p.env_file_path,
            auto_start: p.auto_start.unwrap_or(false), launch_now: p.launch_now,
        };
        json_ok(&self.stacks.create_stack(&self.docker, req).await.map_err(err_tool)?)
    }

    #[tool(name = "stack_update", description = "Update a managed stack's compose.yaml, .env, or autoStart setting.")]
    async fn stack_update(&self, Parameters(p): Parameters<StackUpdateParams>) -> Result<CallToolResult, ErrorData> {
        let req = UpdateStackRequest {
            name: p.name, compose_yaml: p.compose_yaml, env_content: p.env_content,
            compose_file_path: p.compose_file_path, env_file_path: p.env_file_path,
            auto_start: p.auto_start, redeploy: p.redeploy,
        };
        json_ok(&self.stacks.update_stack(&self.docker, &p.id, req).await.map_err(err_tool)?)
    }

    #[tool(name = "stack_up", description = "Run docker compose up -d for a stack.")]
    async fn stack_up(&self, Parameters(p): Parameters<StackUpParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.up_stack(&self.docker, &p.id, Some(StackUpOptions { build: p.build, pull: p.pull })).await.map_err(err_tool)?;
        json_ok(&self.stacks.get_stack_output(&p.id).await)
    }

    #[tool(name = "stack_down", description = "Run docker compose down for a stack.")]
    async fn stack_down(&self, Parameters(p): Parameters<StackDownParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.down_stack(&self.docker, &p.id, Some(StackDownOptions { remove_volumes: p.remove_volumes })).await.map_err(err_tool)?;
        json_ok(&self.stacks.get_stack_output(&p.id).await)
    }

    #[tool(name = "stack_start", description = "Start existing services in a stack.")]
    async fn stack_start(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.start_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Stack started")
    }

    #[tool(name = "stack_stop", description = "Stop running services in a stack.")]
    async fn stack_stop(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.stop_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Stack stopped")
    }

    #[tool(name = "stack_restart", description = "Restart all services in a stack.")]
    async fn stack_restart(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.restart_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        text_ok("Stack restarted")
    }

    #[tool(name = "stack_pull", description = "Pull latest images for all services in a stack.")]
    async fn stack_pull(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.pull_stack(&self.docker, &p.id).await.map_err(err_tool)?;
        json_ok(&self.stacks.get_stack_output(&p.id).await)
    }

    #[tool(name = "stack_get_output", description = "Get recent Docker Compose operation output for a stack.")]
    async fn stack_get_output(&self, Parameters(p): Parameters<IdParams>) -> Result<CallToolResult, ErrorData> {
        json_ok(&self.stacks.get_stack_output(&p.id).await)
    }

    #[tool(name = "stack_delete", description = "Delete a managed stack from Dockyard.")]
    async fn stack_delete(&self, Parameters(p): Parameters<StackDeleteParams>) -> Result<CallToolResult, ErrorData> {
        self.stacks.delete_stack(&self.docker, DeleteStackRequest { id: p.id, down_first: p.down_first, remove_volumes: p.remove_volumes }).await.map_err(err_tool)?;
        text_ok("Stack deleted")
    }
}
