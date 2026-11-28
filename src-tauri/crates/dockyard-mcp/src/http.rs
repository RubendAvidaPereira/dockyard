use axum::{
    Json, Router,
    extract::Request,
    http::StatusCode,
    middleware::{self, Next},
    response::IntoResponse,
    routing::get,
};
use rmcp::transport::streamable_http_server::{
    StreamableHttpServerConfig, StreamableHttpService, session::local::LocalSessionManager,
};
use std::net::SocketAddr;
use std::sync::Arc;
use subtle::ConstantTimeEq;
use tokio::net::TcpListener;
use tokio::sync::Mutex;
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use dockyard_core::infrastructure::docker_client::DockerClientManager;
use dockyard_core::services::stacks::StackRuntime;
use dockyard_core::services::volume_fs::VolumeHelperPool;
use crate::server::HarborMcpServer;
use dockyard_core::config::settings::DEFAULT_MCP_PORT;
use dockyard_domain::{McpServerStatus, McpSettings};

struct RunningHttp {
    cancel: CancellationToken,
    task: JoinHandle<()>,
}

#[derive(Clone)]
pub struct HarborMcpHttpServer {
    docker: DockerClientManager,
    volume_pool: VolumeHelperPool,
    stacks: StackRuntime,
    state: Arc<Mutex<HttpState>>,
}

struct HttpState {
    settings: McpSettings,
    running: Option<RunningHttp>,
    last_error: Option<String>,
}

fn is_authorized(req: &Request, expected_token: Option<&str>) -> bool {
    let Some(token) = expected_token.filter(|t| !t.is_empty()) else {
        return true;
    };
    let Some(auth) = req
        .headers()
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    else {
        return false;
    };
    let Some(provided) = auth.strip_prefix("Bearer ") else {
        return false;
    };
    let a = provided.trim().as_bytes();
    let b = token.as_bytes();
    a.len() == b.len() && a.ct_eq(b).into()
}

impl HarborMcpHttpServer {
    pub fn new(
        docker: DockerClientManager,
        volume_pool: VolumeHelperPool,
        stacks: StackRuntime,
    ) -> Self {
        Self {
            docker,
            volume_pool,
            stacks,
            state: Arc::new(Mutex::new(HttpState {
                settings: McpSettings {
                    enabled: false,
                    port: DEFAULT_MCP_PORT,
                    auth_token: None,
                },
                running: None,
                last_error: None,
            })),
        }
    }

    pub async fn get_status(&self) -> McpServerStatus {
        let guard = self.state.lock().await;
        McpServerStatus {
            running: guard.running.is_some(),
            enabled: guard.settings.enabled,
            port: guard.settings.port,
            url: format!("http://127.0.0.1:{}/mcp", guard.settings.port),
            auth_enabled: guard
                .settings
                .auth_token
                .as_ref()
                .map(|t| !t.is_empty())
                .unwrap_or(false),
            error: guard.last_error.clone(),
        }
    }

    pub async fn apply_settings(&self, settings: McpSettings) -> McpServerStatus {
        let needs_restart = {
            let guard = self.state.lock().await;
            guard.running.is_some()
                && (guard.settings.port != settings.port
                    || guard.settings.auth_token != settings.auth_token
                    || !settings.enabled)
        };

        {
            let mut guard = self.state.lock().await;
            guard.settings = settings.clone();
        }

        if !settings.enabled {
            self.stop().await;
            self.state.lock().await.last_error = None;
            return self.get_status().await;
        }

        if needs_restart {
            self.stop().await;
        }

        let already_running = self.state.lock().await.running.is_some();
        if !already_running {
            self.start().await;
        }

        self.get_status().await
    }

    pub async fn start(&self) {
        let settings = {
            let mut guard = self.state.lock().await;
            if guard.running.is_some() {
                return;
            }
            guard.last_error = None;
            guard.settings.clone()
        };

        let addr = SocketAddr::from(([127, 0, 0, 1], settings.port));
        let listener = match TcpListener::bind(addr).await {
            Ok(l) => l,
            Err(e) => {
                self.state.lock().await.last_error = Some(e.to_string());
                return;
            }
        };

        let cancel = CancellationToken::new();
        let cancel_clone = cancel.clone();
        let docker = self.docker.clone();
        let pool = self.volume_pool.clone();
        let stacks = self.stacks.clone();

        let mut cfg = StreamableHttpServerConfig::default();
        cfg.cancellation_token = cancel_clone.clone();

        let mcp_service = StreamableHttpService::new(
            move || Ok(HarborMcpServer::new(docker.clone(), pool.clone(), stacks.clone())),
            LocalSessionManager::default().into(),
            cfg,
        );

        let expected_token = settings.auth_token.clone();
        let auth_mw = move |req: Request, next: Next| {
            let tok = expected_token.clone();
            async move {
                if !is_authorized(&req, tok.as_deref()) {
                    return (
                        StatusCode::UNAUTHORIZED,
                        Json(serde_json::json!({ "error": "Unauthorized" })),
                    )
                        .into_response();
                }
                next.run(req).await
            }
        };

        let mcp_router = Router::new()
            .nest_service("/mcp", mcp_service)
            .layer(middleware::from_fn(auth_mw));

        let app = Router::new()
            .route(
                "/health",
                get(|| async {
                    Json(serde_json::json!({ "ok": true, "service": "dockyard-mcp" }))
                }),
            )
            .merge(mcp_router);

        let task = tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    cancel_clone.cancelled().await;
                })
                .await;
        });

        self.state.lock().await.running = Some(RunningHttp { cancel, task });
    }

    pub async fn stop(&self) {
        let running = self.state.lock().await.running.take();
        if let Some(r) = running {
            r.cancel.cancel();
            let _ = r.task.await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;

    #[test]
    fn validates_bearer_token_constant_time() {
        let mut req = Request::new(axum::body::Body::empty());
        assert!(!is_authorized(&req, Some("secret123")));
        assert!(is_authorized(&req, None));

        req.headers_mut().insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Bearer wrong"),
        );
        assert!(!is_authorized(&req, Some("secret123")));

        req.headers_mut().insert(
            axum::http::header::AUTHORIZATION,
            HeaderValue::from_static("Bearer secret123"),
        );
        assert!(is_authorized(&req, Some("secret123")));
    }
}
