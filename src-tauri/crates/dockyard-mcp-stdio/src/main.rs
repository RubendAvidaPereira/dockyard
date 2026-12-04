use dockyard_core::config::settings::load_settings;
use dockyard_core::infrastructure::docker_client::DockerClientManager;
use dockyard_core::services::engine_updater::EngineUpdateRuntime;
use dockyard_core::services::stacks::StackRuntime;
use dockyard_core::services::volume_fs::VolumeHelperPool;
use dockyard_mcp::approval::McpSafetyContext;
use dockyard_mcp::server::HarborMcpServer;
use rmcp::ServiceExt;
use rmcp::transport::io::stdio;

fn main() {
    if std::env::var_os("DOCKYARD_SSH_ASKPASS").is_some() {
        dockyard_core::infrastructure::ssh::run_askpass_helper();
    }
    dockyard_core::infrastructure::ssh::enable_self_askpass();

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to initialize tokio runtime");

    runtime.block_on(async {
        let settings = load_settings();
        let docker = DockerClientManager::new();
        let _ = docker.connect(settings.connection).await;
        let pool = VolumeHelperPool::new();
        let (stacks, _, _) = StackRuntime::new();
        let (engine_updater, _, _) = EngineUpdateRuntime::new();
        let safety = McpSafetyContext::for_stdio(&settings.mcp);

        let server = HarborMcpServer::new(docker.clone(), pool.clone(), stacks, engine_updater, safety);
        let service = match server.serve(stdio()).await {
            Ok(s) => s,
            Err(e) => {
                eprintln!("[dockyard-mcp] Failed to start stdio server: {e}");
                std::process::exit(1);
            }
        };

        tokio::select! {
            _ = service.waiting() => {}
            _ = tokio::signal::ctrl_c() => {}
        }

        pool.cleanup_all(&docker).await;
        docker.teardown().await;
    });
}
