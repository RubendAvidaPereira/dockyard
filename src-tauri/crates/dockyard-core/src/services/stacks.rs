use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::{Mutex, broadcast};
use uuid::Uuid;

use crate::config::paths::get_user_data_dir;
use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::compose_runner::run_compose_command_cancellable;
use crate::services::containers::{
    list_containers, restart_container, start_container, stop_container,
};
use crate::services::tasks::CancelToken;
use crate::infrastructure::stacks_store::{StacksStore, StoredStack};
use dockyard_domain::{
    ContainerState, ContainerSummary, CreateStackRequest, DeleteStackRequest, ResolvedTarget,
    StackAction, StackDownOptions, StackFilesContent, StackOpStatusEvent, StackOutputBuffer,
    StackOutputChunk, StackServiceSummary, StackStatus, StackSummary, StackUpOptions,
    UpdateStackRequest,
};

const MAX_OUTPUT_CHARS: usize = 64 * 1024;

#[derive(Clone, Default)]
pub struct StackRuntime {
    active_ops: Arc<Mutex<HashMap<String, (String, StackAction)>>>,
    cancel_tokens: Arc<Mutex<HashMap<String, CancelToken>>>,
    output_buffers: Arc<Mutex<HashMap<String, StackOutputBuffer>>>,
    last_errors: Arc<Mutex<HashMap<String, String>>>,
    auto_launch_endpoints: Arc<Mutex<HashSet<String>>>,
    output_tx: Option<broadcast::Sender<StackOutputChunk>>,
    status_tx: Option<broadcast::Sender<StackOpStatusEvent>>,
}

impl StackRuntime {
    pub fn new() -> (
        Self,
        broadcast::Receiver<StackOutputChunk>,
        broadcast::Receiver<StackOpStatusEvent>,
    ) {
        let (output_tx, output_rx) = broadcast::channel(256);
        let (status_tx, status_rx) = broadcast::channel(128);
        (
            Self {
                active_ops: Arc::new(Mutex::new(HashMap::new())),
                cancel_tokens: Arc::new(Mutex::new(HashMap::new())),
                output_buffers: Arc::new(Mutex::new(HashMap::new())),
                last_errors: Arc::new(Mutex::new(HashMap::new())),
                auto_launch_endpoints: Arc::new(Mutex::new(HashSet::new())),
                output_tx: Some(output_tx),
                status_tx: Some(status_tx),
            },
            output_rx,
            status_rx,
        )
    }

    pub async fn cancel_stack_op(&self, stack_id: &str) -> bool {
        let guard = self.cancel_tokens.lock().await;
        if let Some(token) = guard.get(stack_id) {
            token.cancel();
            true
        } else {
            false
        }
    }

    pub fn subscribe_output(&self) -> Option<broadcast::Receiver<StackOutputChunk>> {
        self.output_tx.as_ref().map(|tx| tx.subscribe())
    }

    pub fn subscribe_status(&self) -> Option<broadcast::Receiver<StackOpStatusEvent>> {
        self.status_tx.as_ref().map(|tx| tx.subscribe())
    }

    fn get_store() -> StacksStore {
        StacksStore::new(get_user_data_dir().join("stacks"))
    }

    fn to_service_summary(c: &ContainerSummary) -> StackServiceSummary {
        StackServiceSummary {
            container_id: c.id.clone(),
            short_id: c.short_id.clone(),
            name: c.name.clone(),
            service_name: c.compose_service.clone().unwrap_or_else(|| c.name.clone()),
            image: c.image.clone(),
            state: c.state,
            status: c.status.clone(),
            ports: c.ports.clone(),
        }
    }

    fn compute_status(
        active: Option<&(String, StackAction)>,
        last_err: Option<&String>,
        services: &[StackServiceSummary],
    ) -> (StackStatus, usize, usize) {
        let total = services.len();
        let running = services
            .iter()
            .filter(|s| s.state == ContainerState::Running)
            .count();

        if active.is_some() {
            return (StackStatus::Deploying, running, total);
        }
        if total == 0 {
            return (
                if last_err.is_some() {
                    StackStatus::Error
                } else {
                    StackStatus::Stopped
                },
                running,
                total,
            );
        }
        if running == total {
            return (StackStatus::Running, running, total);
        }
        if running > 0 {
            return (StackStatus::Partial, running, total);
        }
        (StackStatus::Stopped, running, total)
    }

