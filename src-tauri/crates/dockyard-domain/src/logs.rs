use serde::{Deserialize, Serialize};
use std::collections::HashMap;

use crate::container::ContainerState;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, schemars::JsonSchema)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Error,
    Warn,
    Info,
    Debug,
    Unknown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub id: String,
    pub container_id: String,
    pub short_id: String,
    pub container_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_project: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_service: Option<String>,
    pub stream: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub timestamp_ms: Option<i64>,
    pub message: String,
    pub plain_text: String,
    pub level: LogLevel,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub is_json: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TimeSpec {
    Number(f64),
    String(String),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiLogStartRequest {
    #[serde(default)]
    pub session_id: Option<String>,
    pub container_ids: Vec<String>,
    pub auto_attach_running: Option<bool>,
    pub tail: Option<usize>,
    pub since: Option<TimeSpec>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiLogUpdateRequest {
    pub session_id: String,
    pub container_ids: Vec<String>,
    pub auto_attach_running: Option<bool>,
    pub tail: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiLogStatusEvent {
    pub container_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_name: Option<String>,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MultiLogBatchEvent {
    pub session_id: String,
    pub entries: Vec<LogEntry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub statuses: Option<Vec<MultiLogStatusEvent>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScannedLogContainer {
    pub id: String,
    pub short_id: String,
    pub name: String,
    pub state: ContainerState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_project: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogContainerError {
    pub container_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub container_name: Option<String>,
    pub error: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQueryRequest {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<TimeSpec>,
    pub until: Option<TimeSpec>,
    pub tail_per_container: Option<usize>,
    pub max_lines: Option<usize>,
    pub stream: Option<String>,
    pub levels: Option<Vec<LogLevel>>,
    pub sort: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogQueryResponse {
    pub entries: Vec<LogEntry>,
    pub scanned_containers: Vec<ScannedLogContainer>,
    pub total_matched: usize,
    pub truncated: bool,
    pub errors: Vec<LogContainerError>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSearchRequest {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<TimeSpec>,
    pub until: Option<TimeSpec>,
    pub tail_per_container: Option<usize>,
    pub max_lines: Option<usize>,
    pub stream: Option<String>,
    pub levels: Option<Vec<LogLevel>>,
    pub sort: Option<String>,
    pub query: Option<String>,
    pub regex: Option<bool>,
    pub case_sensitive: Option<bool>,
    pub exclude: Option<String>,
    pub exclude_regex: Option<bool>,
    pub context_lines: Option<usize>,
    pub max_matches: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSearchMatch {
    pub entry: LogEntry,
    pub before: Vec<LogEntry>,
    pub after: Vec<LogEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSearchResponse {
    pub matches: Vec<LogSearchMatch>,
    pub scanned_containers: Vec<ScannedLogContainer>,
    pub counts_by_container: HashMap<String, usize>,
    pub total_scanned_lines: usize,
    pub total_matches: usize,
    pub truncated: bool,
    pub errors: Vec<LogContainerError>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSummaryRequest {
    pub container_ids: Option<Vec<String>>,
    pub stack: Option<String>,
    pub running_only: Option<bool>,
    pub since: Option<TimeSpec>,
    pub until: Option<TimeSpec>,
    pub tail_per_container: Option<usize>,
    pub include_warnings: Option<bool>,
    pub max_groups: Option<usize>,
    pub max_recent_errors: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContainerLogStats {
    pub container_id: String,
    pub short_id: String,
    pub container_name: String,
    pub state: ContainerState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_project: Option<String>,
    pub total_lines: usize,
    pub stdout_lines: usize,
    pub stderr_lines: usize,
    pub levels: HashMap<String, usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_log_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_log_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogErrorGroup {
    pub signature: String,
    pub level: String,
    pub count: usize,
    pub containers: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_seen: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_seen: Option<String>,
    pub sample: LogEntry,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSummaryTotals {
    pub lines: usize,
    pub stdout: usize,
    pub stderr: usize,
    pub levels: HashMap<String, usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogSummaryResponse {
    pub containers: Vec<ContainerLogStats>,
    pub totals: LogSummaryTotals,
    pub error_groups: Vec<LogErrorGroup>,
    pub recent_errors: Vec<LogEntry>,
    pub errors: Vec<LogContainerError>,
}
