use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;

use dockyard_core::config::settings::load_settings;
use dockyard_core::services::redaction::redact_json_value;
use dockyard_domain::{
    McpApprovalRequest, McpApprovalResolution, McpApprovalStatus, McpRiskSeverity, McpSettings,
};
use tokio::sync::{Mutex, RwLock, broadcast, oneshot};
use uuid::Uuid;

use crate::policy::McpSafetyConfig;

#[derive(Debug, Clone)]
pub enum McpApprovalEvent {
    Requested(McpApprovalRequest),
    Resolved(McpApprovalResolution),
}

struct ApprovalDecision {
    approved: bool,
    reason: Option<String>,
}

struct PendingApproval {
    request: McpApprovalRequest,
    tx: oneshot::Sender<ApprovalDecision>,
}

#[derive(Clone)]
pub struct McpApprovalBroker {
    pending: Arc<Mutex<HashMap<String, PendingApproval>>>,
    event_tx: broadcast::Sender<McpApprovalEvent>,
}

impl Default for McpApprovalBroker {
    fn default() -> Self {
        Self::new()
    }
}

impl McpApprovalBroker {
    pub fn new() -> Self {
        let (event_tx, _) = broadcast::channel(64);
        Self {
            pending: Arc::new(Mutex::new(HashMap::new())),
            event_tx,
        }
    }

    pub fn subscribe(&self) -> broadcast::Receiver<McpApprovalEvent> {
        self.event_tx.subscribe()
    }

    pub async fn list_pending(&self) -> Vec<McpApprovalRequest> {
        let guard = self.pending.lock().await;
        let mut list: Vec<McpApprovalRequest> =
            guard.values().map(|entry| entry.request.clone()).collect();
        list.sort_by_key(|req| req.created_at_ms);
        list
    }

    pub async fn pending_count(&self) -> usize {
        self.pending.lock().await.len()
    }

    pub async fn request_approval(
        &self,
        tool_name: String,
        category: String,
        severity: McpRiskSeverity,
        summary: String,
        impact: String,
        arguments: serde_json::Value,
        target_label: String,
        is_remote_target: bool,
        timeout: Duration,
    ) -> Result<(), String> {
        let id = Uuid::new_v4().to_string();
        let now_ms = chrono::Utc::now().timestamp_millis();
        let expires_at_ms = now_ms + timeout.as_millis() as i64;
        let redacted_args = redact_json_value(arguments).value;

        let request = McpApprovalRequest {
            id: id.clone(),
            tool_name: tool_name.clone(),
            category,
            severity,
            summary,
            impact,
            arguments: redacted_args,
            target_label,
            is_remote_target,
            created_at_ms: now_ms,
            expires_at_ms,
        };

        let (tx, rx) = oneshot::channel();
        {
            let mut guard = self.pending.lock().await;
            guard.insert(
                id.clone(),
                PendingApproval {
                    request: request.clone(),
                    tx,
                },
            );
        }

        let _ = self.event_tx.send(McpApprovalEvent::Requested(request));

        match tokio::time::timeout(timeout, rx).await {
            Ok(Ok(decision)) => {
                if decision.approved {
                    Ok(())
                } else {
                    let detail = decision
                        .reason
                        .filter(|r| !r.trim().is_empty())
                        .unwrap_or_else(|| "User denied execution in Dockyard UI.".to_string());
                    Err(format!(
                        "Blocked by MCP Safe Mode: `{tool_name}` was denied ({detail})."
                    ))
                }
            }
            Ok(Err(_)) => Err(format!(
                "Blocked by MCP Safe Mode: approval request for `{tool_name}` was cancelled."
            )),
            Err(_) => {
                let removed = self.pending.lock().await.remove(&id);
                if removed.is_some() {
                    let _ = self.event_tx.send(McpApprovalEvent::Resolved(
                        McpApprovalResolution {
                            id,
                            tool_name: tool_name.clone(),
                            status: McpApprovalStatus::TimedOut,
                            reason: Some(format!(
                                "Approval timed out after {}s",
                                timeout.as_secs()
                            )),
                            resolved_at_ms: chrono::Utc::now().timestamp_millis(),
                        },
                    ));
                }
                Err(format!(
                    "Blocked by MCP Safe Mode: approval request for `{tool_name}` timed out after {}s.",
                    timeout.as_secs()
                ))
            }
        }
    }

