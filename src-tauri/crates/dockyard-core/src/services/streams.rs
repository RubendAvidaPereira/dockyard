use bollard::container::LogOutput;
use bollard::exec::{CreateExecOptions, ResizeExecOptions, StartExecResults};
use bollard::query_parameters::{LogsOptions, StatsOptions};
use futures_util::StreamExt;
use std::collections::HashMap;
use std::sync::Arc;
use tokio::io::AsyncWriteExt;
use tokio::sync::{Mutex, mpsc};
use tokio::task::JoinHandle;
use uuid::Uuid;

use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::stream_demux::calculate_container_stats;
use crate::services::exec_user::resolve_non_root_exec_user;
use crate::services::volume_fs::VolumeHelperPool;
use dockyard_domain::{ContainerStatsPoint, ExecStartOptions, LogChunk, VolumeExecStartOptions};

struct ExecSession {
    exec_id: String,
    stdin_tx: mpsc::UnboundedSender<Vec<u8>>,
    task: JoinHandle<()>,
    volume_name: Option<String>,
}

#[derive(Clone, Default)]
pub struct StreamRegistry {
    log_streams: Arc<Mutex<HashMap<String, JoinHandle<()>>>>,
    stats_streams: Arc<Mutex<HashMap<String, JoinHandle<()>>>>,
    exec_sessions: Arc<Mutex<HashMap<String, ExecSession>>>,
}