    pub async fn list_stacks(&self, mgr: &DockerClientManager) -> Result<Vec<StackSummary>, String> {
        let store = Self::get_store();
        let stored_list = store.list();
        let containers = list_containers(mgr, false).await.unwrap_or_default();

        let mut by_project: HashMap<String, Vec<ContainerSummary>> = HashMap::new();
        for c in containers {
            if let Some(ref project) = c.compose_project {
                by_project
                    .entry(project.to_lowercase())
                    .or_default()
                    .push(c);
            }
        }

        let active_guard = self.active_ops.lock().await;
        let err_guard = self.last_errors.lock().await;

        let mut managed_names = HashSet::new();
        let mut out = Vec::new();

        for stored in stored_list {
            let key = stored.name.to_lowercase();
            managed_names.insert(key.clone());
            let mut services: Vec<StackServiceSummary> = by_project
                .get(&key)
                .map(|list| list.iter().map(Self::to_service_summary).collect())
                .unwrap_or_default();
            services.sort_by(|a, b| a.service_name.cmp(&b.service_name));

            let active = active_guard.get(&stored.id);
            let last_err = err_guard.get(&stored.id);
            let (status, running_count, total_count) =
                Self::compute_status(active, last_err, &services);

            out.push(StackSummary {
                id: stored.id,
                name: stored.name,
                managed: true,
                source_type: stored.source_type,
                compose_file_path: Some(stored.compose_file_path),
                working_dir: Some(stored.working_dir),
                env_file_path: stored.env_file_path,
                auto_start: stored.auto_start,
                status,
                active_action: active.map(|(_, a)| *a),
                services,
                running_count,
                total_count,
                last_error: last_err.cloned(),
                created_at: Some(stored.created_at),
                updated_at: Some(stored.updated_at),
            });
        }

        for (project_lower, list) in by_project {
            if managed_names.contains(&project_lower) {
                continue;
            }
            let project_name = list
                .first()
                .and_then(|c| c.compose_project.clone())
                .unwrap_or(project_lower);
            let id = format!("discovered:{project_name}");
            let mut services: Vec<StackServiceSummary> =
                list.iter().map(Self::to_service_summary).collect();
            services.sort_by(|a, b| a.service_name.cmp(&b.service_name));

            let active = active_guard.get(&id);
            let last_err = err_guard.get(&id);
            let (status, running_count, total_count) =
                Self::compute_status(active, last_err, &services);

            let first_with_labels = list.iter().find(|c| {
                c.labels.contains_key("com.docker.compose.project.config_files")
                    || c.labels.contains_key("com.docker.compose.project.working_dir")
            });
            let compose_file_path = first_with_labels
                .and_then(|c| c.labels.get("com.docker.compose.project.config_files"))
                .and_then(|v| v.split(',').next())
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty());
            let working_dir = first_with_labels
                .and_then(|c| c.labels.get("com.docker.compose.project.working_dir"))
                .cloned();

            out.push(StackSummary {
                id,
                name: project_name,
                managed: false,
                source_type: "discovered".to_string(),
                compose_file_path,
                working_dir,
                env_file_path: None,
                auto_start: false,
                status,
                active_action: active.map(|(_, a)| *a),
                services,
                running_count,
                total_count,
                last_error: last_err.cloned(),
                created_at: None,
                updated_at: None,
            });
        }

