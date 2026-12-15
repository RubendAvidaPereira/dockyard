use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use tokio::sync::broadcast;

use dockyard_core::infrastructure::docker_client::DockerClientManager;
use dockyard_core::services::engine_updater::EngineUpdateRuntime;
use dockyard_core::services::host_terminal::HostTerminalRegistry;
use dockyard_core::services::logs::MultiLogRegistry;
use dockyard_core::services::stacks::StackRuntime;
use dockyard_core::services::streams::StreamRegistry;
use dockyard_core::services::tasks::TaskRegistry;
use dockyard_core::services::volume_fs::VolumeHelperPool;
use dockyard_domain::{StackOpStatusEvent, StackOutputChunk};
use dockyard_mcp::http::HarborMcpHttpServer;

#[derive(Clone)]
pub struct AppState {
    pub docker: DockerClientManager,
    pub volume_pool: VolumeHelperPool,
    pub stacks: StackRuntime,
    pub engine_updater: EngineUpdateRuntime,
    pub streams: StreamRegistry,
    pub host_terminals: HostTerminalRegistry,
    pub multi_logs: MultiLogRegistry,
    pub tasks: TaskRegistry,
    pub mcp: HarborMcpHttpServer,
    pub is_quitting: Arc<AtomicBool>,
}

impl AppState {
    pub fn new() -> (
        Self,
        broadcast::Receiver<StackOutputChunk>,
        broadcast::Receiver<StackOpStatusEvent>,
    ) {
        let docker = DockerClientManager::new();
        let volume_pool = VolumeHelperPool::new();
        let (stacks, stack_out_rx, stack_status_rx) = StackRuntime::new();
        let (engine_updater, _, _) = EngineUpdateRuntime::new();
        let streams = StreamRegistry::new();
        let host_terminals = HostTerminalRegistry::new();
        let multi_logs = MultiLogRegistry::new();
        let tasks = TaskRegistry::new();
        let mcp = HarborMcpHttpServer::new(
            docker.clone(),
            volume_pool.clone(),
            stacks.clone(),
            engine_updater.clone(),
        );

        let state = Self {
            docker,
            volume_pool,
            stacks,
            engine_updater,
            streams,
            host_terminals,
            multi_logs,
            tasks,
            mcp,
            is_quitting: Arc::new(AtomicBool::new(false)),
        };

        (state, stack_out_rx, stack_status_rx)
    }

    pub async fn cleanup_active_sessions(&self) {
        self.streams
            .cleanup_all(&self.docker, &self.volume_pool)
            .await;
        self.multi_logs.stop_all().await;
        self.volume_pool.cleanup_all(&self.docker).await;
    }

    pub async fn shutdown(&self) {
        self.cleanup_active_sessions().await;
        self.host_terminals.cleanup_all();
        self.mcp.stop().await;
        self.docker.teardown().await;
    }
}