    pub async fn resolve(
        &self,
        id: &str,
        approved: bool,
        reason: Option<String>,
    ) -> Result<McpApprovalResolution, String> {
        let entry = self
            .pending
            .lock()
            .await
            .remove(id)
            .ok_or_else(|| format!("Approval request '{id}' is no longer pending."))?;

        let resolution = McpApprovalResolution {
            id: id.to_string(),
            tool_name: entry.request.tool_name.clone(),
            status: if approved {
                McpApprovalStatus::Approved
            } else {
                McpApprovalStatus::Denied
            },
            reason: reason.clone(),
            resolved_at_ms: chrono::Utc::now().timestamp_millis(),
        };

        let _ = entry.tx.send(ApprovalDecision { approved, reason });
        let _ = self
            .event_tx
            .send(McpApprovalEvent::Resolved(resolution.clone()));
        Ok(resolution)
    }

    pub async fn cancel_all(&self) {
        let entries: Vec<(String, PendingApproval)> = {
            let mut guard = self.pending.lock().await;
            guard.drain().collect()
        };
        let now_ms = chrono::Utc::now().timestamp_millis();
        for (id, entry) in entries {
            let _ = self.event_tx.send(McpApprovalEvent::Resolved(
                McpApprovalResolution {
                    id,
                    tool_name: entry.request.tool_name,
                    status: McpApprovalStatus::Cancelled,
                    reason: Some("MCP server stopped".to_string()),
                    resolved_at_ms: now_ms,
                },
            ));
            drop(entry.tx);
        }
    }
}

#[derive(Clone)]
pub struct McpSafetyContext {
    config: Arc<RwLock<McpSafetyConfig>>,
    reload_from_disk: bool,
    broker: Option<McpApprovalBroker>,
}

impl McpSafetyContext {
    pub fn for_http(settings: &McpSettings, broker: McpApprovalBroker) -> Self {
        Self {
            config: Arc::new(RwLock::new(McpSafetyConfig::from(settings))),
            reload_from_disk: false,
            broker: Some(broker),
        }
    }

    pub fn for_stdio(settings: &McpSettings) -> Self {
        Self {
            config: Arc::new(RwLock::new(McpSafetyConfig::from(settings))),
            reload_from_disk: true,
            broker: None,
        }
    }

    pub async fn current_config(&self) -> McpSafetyConfig {
        if self.reload_from_disk {
            let settings = load_settings();
            let next = McpSafetyConfig::from(&settings.mcp);
            *self.config.write().await = next;
            next
        } else {
            *self.config.read().await
        }
    }

    pub async fn update_config(&self, settings: &McpSettings) {
        *self.config.write().await = McpSafetyConfig::from(settings);
    }

    pub async fn should_redact(&self) -> bool {
        self.current_config().await.redact_secrets
    }

    pub async fn is_safe_mode(&self) -> bool {
        self.current_config().await.safe_mode
    }