        out.sort_by(|a, b| b.managed.cmp(&a.managed).then_with(|| a.name.cmp(&b.name)));
        Ok(out)
    }

    pub async fn get_stack_files(&self, id: &str) -> Result<StackFilesContent, String> {
        let store = Self::get_store();
        let stored = store
            .get_by_id(id)
            .ok_or_else(|| format!("Stack not found: {id}"))?;
        let compose_yaml = fs::read_to_string(&stored.compose_file_path).unwrap_or_default();
        let env_content = stored
            .env_file_path
            .as_deref()
            .and_then(|p| fs::read_to_string(p).ok())
            .unwrap_or_default();
        Ok(StackFilesContent {
            compose_yaml,
            env_content,
            editable: stored.source_type == "inline",
            compose_file_path: Some(stored.compose_file_path),
            env_file_path: stored.env_file_path,
        })
    }

    pub async fn get_stack_output(&self, id: &str) -> StackOutputBuffer {
        self.output_buffers
            .lock()
            .await
            .get(id)
            .cloned()
            .unwrap_or(StackOutputBuffer {
                stack_id: id.to_string(),
                op_id: None,
                action: None,
                running: false,
                text: String::new(),
                error: None,
            })
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_compose_op(
        &self,
        mgr: &DockerClientManager,
        stack_id: &str,
        stack_name: &str,
        compose_file_path: &str,
        working_dir: &str,
        env_file_path: Option<&str>,
        action: StackAction,
        subcommand_args: Vec<String>,
        auto_launch: bool,
    ) -> Result<(), String> {
        self.run_compose_op_with_cancel(
            mgr,
            stack_id,
            stack_name,
            compose_file_path,
            working_dir,
            env_file_path,
            action,
            subcommand_args,
            auto_launch,
            None,
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn run_compose_op_with_cancel(
        &self,
        mgr: &DockerClientManager,
        stack_id: &str,
        stack_name: &str,
        compose_file_path: &str,
        working_dir: &str,
        env_file_path: Option<&str>,
        action: StackAction,
        subcommand_args: Vec<String>,
        auto_launch: bool,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        if self.active_ops.lock().await.contains_key(stack_id) {
            return Err(format!(
                "An operation is already in progress for stack \"{stack_name}\"."
            ));
        }
        let op_id = Uuid::new_v4().to_string();
        let token = cancel.unwrap_or_default();
        self.active_ops
            .lock()
            .await
            .insert(stack_id.to_string(), (op_id.clone(), action));
        self.cancel_tokens
            .lock()
            .await
            .insert(stack_id.to_string(), token.clone());
        self.last_errors.lock().await.remove(stack_id);
        self.output_buffers.lock().await.insert(
            stack_id.to_string(),
            StackOutputBuffer {
                stack_id: stack_id.to_string(),
                op_id: Some(op_id.clone()),
                action: Some(action),
                running: true,
                text: String::new(),
                error: None,
            },
        );

        if let Some(ref tx) = self.status_tx {
            let _ = tx.send(StackOpStatusEvent {
                stack_id: stack_id.to_string(),
                stack_name: stack_name.to_string(),
                op_id: op_id.clone(),
                action,
                status: "running".to_string(),
                error: None,
                auto_launch: Some(auto_launch),
            });
        }

        let target = mgr.get_status().await;
        let ssh_tunnel_host = mgr.active_ssh_tunnel_url().await;
        let output_buffers = self.output_buffers.clone();
        let output_tx = self.output_tx.clone();
        let stack_id_owned = stack_id.to_string();
        let op_id_owned = op_id.clone();

        let res = run_compose_command_cancellable(
            &target,
            stack_name,
            compose_file_path,
            working_dir,
            env_file_path,
            &subcommand_args,
            ssh_tunnel_host.as_deref(),
            Some(token.clone()),
            |stream, text| {
                let chunk = StackOutputChunk {
                    stack_id: stack_id_owned.clone(),
                    op_id: op_id_owned.clone(),
                    stream: stream.to_string(),
                    text: text.clone(),
                    timestamp: chrono::Utc::now().timestamp_millis(),
                };
                if let Some(ref tx) = output_tx {
                    let _ = tx.send(chunk);
                }
                if let Ok(mut guard) = output_buffers.try_lock() {
                    if let Some(buf) = guard.get_mut(&stack_id_owned) {
                        buf.text.push_str(&text);
                        if buf.text.len() > MAX_OUTPUT_CHARS {
                            let trim = buf.text.len() - MAX_OUTPUT_CHARS;
                            buf.text.drain(..trim);
                        }
                    }
                }
            },
        )
        .await;

        self.cancel_tokens.lock().await.remove(stack_id);
        self.active_ops.lock().await.remove(stack_id);
        if token.is_cancelled() {
            let cancel_note = "\n[Cancelled by user]\n".to_string();
            if let Some(ref tx) = self.output_tx {
                let _ = tx.send(StackOutputChunk {
                    stack_id: stack_id.to_string(),
                    op_id: op_id.clone(),
                    stream: "stderr".to_string(),
                    text: cancel_note.clone(),
                    timestamp: chrono::Utc::now().timestamp_millis(),
                });
            }
            if let Some(buf) = self.output_buffers.lock().await.get_mut(stack_id) {
                buf.text.push_str(&cancel_note);
                buf.running = false;
                buf.error = Some("Cancelled by user".to_string());
            }
        }
        match res {
            Ok(0) => {
                if let Some(buf) = self.output_buffers.lock().await.get_mut(stack_id) {
                    buf.running = false;
                }
                if let Some(ref tx) = self.status_tx {
                    let _ = tx.send(StackOpStatusEvent {
                        stack_id: stack_id.to_string(),
                        stack_name: stack_name.to_string(),
                        op_id,
                        action,
                        status: "success".to_string(),
                        error: None,
                        auto_launch: Some(auto_launch),
                    });
                }
                Ok(())
            }
            Ok(code) => {
                let err = format!("docker compose exited with code {code}");
                self.last_errors
                    .lock()
                    .await
                    .insert(stack_id.to_string(), err.clone());
                if let Some(buf) = self.output_buffers.lock().await.get_mut(stack_id) {
                    buf.running = false;
                    buf.error = Some(err.clone());
                }
                if let Some(ref tx) = self.status_tx {
                    let _ = tx.send(StackOpStatusEvent {
                        stack_id: stack_id.to_string(),
                        stack_name: stack_name.to_string(),
                        op_id,
                        action,
                        status: "error".to_string(),
                        error: Some(err.clone()),
                        auto_launch: Some(auto_launch),
                    });
                }
                Err(err)
            }
            Err(err) => {
                self.last_errors
                    .lock()
                    .await
                    .insert(stack_id.to_string(), err.clone());
                if let Some(buf) = self.output_buffers.lock().await.get_mut(stack_id) {
                    buf.running = false;
                    buf.error = Some(err.clone());
                }
                if let Some(ref tx) = self.status_tx {
                    let _ = tx.send(StackOpStatusEvent {
                        stack_id: stack_id.to_string(),
                        stack_name: stack_name.to_string(),
                        op_id,
                        action,
                        status: "error".to_string(),
                        error: Some(err.clone()),
                        auto_launch: Some(auto_launch),
                    });
                }
                Err(err)
            }
        }
    }

    pub async fn create_stack(
        &self,
        mgr: &DockerClientManager,
        req: CreateStackRequest,
    ) -> Result<StackSummary, String> {
        let store = Self::get_store();
        let created = store.create(&req)?;
        if req.launch_now.unwrap_or(false) {
            self.up_stack(mgr, &created.id, None).await?;
        }
        self.list_stacks(mgr)
            .await?
            .into_iter()
            .find(|s| s.id == created.id)
            .ok_or_else(|| "Created stack not found".to_string())
    }

    pub async fn update_stack(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        req: UpdateStackRequest,
    ) -> Result<StackSummary, String> {
        let store = Self::get_store();
        let redeploy = req.redeploy.unwrap_or(false);
        let updated = store.update(id, &req)?;
        if redeploy {
            self.up_stack(mgr, &updated.id, None).await?;
        }
        self.list_stacks(mgr)
            .await?
            .into_iter()
            .find(|s| s.id == updated.id)
            .ok_or_else(|| "Updated stack not found".to_string())
    }

    pub async fn delete_stack(
        &self,
        mgr: &DockerClientManager,
        req: DeleteStackRequest,
    ) -> Result<(), String> {
        let store = Self::get_store();
        let stored = store
            .get_by_id(&req.id)
            .ok_or_else(|| format!("Stack not found: {}", req.id))?;
        if req.down_first.unwrap_or(false) {
            let _ = self
                .down_stack(
                    mgr,
                    &stored.id,
                    Some(StackDownOptions {
                        remove_volumes: req.remove_volumes,
                    }),
                )
                .await;
        }
        store.remove(&stored.id)
    }

    async fn resolve_target(
        &self,
        mgr: &DockerClientManager,
        id: &str,
    ) -> Result<(String, String, Option<String>, Option<String>), String> {
        let store = Self::get_store();
        if let Some(stored) = store.get_by_id(id) {
            return Ok((
                stored.name,
                stored.compose_file_path,
                Some(stored.working_dir),
                stored.env_file_path,
            ));
        }
        if let Some(project) = id.strip_prefix("discovered:") {
            let stacks = self.list_stacks(mgr).await?;
            if let Some(found) = stacks.into_iter().find(|s| s.name == project) {
                let cf = found.compose_file_path.ok_or_else(|| {
                    format!("Discovered stack \"{project}\" has no compose file path label.")
                })?;
                let wd = found.working_dir.unwrap_or_else(|| {
                    PathBuf::from(&cf)
                        .parent()
                        .map(|p| p.to_string_lossy().into_owned())
                        .unwrap_or_else(|| ".".to_string())
                });
                return Ok((project.to_string(), cf, Some(wd), None));
            }
        }
        Err(format!("Stack not found: {id}"))
    }

    pub async fn up_stack(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        opts: Option<StackUpOptions>,
    ) -> Result<(), String> {
        self.up_stack_with_cancel(mgr, id, opts, None).await
    }

    pub async fn up_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        opts: Option<StackUpOptions>,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        let (name, cf, wd, env) = self.resolve_target(mgr, id).await?;
        let mut args = vec!["up".to_string(), "-d".to_string()];
        if opts.as_ref().and_then(|o| o.build).unwrap_or(false) {
            args.push("--build".to_string());
        }
        if opts.as_ref().and_then(|o| o.pull).unwrap_or(false) {
            args.push("--pull".to_string());
            args.push("always".to_string());
        }
        self.run_compose_op_with_cancel(
            mgr,
            id,
            &name,
            &cf,
            wd.as_deref().unwrap_or("."),
            env.as_deref(),
            StackAction::Up,
            args,
            false,
            cancel,
        )
        .await
    }

    pub async fn down_stack(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        opts: Option<StackDownOptions>,
    ) -> Result<(), String> {
        self.down_stack_with_cancel(mgr, id, opts, None).await
    }

    pub async fn down_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        opts: Option<StackDownOptions>,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        let (name, cf, wd, env) = self.resolve_target(mgr, id).await?;
        let mut args = vec!["down".to_string()];
        if opts.and_then(|o| o.remove_volumes).unwrap_or(false) {
            args.push("-v".to_string());
        }
        self.run_compose_op_with_cancel(
            mgr,
            id,
            &name,
            &cf,
            wd.as_deref().unwrap_or("."),
            env.as_deref(),
            StackAction::Down,
            args,
            false,
            cancel,
        )
        .await
    }

    pub async fn start_stack(&self, mgr: &DockerClientManager, id: &str) -> Result<(), String> {
        self.start_stack_with_cancel(mgr, id, None).await
    }

    pub async fn start_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        if let Ok((name, cf, wd, env)) = self.resolve_target(mgr, id).await {
            return self
                .run_compose_op_with_cancel(
                    mgr,
                    id,
                    &name,
                    &cf,
                    wd.as_deref().unwrap_or("."),
                    env.as_deref(),
                    StackAction::Start,
                    vec!["start".to_string()],
                    false,
                    cancel,
                )
                .await;
        }
        let containers = list_containers(mgr, false).await?;
        let project = id.strip_prefix("discovered:").unwrap_or(id);
        for c in containers
            .into_iter()
            .filter(|c| c.compose_project.as_deref() == Some(project))
        {
            if cancel.as_ref().is_some_and(|t| t.is_cancelled()) {
                return Err("Operation cancelled".to_string());
            }
            start_container(mgr, &c.id).await?;
        }
        Ok(())
    }

    pub async fn stop_stack(&self, mgr: &DockerClientManager, id: &str) -> Result<(), String> {
        self.stop_stack_with_cancel(mgr, id, None).await
    }

    pub async fn stop_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        if let Ok((name, cf, wd, env)) = self.resolve_target(mgr, id).await {
            return self
                .run_compose_op_with_cancel(
                    mgr,
                    id,
                    &name,
                    &cf,
                    wd.as_deref().unwrap_or("."),
                    env.as_deref(),
                    StackAction::Stop,
                    vec!["stop".to_string()],
                    false,
                    cancel,
                )
                .await;
        }
        let containers = list_containers(mgr, false).await?;
        let project = id.strip_prefix("discovered:").unwrap_or(id);
        for c in containers
            .into_iter()
            .filter(|c| c.compose_project.as_deref() == Some(project))
        {
            if cancel.as_ref().is_some_and(|t| t.is_cancelled()) {
                return Err("Operation cancelled".to_string());
            }
            stop_container(mgr, &c.id).await?;
        }
        Ok(())
    }

    pub async fn restart_stack(&self, mgr: &DockerClientManager, id: &str) -> Result<(), String> {
        self.restart_stack_with_cancel(mgr, id, None).await
    }

    pub async fn restart_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        if let Ok((name, cf, wd, env)) = self.resolve_target(mgr, id).await {
            return self
                .run_compose_op_with_cancel(
                    mgr,
                    id,
                    &name,
                    &cf,
                    wd.as_deref().unwrap_or("."),
                    env.as_deref(),
                    StackAction::Restart,
                    vec!["restart".to_string()],
                    false,
                    cancel,
                )
                .await;
        }
        let containers = list_containers(mgr, false).await?;
        let project = id.strip_prefix("discovered:").unwrap_or(id);
        for c in containers
            .into_iter()
            .filter(|c| c.compose_project.as_deref() == Some(project))
        {
            if cancel.as_ref().is_some_and(|t| t.is_cancelled()) {
                return Err("Operation cancelled".to_string());
            }
            restart_container(mgr, &c.id).await?;
        }
        Ok(())
    }

    pub async fn pull_stack(&self, mgr: &DockerClientManager, id: &str) -> Result<(), String> {
        self.pull_stack_with_cancel(mgr, id, None).await
    }

    pub async fn pull_stack_with_cancel(
        &self,
        mgr: &DockerClientManager,
        id: &str,
        cancel: Option<CancelToken>,
    ) -> Result<(), String> {
        let (name, cf, wd, env) = self.resolve_target(mgr, id).await?;
        self.run_compose_op_with_cancel(
            mgr,
            id,
            &name,
            &cf,
            wd.as_deref().unwrap_or("."),
            env.as_deref(),
            StackAction::Pull,
            vec!["pull".to_string()],
            false,
            cancel,
        )
        .await
    }

    pub async fn auto_launch_stacks(&self, mgr: &DockerClientManager) -> usize {
        let status = mgr.get_status().await;
        if !status.connected || status.resolved_target == ResolvedTarget::Ssh {
            return 0;
        }
        let endpoint_key = if status.endpoint.is_empty() {
            status.target_label.clone()
        } else {
            status.endpoint.clone()
        };
        {
            let mut guard = self.auto_launch_endpoints.lock().await;
            if !guard.insert(endpoint_key) {
                return 0;
            }
        }

        let stored: Vec<StoredStack> = Self::get_store()
            .list()
            .into_iter()
            .filter(|s| s.auto_start)
            .collect();
        let mut launched = 0usize;
        for s in stored {
            if self
                .run_compose_op(
                    mgr,
                    &s.id,
                    &s.name,
                    &s.compose_file_path,
                    &s.working_dir,
                    s.env_file_path.as_deref(),
                    StackAction::Up,
                    vec!["up".to_string(), "-d".to_string()],
                    true,
                )
                .await
                .is_ok()
            {
                launched += 1;
            }
        }
        launched
    }

    pub async fn reset_auto_launch_tracking(&self) {
        self.auto_launch_endpoints.lock().await.clear();
    }
}