impl StreamRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn cleanup_all(&self, mgr: &DockerClientManager, pool: &VolumeHelperPool) {
        {
            let mut logs = self.log_streams.lock().await;
            for (_, h) in logs.drain() {
                h.abort();
            }
        }
        {
            let mut stats = self.stats_streams.lock().await;
            for (_, h) in stats.drain() {
                h.abort();
            }
        }
        let vols: Vec<String> = {
            let mut execs = self.exec_sessions.lock().await;
            let mut out = Vec::new();
            for (_, s) in execs.drain() {
                s.task.abort();
                if let Some(v) = s.volume_name {
                    out.push(v);
                }
            }
            out
        };
        for v in vols {
            pool.release_for_pty(mgr, &v).await;
        }
    }

    pub async fn start_logs<FData, FEnd>(
        &self,
        mgr: &DockerClientManager,
        container_id: &str,
        tail: Option<i64>,
        timestamps: Option<bool>,
        mut on_data: FData,
        mut on_end: FEnd,
    ) -> Result<String, String>
    where
        FData: FnMut(LogChunk) + Send + 'static,
        FEnd: FnMut(String, Option<String>) + Send + 'static,
    {
        let docker = mgr.get_client().await?;

        let stream_id = Uuid::new_v4().to_string();
        let sid = stream_id.clone();
        let cid = container_id.to_string();
        let registry = self.log_streams.clone();
        let tail_str = tail.unwrap_or(500).to_string();
        let ts = timestamps.unwrap_or(true);

        let handle = tokio::spawn(async move {
            let mut stream = docker.logs(
                &cid,
                Some(LogsOptions {
                    follow: true,
                    stdout: true,
                    stderr: true,
                    tail: tail_str,
                    timestamps: ts,
                    ..Default::default()
                }),
            );

            let mut end_err: Option<String> = None;
            let mut pending: Vec<LogChunk> = Vec::new();
            let mut pending_bytes = 0usize;
            let mut ticker = tokio::time::interval(tokio::time::Duration::from_millis(25));
            ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Delay);

            loop {
                tokio::select! {
                    biased;
                    item_opt = stream.next() => {
                        match item_opt {
                            Some(Ok(output)) => {
                                let (kind, bytes) = match output {
                                    LogOutput::StdOut { message } => ("stdout", message),
                                    LogOutput::StdErr { message } => ("stderr", message),
                                    LogOutput::Console { message } => ("tty", message),
                                    LogOutput::StdIn { message } => ("stdout", message),
                                };
                                if !bytes.is_empty() {
                                    let text = String::from_utf8_lossy(&bytes);
                                    pending_bytes += text.len();
                                    if let Some(last) = pending.last_mut().filter(|c| c.stream == kind) {
                                        last.text.push_str(&text);
                                    } else {
                                        pending.push(LogChunk {
                                            stream_id: sid.clone(),
                                            stream: kind.to_string(),
                                            text: text.into_owned(),
                                        });
                                    }
                                    if pending_bytes >= 64 * 1024 || pending.len() >= 128 {
                                        for chunk in pending.drain(..) {
                                            on_data(chunk);
                                        }
                                        pending_bytes = 0;
                                    }
                                }
                            }
                            Some(Err(e)) => {
                                end_err = Some(e.to_string());
                                break;
                            }
                            None => break,
                        }
                    }
                    _ = ticker.tick(), if !pending.is_empty() => {
                        for chunk in pending.drain(..) {
                            on_data(chunk);
                        }
                        pending_bytes = 0;
                    }
                }
            }
            for chunk in pending.drain(..) {
                on_data(chunk);
            }
            registry.lock().await.remove(&sid);
            on_end(sid, end_err);
        });

        self.log_streams
            .lock()
            .await
            .insert(stream_id.clone(), handle);
        Ok(stream_id)
    }

    pub async fn stop_logs(&self, stream_id: &str) {
        if let Some(h) = self.log_streams.lock().await.remove(stream_id) {
            h.abort();
        }
    }

    pub async fn start_stats<FData>(
        &self,
        mgr: &DockerClientManager,
        container_id: &str,
        mut on_data: FData,
    ) -> Result<String, String>
    where
        FData: FnMut(String, ContainerStatsPoint) + Send + 'static,
    {
        let docker = mgr.get_client().await?;
        let stream_id = Uuid::new_v4().to_string();
        let sid = stream_id.clone();
        let cid = container_id.to_string();
        let registry = self.stats_streams.clone();

        let handle = tokio::spawn(async move {
            let mut stream = docker.stats(
                &cid,
                Some(StatsOptions {
                    stream: true,
                    one_shot: false,
                }),
            );
            while let Some(item) = stream.next().await {
                if let Ok(raw_stats) = item {
                    if let Ok(val) = serde_json::to_value(&raw_stats) {
                        let pt = calculate_container_stats(&val);
                        on_data(sid.clone(), pt);
                    }
                }
            }
            registry.lock().await.remove(&sid);
        });

        self.stats_streams
            .lock()
            .await
            .insert(stream_id.clone(), handle);
        Ok(stream_id)
    }

    pub async fn stop_stats(&self, stream_id: &str) {
        if let Some(h) = self.stats_streams.lock().await.remove(stream_id) {
            h.abort();
        }
    }

    pub async fn start_exec<FData, FExit>(
        &self,
        mgr: &DockerClientManager,
        pool: &VolumeHelperPool,
        opts: ExecStartOptions,
        volume_name: Option<String>,
        on_data: FData,
        on_exit: FExit,
    ) -> Result<String, String>
    where
        FData: FnMut(String, String) + Send + 'static,
        FExit: FnMut(String, Option<String>) + Send + 'static,
    {
        let exec_user = if volume_name.is_none() {
            Some(
                resolve_non_root_exec_user(mgr, &opts.container_id, opts.user.as_deref()).await?,
            )
        } else {
            opts.user
        };

        let docker = mgr.get_client().await?;
        let cmd = match opts.shell.as_deref().map(str::trim) {
            Some(sh) if !sh.is_empty() && sh != "auto" => vec![sh.to_string()],
            _ => vec![
                "/bin/sh".to_string(),
                "-c".to_string(),
                "if command -v bash >/dev/null 2>&1; then exec bash; elif command -v ash >/dev/null 2>&1; then exec ash; else exec sh; fi".to_string(),
            ],
        };

        let exec = docker
            .create_exec(
                &opts.container_id,
                CreateExecOptions {
                    attach_stdin: Some(true),
                    attach_stdout: Some(true),
                    attach_stderr: Some(true),
                    tty: Some(true),
                    cmd: Some(cmd),
                    working_dir: opts.workdir,
                    user: exec_user,
                    ..Default::default()
                },
            )
            .await
            .map_err(|e| e.to_string())?;

        let StartExecResults::Attached {
            mut output,
            mut input,
        } = docker
            .start_exec(&exec.id, None)
            .await
            .map_err(|e| e.to_string())?
        else {
            return Err("Failed to attach to exec session".to_string());
        };

        let cols = opts.cols.unwrap_or(80);
        let rows = opts.rows.unwrap_or(24);
        let _ = docker
            .resize_exec(
                &exec.id,
                ResizeExecOptions {
                    height: rows,
                    width: cols,
                },
            )
            .await;

        let session_id = Uuid::new_v4().to_string();
        let (stdin_tx, mut stdin_rx) = mpsc::unbounded_channel::<Vec<u8>>();

        let sid = session_id.clone();
        let exec_id_clone = exec.id.clone();
        let registry = self.exec_sessions.clone();
        let mgr_clone = mgr.clone();
        let pool_clone = pool.clone();
        let vol_clone = volume_name.clone();
        let mut on_data_cb = on_data;
        let mut on_exit_cb = on_exit;

        let task = tokio::spawn(async move {
            let write_task = tokio::spawn(async move {
                while let Some(bytes) = stdin_rx.recv().await {
                    if input.write_all(&bytes).await.is_err() {
                        break;
                    }
                    let _ = input.flush().await;
                }
            });

            let mut exit_err: Option<String> = None;
            while let Some(item) = output.next().await {
                match item {
                    Ok(out) => {
                        let bytes = match out {
                            LogOutput::StdOut { message }
                            | LogOutput::StdErr { message }
                            | LogOutput::Console { message }
                            | LogOutput::StdIn { message } => message,
                        };
                        if !bytes.is_empty() {
                            on_data_cb(sid.clone(), String::from_utf8_lossy(&bytes).into_owned());
                        }
                    }
                    Err(e) => {
                        exit_err = Some(e.to_string());
                        break;
                    }
                }
            }

            write_task.abort();
            registry.lock().await.remove(&sid);
            if let Some(v) = vol_clone {
                pool_clone.release_for_pty(&mgr_clone, &v).await;
            }
            on_exit_cb(sid, exit_err);
        });

        self.exec_sessions.lock().await.insert(
            session_id.clone(),
            ExecSession {
                exec_id: exec_id_clone,
                stdin_tx,
                task,
                volume_name,
            },
        );
        Ok(session_id)
    }

    pub async fn start_volume_exec<FData, FExit>(
        &self,
        mgr: &DockerClientManager,
        pool: &VolumeHelperPool,
        opts: VolumeExecStartOptions,
        on_data: FData,
        on_exit: FExit,
    ) -> Result<String, String>
    where
        FData: FnMut(String, String) + Send + 'static,
        FExit: FnMut(String, Option<String>) + Send + 'static,
    {
        let helper_id = pool.acquire_for_pty(mgr, &opts.volume_name).await?;
        let workdir = crate::services::volume_fs::resolve_volume_path(opts.subpath.as_deref())?;
        self.start_exec(
            mgr,
            pool,
            ExecStartOptions {
                container_id: helper_id,
                cols: opts.cols,
                rows: opts.rows,
                shell: Some("sh".to_string()),
                workdir: Some(workdir),
                user: None,
            },
            Some(opts.volume_name),
            on_data,
            on_exit,
        )
        .await
    }

    pub async fn send_exec_input(&self, session_id: &str, data: &str) {
        if let Some(s) = self.exec_sessions.lock().await.get(session_id) {
            let _ = s.stdin_tx.send(data.as_bytes().to_vec());
        }
    }

    pub async fn resize_exec(&self, mgr: &DockerClientManager, session_id: &str, cols: u16, rows: u16) {
        let exec_id = self
            .exec_sessions
            .lock()
            .await
            .get(session_id)
            .map(|s| s.exec_id.clone());
        if let Some(eid) = exec_id {
            if let Ok(docker) = mgr.get_client().await {
                let _ = docker
                    .resize_exec(
                        &eid,
                        ResizeExecOptions {
                            height: rows,
                            width: cols,
                        },
                    )
                    .await;
            }
        }
    }

    pub async fn stop_exec(&self, mgr: &DockerClientManager, pool: &VolumeHelperPool, session_id: &str) {
        let removed = self.exec_sessions.lock().await.remove(session_id);
        if let Some(s) = removed {
            s.task.abort();
            if let Some(v) = s.volume_name {
                pool.release_for_pty(mgr, &v).await;
            }
        }
    }
}
