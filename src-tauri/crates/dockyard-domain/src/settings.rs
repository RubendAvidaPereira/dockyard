use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::engine::{DockerConnectionConfig, DockerConnectionConfigPatch, SshEngineTarget};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
    System,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum ThemeStyle {
    #[default]
    Aesthetic,
    Retro,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "kebab-case")]
pub enum ThemeColor {
    #[default]
    PastelBlue,
    OceanCyan,
    SynthViolet,
    ArcadeRose,
    EmeraldMint,
    SunsetAmber,
}

fn default_true() -> bool {
    true
}

fn default_approval_timeout_secs() -> u64 {
    120
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSettings {
    pub enabled: bool,
    pub port: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auth_token: Option<String>,
    #[serde(default = "default_true")]
    pub safe_mode: bool,
    #[serde(default = "default_true")]
    pub redact_secrets: bool,
    #[serde(default = "default_approval_timeout_secs")]
    pub approval_timeout_secs: u64,
}

impl Default for McpSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            port: 47832,
            auth_token: None,
            safe_mode: true,
            redact_secrets: true,
            approval_timeout_secs: 120,
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpSettingsPatch {
    pub enabled: Option<bool>,
    pub port: Option<u16>,
    pub auth_token: Option<String>,
    pub safe_mode: Option<bool>,
    pub redact_secrets: Option<bool>,
    pub approval_timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerStatus {
    pub running: bool,
    pub enabled: bool,
    pub port: u16,
    pub url: String,
    pub auth_enabled: bool,
    pub safe_mode: bool,
    pub redact_secrets: bool,
    pub pending_approvals: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub connection: DockerConnectionConfig,
    #[serde(default)]
    pub ssh_targets: Vec<SshEngineTarget>,
    pub theme: ThemeMode,
    #[serde(default)]
    pub theme_style: ThemeStyle,
    #[serde(default)]
    pub theme_color: ThemeColor,
    pub log_buffer_limit: u32,
    pub mcp: McpSettings,
    pub launch_at_startup: bool,
    pub start_minimized: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub minimize_to_tray_on_close: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tray_notifications: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub volume_helper_image: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_check_updates: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_check_engine_updates: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_update_engine: Option<bool>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub dismissed_engine_versions: HashMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub redact_secrets_in_ui: Option<bool>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            connection: DockerConnectionConfig::default(),
            ssh_targets: Vec::new(),
            theme: ThemeMode::Dark,
            theme_style: ThemeStyle::Aesthetic,
            theme_color: ThemeColor::PastelBlue,
            log_buffer_limit: 2000,
            mcp: McpSettings::default(),
            launch_at_startup: false,
            start_minimized: false,
            minimize_to_tray_on_close: Some(true),
            tray_notifications: Some(true),
            volume_helper_image: Some("auto".to_string()),
            auto_check_updates: Some(true),
            auto_check_engine_updates: Some(true),
            auto_update_engine: Some(false),
            dismissed_engine_versions: HashMap::new(),
            redact_secrets_in_ui: Some(true),
        }
    }
}

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettingsPatch {
    pub connection: Option<DockerConnectionConfigPatch>,
    pub ssh_targets: Option<Vec<SshEngineTarget>>,
    pub theme: Option<ThemeMode>,
    pub theme_style: Option<ThemeStyle>,
    pub theme_color: Option<ThemeColor>,
    pub log_buffer_limit: Option<u32>,
    pub mcp: Option<McpSettingsPatch>,
    pub launch_at_startup: Option<bool>,
    pub start_minimized: Option<bool>,
    pub minimize_to_tray_on_close: Option<bool>,
    pub tray_notifications: Option<bool>,
    pub volume_helper_image: Option<String>,
    pub auto_check_updates: Option<bool>,
    pub auto_check_engine_updates: Option<bool>,
    pub auto_update_engine: Option<bool>,
    pub dismissed_engine_versions: Option<HashMap<String, String>>,
    pub redact_secrets_in_ui: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalTerminalRequest {
    pub target: String,
    pub id_or_name: String,
    pub workdir: Option<String>,
    pub shell: Option<String>,
    pub user: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliCommandInfo {
    pub command: String,
    pub target_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlatformInfo {
    pub os: String,
    pub arch: String,
    pub supports_wsl: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub display_server: Option<String>,
}