    #[allow(clippy::too_many_arguments)]
    pub async fn check_approval(
        &self,
        tool_name: &str,
        category: &str,
        severity: McpRiskSeverity,
        summary: String,
        impact: &str,
        arguments: serde_json::Value,
        target_label: String,
        is_remote_target: bool,
    ) -> Result<(), String> {
        let cfg = self.current_config().await;
        if !cfg.safe_mode {
            return Ok(());
        }

        let Some(broker) = &self.broker else {
            return Err(format!(
                "Blocked by MCP Safe Mode: `{tool_name}` requires interactive approval, which is unavailable in headless stdio mode. Connect to Dockyard's Streamable HTTP MCP server while the Dockyard app is running for interactive approval prompts, or disable MCP Safe Mode in Dockyard Settings."
            ));
        };

        broker
            .request_approval(
                tool_name.to_string(),
                category.to_string(),
                severity,
                summary,
                impact.to_string(),
                arguments,
                target_label,
                is_remote_target,
                Duration::from_secs(cfg.approval_timeout_secs),
            )
            .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn safe_mode_off_allows_without_prompt() {
        let broker = McpApprovalBroker::new();
        let settings = McpSettings {
            safe_mode: false,
            ..McpSettings::default()
        };
        let ctx = McpSafetyContext::for_http(&settings, broker.clone());

        let res = ctx
            .check_approval(
                "container_remove",
                "Containers",
                McpRiskSeverity::Critical,
                "Remove container web".into(),
                "Deletes container",
                json!({ "id": "web" }),
                "Local".into(),
                false,
            )
            .await;

        assert!(res.is_ok());
        assert_eq!(broker.pending_count().await, 0);
    }

    #[tokio::test]
    async fn approve_and_deny_flows_and_redacts_arguments() {
        let broker = McpApprovalBroker::new();
        let settings = McpSettings::default();
        let ctx = McpSafetyContext::for_http(&settings, broker.clone());
        let mut rx = broker.subscribe();

        // Approve flow + verify argument redaction
        let ctx_approve = ctx.clone();
        let handle = tokio::spawn(async move {
            ctx_approve
                .check_approval(
                    "stack_update",
                    "Stacks",
                    McpRiskSeverity::High,
                    "Update stack app".into(),
                    "Updates compose.yaml / .env",
                    json!({ "id": "app", "env_content": "DB_PASSWORD=topsecret" }),
                    "Local".into(),
                    false,
                )
                .await
        });

        let req = match rx.recv().await.unwrap() {
            McpApprovalEvent::Requested(r) => r,
            other => panic!("unexpected event: {other:?}"),
        };
        assert_eq!(req.arguments["env_content"], "DB_PASSWORD=[REDACTED]");
        assert_eq!(broker.pending_count().await, 1);

        let resolution = broker.resolve(&req.id, true, None).await.unwrap();
        assert_eq!(resolution.status, McpApprovalStatus::Approved);
        assert!(handle.await.unwrap().is_ok());
        assert_eq!(broker.pending_count().await, 0);

        // Deny flow with reason
        let ctx_deny = ctx.clone();
        let handle2 = tokio::spawn(async move {
            ctx_deny
                .check_approval(
                    "container_remove",
                    "Containers",
                    McpRiskSeverity::Critical,
                    "Remove container db".into(),
                    "Deletes container",
                    json!({ "id": "db" }),
                    "Remote VPS".into(),
                    true,
                )
                .await
        });

        let req2 = loop {
            if let McpApprovalEvent::Requested(r) = rx.recv().await.unwrap() {
                break r;
            }
        };
        let res2 = broker
            .resolve(&req2.id, false, Some("Not in prod".into()))
            .await
            .unwrap();
        assert_eq!(res2.status, McpApprovalStatus::Denied);
        let err = handle2.await.unwrap().unwrap_err();
        assert!(err.contains("Not in prod"));
    }

    #[tokio::test]
    async fn timeout_and_cancel_cleanup_pending() {
        let broker = McpApprovalBroker::new();
        let err = broker
            .request_approval(
                "volumes_prune".into(),
                "Volumes".into(),
                McpRiskSeverity::Critical,
                "Prune volumes".into(),
                "Deletes unused volumes".into(),
                json!({}),
                "Local".into(),
                false,
                Duration::from_millis(30),
            )
            .await
            .unwrap_err();
        assert!(err.contains("timed out"));
        assert_eq!(broker.pending_count().await, 0);

        let broker_c = broker.clone();
        let mut rx = broker.subscribe();
        let handle = tokio::spawn(async move {
            broker_c
                .request_approval(
                    "images_prune".into(),
                    "Images".into(),
                    McpRiskSeverity::Critical,
                    "Prune images".into(),
                    "Deletes unused images".into(),
                    json!({}),
                    "Local".into(),
                    false,
                    Duration::from_secs(10),
                )
                .await
        });

        let _ = rx.recv().await.unwrap();
        assert_eq!(broker.pending_count().await, 1);
        broker.cancel_all().await;
        assert_eq!(broker.pending_count().await, 0);
        let cancel_err = handle.await.unwrap().unwrap_err();
        assert!(cancel_err.contains("cancelled"));
    }

    #[tokio::test]
    async fn headless_stdio_denies_destructive_when_safe_mode_on() {
        let settings = McpSettings::default();
        let ctx = McpSafetyContext {
            config: Arc::new(RwLock::new(McpSafetyConfig::from(&settings))),
            reload_from_disk: false,
            broker: None,
        };
        let err = ctx
            .check_approval(
                "container_remove",
                "Containers",
                McpRiskSeverity::Critical,
                "Remove container".into(),
                "Deletes container",
                json!({ "id": "c1" }),
                "Local".into(),
                false,
            )
            .await
            .unwrap_err();
        assert!(err.contains("headless stdio mode"));
    }
}
