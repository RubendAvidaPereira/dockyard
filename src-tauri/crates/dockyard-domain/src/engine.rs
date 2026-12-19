use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ConnectionMode {
    #[default]
    Auto,
    Windows,
    Wsl,
    Unix,
    Ssh,
    Custom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SshAuthMethod {
    #[default]
    Key,
    Password,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshEngineTarget {
    pub id: String,
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub auth_method: SshAuthMethod,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identity_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub remote_socket: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_saved_password: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub has_saved_passphrase: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshConfigHostInfo {
    pub alias: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub port: Option<u16>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub identity_file: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTargetTestRequest {
    pub url: String,
    #[serde(default)]
    pub auth_method: SshAuthMethod,
    pub identity_file: Option<String>,
    pub remote_socket: Option<String>,
    pub password: Option<String>,
    #[serde(default)]
    pub passphrase: Option<String>,
    pub target_id: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SshTargetTestResult {
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub server_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub os: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub architecture: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resolved_endpoint: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub passphrase_required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub key_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DockerConnectionConfig {
    pub mode: ConnectionMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wsl_distro: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub custom_host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_target_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_host: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_auth_method: Option<SshAuthMethod>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_identity_file: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_remote_socket: Option<String>,
    #[serde(default, skip_serializing)]
    pub ssh_password: Option<String>,
    #[serde(default, skip_serializing)]
    pub ssh_passphrase: Option<String>,
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerConnectionConfigPatch {
    pub mode: Option<ConnectionMode>,
    pub wsl_distro: Option<String>,
    pub custom_host: Option<String>,
    pub ssh_target_id: Option<String>,
    pub ssh_host: Option<String>,
    pub ssh_auth_method: Option<SshAuthMethod>,
    pub ssh_identity_file: Option<String>,
    pub ssh_remote_socket: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WslDistroInfo {
    pub name: String,
    pub has_docker_socket: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_default: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub state: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ResolvedTarget {
    Windows,
    Wsl,
    Unix,
    Ssh,
    Custom,
    #[default]
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerEngineStatus {
    pub connected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub connecting: Option<bool>,
    pub target_label: String,
    pub mode: ConnectionMode,
    pub resolved_target: ResolvedTarget,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wsl_distro: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ssh_target_id: Option<String>,
    pub endpoint: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hint: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssh_passphrase_required: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ssh_key_path: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DaemonConfigTargetKind {
    Wsl,
    WindowsDesktop,
    WindowsService,
    Unix,
    Remote,
    None,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DaemonConfigInfo {
    pub target_kind: DaemonConfigTargetKind,
    pub target_label: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wsl_distro: Option<String>,
    pub file_path: String,
    pub exists: bool,
    pub editable: bool,
    pub can_restart: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_hint: Option<String>,
    pub content: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub parse_error: Option<String>,
    pub active_insecure_registries: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDaemonConfigRequest {
    pub content: String,
    pub restart: Option<bool>,
    pub wsl_distro: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveDaemonConfigResult {
    pub saved: bool,
    pub file_path: String,
    pub restarted: bool,
    pub reconnected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine_status: Option<DockerEngineStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestartDaemonResult {
    pub restarted: bool,
    pub reconnected: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub restart_method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine_status: Option<DockerEngineStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub name: String,
    pub server_version: String,
    pub api_version: String,
    pub os: String,
    pub os_type: String,
    pub architecture: String,
    pub cpus: i64,
    pub mem_total: i64,
    pub containers: i64,
    pub containers_running: i64,
    pub containers_paused: i64,
    pub containers_stopped: i64,
    pub images: i64,
    pub driver: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemDiskUsage {
    pub images_size: i64,
    pub containers_size: i64,
    pub volumes_size: i64,
    pub build_cache_size: i64,
    pub total_size: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DockerEventMessage {
    #[serde(rename = "type")]
    pub event_type: String,
    pub action: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    pub time: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerResourceSample {
    pub id: String,
    pub name: String,
    pub image: String,
    pub cpu_percent: f64,
    pub memory_usage: u64,
    pub memory_limit: u64,
    pub memory_percent: f64,
    pub network_rx: u64,
    pub network_tx: u64,
    pub block_read: u64,
    pub block_write: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStatsSnapshot {
    pub timestamp: i64,
    pub running_containers: usize,
    pub sampled_containers: usize,
    pub total_cpu_percent: f64,
    pub total_memory_usage: u64,
    pub total_network_rx: u64,
    pub total_network_tx: u64,
    pub total_block_read: u64,
    pub total_block_write: u64,
    pub containers: Vec<ContainerResourceSample>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PruneResult {
    pub space_reclaimed: u64,
    pub deleted_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum EnginePackageManager {
    Apt,
    Dnf,
    Yum,
    Pacman,
    Apk,
    Zypper,
    Snap,
    DockerDesktop,
    WindowsService,
    StaticBinary,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum EnginePackageFlavor {
    DockerCe,
    DockerIo,
    MobyEngine,
    Rootless,
    DockerDesktop,
    WindowsNative,
    #[default]
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum EngineUpgradeCapability {
    Automatic,
    TerminalAssisted,
    #[default]
    ManualOnly,
    ManagedExternally,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum EngineUpdateSeverity {
    Patch,
    Minor,
    Major,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum EngineUpdateStage {
    #[default]
    Idle,
    Preflight,
    RefreshingRepos,
    MigratingRepo,
    Upgrading,
    Restarting,
    Reconnecting,
    Verifying,
    Completed,
    Failed,
    Cancelled,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum EngineUpdateAction {
    #[default]
    Upgrade,
    MigrateDockerCe,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineInstalledPackage {
    pub name: String,
    pub installed_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub candidate_version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdateCheckResult {
    pub target_key: String,
    pub target_label: String,
    pub resolved_target: ResolvedTarget,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latest_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repo_candidate_version: Option<String>,
    pub update_available: bool,
    pub repo_update_available: bool,
    pub is_recent_release: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub severity: Option<EngineUpdateSeverity>,
    pub package_manager: EnginePackageManager,
    pub package_flavor: EnginePackageFlavor,
    pub capability: EngineUpgradeCapability,
    pub can_migrate_to_docker_ce: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub migration_command: Option<String>,
    pub installed_packages: Vec<EngineInstalledPackage>,
    pub running_containers: i64,
    pub live_restore_enabled: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recommended_command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_terminal_profile_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<String>,
    pub release_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub checked_at_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdateStartRequest {
    pub expected_target_key: String,
    #[serde(default)]
    pub action: EngineUpdateAction,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub include_companion_packages: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdateOutputChunk {
    pub op_id: String,
    pub stream: String,
    pub text: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdateStatusEvent {
    pub op_id: String,
    pub target_key: String,
    pub action: EngineUpdateAction,
    pub stage: EngineUpdateStage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub engine_status: Option<DockerEngineStatus>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineUpdateRuntimeSnapshot {
    pub running: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub op_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target_key: Option<String>,
    pub action: EngineUpdateAction,
    pub stage: EngineUpdateStage,
    pub output: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub previous_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub new_version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn engine_update_check_result_serde_roundtrip() {
        let sample = EngineUpdateCheckResult {
            target_key: "wsl:Ubuntu".to_string(),
            target_label: "WSL · Ubuntu".to_string(),
            resolved_target: ResolvedTarget::Wsl,
            current_version: "27.5.1".to_string(),
            latest_version: Some("28.1.0".to_string()),
            repo_candidate_version: Some("5:28.1.0-1~ubuntu.24.04~noble".to_string()),
            update_available: true,
            repo_update_available: true,
            is_recent_release: true,
            severity: Some(EngineUpdateSeverity::Major),
            package_manager: EnginePackageManager::Apt,
            package_flavor: EnginePackageFlavor::DockerCe,
            capability: EngineUpgradeCapability::Automatic,
            can_migrate_to_docker_ce: false,
            migration_command: None,
            installed_packages: vec![EngineInstalledPackage {
                name: "docker-ce".to_string(),
                installed_version: "5:27.5.1-1~ubuntu.24.04~noble".to_string(),
                candidate_version: Some("5:28.1.0-1~ubuntu.24.04~noble".to_string()),
            }],
            running_containers: 3,
            live_restore_enabled: true,
            recommended_command: Some("apt-get update && apt-get install -y --only-upgrade docker-ce".to_string()),
            host_terminal_profile_id: Some("wsl:Ubuntu".to_string()),
            release_notes: Some("Release notes".to_string()),
            release_url: "https://github.com/moby/moby/releases/tag/docker-v28.1.0".to_string(),
            published_at: Some("2026-12-01T12:00:00Z".to_string()),
            warning: None,
            error: None,
            checked_at_ms: 1_764_879_000_000,
        };

        let val = serde_json::to_value(&sample).unwrap();
        assert_eq!(val["targetKey"], "wsl:Ubuntu");
        assert_eq!(val["packageManager"], "apt");
        assert_eq!(val["packageFlavor"], "docker-ce");
        assert_eq!(val["capability"], "automatic");
        assert_eq!(val["severity"], "major");
        assert_eq!(val["installedPackages"][0]["installedVersion"], "5:27.5.1-1~ubuntu.24.04~noble");
        assert!(val.get("migrationCommand").is_none());

        let roundtrip: EngineUpdateCheckResult = serde_json::from_value(val).unwrap();
        assert_eq!(roundtrip.target_key, sample.target_key);
        assert_eq!(roundtrip.package_manager, EnginePackageManager::Apt);
        assert_eq!(roundtrip.package_flavor, EnginePackageFlavor::DockerCe);
        assert_eq!(roundtrip.capability, EngineUpgradeCapability::Automatic);
        assert_eq!(roundtrip.severity, Some(EngineUpdateSeverity::Major));
        assert_eq!(roundtrip.installed_packages, sample.installed_packages);
    }

    #[test]
    fn engine_update_start_request_and_status_event_serde_roundtrip() {
        let req_json = serde_json::json!({
            "expectedTargetKey": "unix:/var/run/docker.sock",
            "action": "migrate-docker-ce",
            "includeCompanionPackages": true
        });
        let req: EngineUpdateStartRequest = serde_json::from_value(req_json).unwrap();
        assert_eq!(req.expected_target_key, "unix:/var/run/docker.sock");
        assert_eq!(req.action, EngineUpdateAction::MigrateDockerCe);
        assert_eq!(req.include_companion_packages, Some(true));

        let req_default: EngineUpdateStartRequest =
            serde_json::from_value(serde_json::json!({ "expectedTargetKey": "wsl:Debian" })).unwrap();
        assert_eq!(req_default.action, EngineUpdateAction::Upgrade);
        assert_eq!(req_default.include_companion_packages, None);

        let evt = EngineUpdateStatusEvent {
            op_id: "op-1".to_string(),
            target_key: "unix:/var/run/docker.sock".to_string(),
            action: EngineUpdateAction::MigrateDockerCe,
            stage: EngineUpdateStage::RefreshingRepos,
            message: Some("Refreshing APT metadata".to_string()),
            previous_version: Some("24.0.7".to_string()),
            new_version: None,
            error: None,
            engine_status: None,
        };
        let evt_val = serde_json::to_value(&evt).unwrap();
        assert_eq!(evt_val["opId"], "op-1");
        assert_eq!(evt_val["action"], "migrate-docker-ce");
        assert_eq!(evt_val["stage"], "refreshing-repos");
        let evt_rt: EngineUpdateStatusEvent = serde_json::from_value(evt_val).unwrap();
        assert_eq!(evt_rt.stage, EngineUpdateStage::RefreshingRepos);
        assert_eq!(evt_rt.action, EngineUpdateAction::MigrateDockerCe);
    }
}
