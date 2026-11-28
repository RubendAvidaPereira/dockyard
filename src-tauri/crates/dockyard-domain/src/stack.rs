use serde::{Deserialize, Serialize};

use crate::container::{ContainerState, PortMapping};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StackStatus {
    Running,
    Partial,
    Stopped,
    Deploying,
    Error,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StackAction {
    Up,
    Down,
    Start,
    Stop,
    Restart,
    Pull,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackServiceSummary {
    pub container_id: String,
    pub short_id: String,
    pub name: String,
    pub service_name: String,
    pub image: String,
    pub state: ContainerState,
    pub status: String,
    pub ports: Vec<PortMapping>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackSummary {
    pub id: String,
    pub name: String,
    pub managed: bool,
    pub source_type: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub working_dir: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_file_path: Option<String>,
    pub auto_start: bool,
    pub status: StackStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub active_action: Option<StackAction>,
    pub services: Vec<StackServiceSummary>,
    pub running_count: usize,
    pub total_count: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub created_at: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackFilesContent {
    pub compose_yaml: String,
    pub env_content: String,
    pub editable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub compose_file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_file_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateStackRequest {
    pub name: String,
    pub source_type: String,
    pub compose_yaml: Option<String>,
    pub env_content: Option<String>,
    pub compose_file_path: Option<String>,
    pub env_file_path: Option<String>,
    pub auto_start: bool,
    pub launch_now: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStackRequest {
    pub name: Option<String>,
    pub compose_yaml: Option<String>,
    pub env_content: Option<String>,
    pub compose_file_path: Option<String>,
    pub env_file_path: Option<String>,
    pub auto_start: Option<bool>,
    pub redeploy: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteStackRequest {
    pub id: String,
    pub down_first: Option<bool>,
    pub remove_volumes: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackUpOptions {
    pub build: Option<bool>,
    pub pull: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackDownOptions {
    pub remove_volumes: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackOutputChunk {
    pub stack_id: String,
    pub op_id: String,
    pub stream: String,
    pub text: String,
    pub timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackOpStatusEvent {
    pub stack_id: String,
    pub stack_name: String,
    pub op_id: String,
    pub action: StackAction,
    pub status: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub auto_launch: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StackOutputBuffer {
    pub stack_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub op_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action: Option<StackAction>,
    pub running: bool,
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedStackFile {
    pub file_path: String,
    pub suggested_name: String,
}
