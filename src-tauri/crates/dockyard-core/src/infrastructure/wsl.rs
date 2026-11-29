use std::collections::HashSet;
use std::net::SocketAddr;
use std::process::Stdio;
use std::sync::Arc;
use tokio::io::{self, AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::{Child, Command};
use tokio::sync::{Mutex, Semaphore, watch};
use tokio::time::{Duration, timeout};

use dockyard_domain::WslDistroInfo;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

fn is_ignored_distro(name: &str) -> bool {
    matches!(
        name.to_lowercase().as_str(),
        "docker-desktop" | "docker-desktop-data"
    )
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WslVerboseDistro {
    pub name: String,
    pub state: String,
    pub version: u32,
    pub is_default: bool,
}

pub fn decode_wsl_output(raw: &[u8]) -> String {
    let has_bom = raw.len() >= 2 && raw[0] == 0xff && raw[1] == 0xfe;
    let looks_utf16 = has_bom || raw.contains(&0x00);
    let text = if looks_utf16 {
        let u16s: Vec<u16> = raw
            .chunks_exact(2)
            .map(|c| u16::from_le_bytes([c[0], c[1]]))
            .collect();
        String::from_utf16_lossy(&u16s)
    } else {
        String::from_utf8_lossy(raw).into_owned()
    };
    text.trim_start_matches('\u{feff}').replace('\0', "")
}

pub fn parse_wsl_list_output(raw: &[u8]) -> Vec<String> {
    decode_wsl_output(raw)
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty() && !is_ignored_distro(l))
        .collect()
}

pub fn parse_wsl_verbose_list_output(raw: &[u8]) -> Vec<WslVerboseDistro> {
    let decoded = decode_wsl_output(raw);
    let mut results = Vec::new();
    for line in decoded.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let lower = trimmed.to_lowercase();
        let header_check = lower.trim_start_matches('*').trim();
        if header_check.starts_with("name")
            && header_check.contains("state")
            && header_check.contains("version")
        {
            continue;
        }

        let is_default = trimmed.starts_with('*');
        let without_star = if is_default {
            trimmed[1..].trim()
        } else {
            trimmed
        };

        // Split on 2+ spaces
        let mut parts: Vec<&str> = Vec::new();
        let mut start = 0usize;
        let bytes = without_star.as_bytes();
        let mut i = 0usize;
        while i < bytes.len() {
            if bytes[i] == b' ' {
                let space_start = i;
                while i < bytes.len() && bytes[i] == b' ' {
                    i += 1;
                }
                if i - space_start >= 2 {
                    let seg = without_star[start..space_start].trim();
                    if !seg.is_empty() {
                        parts.push(seg);
                    }
                    start = i;
                }
            } else {
                i += 1;
            }
        }
        let tail = without_star[start..].trim();
        if !tail.is_empty() {
            parts.push(tail);
        }

        if parts.len() < 2 {
            continue;
        }
        let name = parts[0].trim().to_string();
        let state = parts[1].trim().to_string();
        let version = parts
            .get(2)
            .and_then(|v| v.trim().parse::<u32>().ok())
            .unwrap_or(2);
        if name.is_empty() || is_ignored_distro(&name) {
            continue;
        }
        results.push(WslVerboseDistro {
            name,
            state,
            version,
            is_default,
        });
    }
    results
}

pub fn rank_wsl_candidates(distros: &[WslDistroInfo], preferred_distro: Option<&str>) -> Vec<String> {
    let mut ordered: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut push_unique = |name: &str| {
        if !name.is_empty() && seen.insert(name.to_string()) {
            ordered.push(name.to_string());
        }
    };

    if let Some(pref) = preferred_distro {
        if distros.iter().any(|d| d.name == pref) {
            push_unique(pref);
        }
    }

    let mut running_with_sock: Vec<&WslDistroInfo> = distros
        .iter()
        .filter(|d| d.has_docker_socket && d.state.as_deref() != Some("Stopped"))
        .collect();
    running_with_sock.sort_by_key(|d| !d.is_default.unwrap_or(false));
    for d in running_with_sock {
        push_unique(&d.name);
    }

    let mut any_with_sock: Vec<&WslDistroInfo> =
        distros.iter().filter(|d| d.has_docker_socket).collect();
    any_with_sock.sort_by_key(|d| !d.is_default.unwrap_or(false));
    for d in any_with_sock {
        push_unique(&d.name);
    }

    for d in distros.iter().filter(|d| d.is_default.unwrap_or(false)) {
        push_unique(&d.name);
    }

    for d in distros {
        push_unique(&d.name);
    }

    ordered
}

pub fn hidden_command(program: &str) -> Command {
    #[cfg_attr(not(target_os = "windows"), allow(unused_mut))]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

async fn run_wsl_capture(args: &[&str], timeout_ms: u64) -> Result<Vec<u8>, String> {
    let mut cmd = hidden_command("wsl.exe");
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let output = timeout(Duration::from_millis(timeout_ms), cmd.output())
        .await
        .map_err(|_| "wsl.exe timed out".to_string())?
        .map_err(|e| format!("Failed to spawn wsl.exe: {e}"))?;

    if !output.status.success() {
        return Err(decode_wsl_output(&output.stderr));
    }
    Ok(output.stdout)
}

async fn probe_wsl_docker_socket(name: &str) -> bool {
    run_wsl_capture(
        &["-d", name, "--exec", "test", "-S", "/var/run/docker.sock"],
        4000,
    )
    .await
    .is_ok()
}

pub async fn list_wsl_distros() -> Vec<WslDistroInfo> {
    #[cfg(not(target_os = "windows"))]
    {
        return Vec::new();
    }

    #[cfg(target_os = "windows")]
    {
        let mut entries: Vec<(String, Option<bool>, Option<String>)> =
            if let Ok(stdout) = run_wsl_capture(&["-l", "-v"], 5000).await {
                parse_wsl_verbose_list_output(&stdout)
                    .into_iter()
                    .map(|d| (d.name, Some(d.is_default), Some(d.state)))
                    .collect()
            } else {
                Vec::new()
            };

        if entries.is_empty() {
            if let Ok(stdout) = run_wsl_capture(&["-l", "-q"], 4000).await {
                entries = parse_wsl_list_output(&stdout)
                    .into_iter()
                    .map(|name| (name, None, None))
                    .collect();
            }
        }

        let mut handles = Vec::with_capacity(entries.len());
        for (name, is_default, state) in entries {
            handles.push(tokio::spawn(async move {
                if state
                    .as_deref()
                    .map(|s| s.eq_ignore_ascii_case("stopped"))
                    .unwrap_or(false)
                {
                    return WslDistroInfo {
                        name,
                        has_docker_socket: false,
                        is_default,
                        state,
                        error: None,
                    };
                }
                let has_docker_socket = probe_wsl_docker_socket(&name).await;
                WslDistroInfo {
                    name,
                    has_docker_socket,
                    is_default,
                    state: Some(state.unwrap_or_else(|| "Running".to_string())),
                    error: None,
                }
            }));
        }

        let mut results = Vec::new();
        for handle in handles {
            if let Ok(info) = handle.await {
                results.push(info);
            }
        }

        results.sort_by(|a, b| {
            let def_cmp = b.is_default.unwrap_or(false).cmp(&a.is_default.unwrap_or(false));
            if def_cmp != std::cmp::Ordering::Equal {
                return def_cmp;
            }
            let a_run = !a
                .state
                .as_deref()
                .map(|s| s.eq_ignore_ascii_case("stopped"))
                .unwrap_or(false);
            let b_run = !b
                .state
                .as_deref()
                .map(|s| s.eq_ignore_ascii_case("stopped"))
                .unwrap_or(false);
            let run_cmp = b_run.cmp(&a_run);
            if run_cmp != std::cmp::Ordering::Equal {
                return run_cmp;
            }
            a.name.cmp(&b.name)
        });

        results
    }
}

pub async fn wait_for_wsl_docker_ready(distro: &str, timeout_ms: u64) -> bool {
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (distro, timeout_ms);
        return false;
    }

    #[cfg(target_os = "windows")]
    {
        let max_attempts = (timeout_ms.div_ceil(500)).max(1);
        let script = format!(
            "i=0; while [ $i -lt {max_attempts} ]; do if [ -S /var/run/docker.sock ]; then exit 0; fi; i=$((i+1)); sleep 0.5; done; exit 1"
        );
        run_wsl_capture(&["-d", distro, "--exec", "sh", "-c", &script], timeout_ms + 3000)
            .await
            .is_ok()
    }
}

const WSL_TCP_PROXY_PY: &str = r#"import asyncio, signal, sys

async def pipe(reader, writer):
    try:
        while True:
            data = await reader.read(65536)
            if not data:
                break
            writer.write(data)
            await writer.drain()
    except Exception:
        pass

async def handle_client(tcp_reader, tcp_writer):
    unix_writer = None
    try:
        unix_reader, unix_writer = await asyncio.open_unix_connection("/var/run/docker.sock")
    except Exception:
        tcp_writer.close()
        return

    t1 = asyncio.create_task(pipe(tcp_reader, unix_writer))
    t2 = asyncio.create_task(pipe(unix_reader, tcp_writer))
    done, pending = await asyncio.wait({t1, t2}, return_when=asyncio.FIRST_COMPLETED)

    if t1 in done:
        t2.cancel()
        try:
            await t2
        except BaseException:
            pass
    else:
        try:
            if tcp_writer.can_write_eof():
                tcp_writer.write_eof()
            await tcp_writer.drain()
        except Exception:
            pass
        try:
            await asyncio.wait_for(t1, timeout=0.5)
        except BaseException:
            t1.cancel()

    for w in (unix_writer, tcp_writer):
        try:
            w.close()
        except Exception:
            pass

async def main():
    server = await asyncio.start_server(handle_client, "127.0.0.1", 0, backlog=256)
    port = server.sockets[0].getsockname()[1]
    sys.stdout.write(f"PORT:{port}\n")
    sys.stdout.flush()
    async with server:
        await server.serve_forever()

signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
asyncio.run(main())
"#;

const WSL_SOCKET_RELAY_SH: &str = r#"if command -v socat >/dev/null 2>&1; then
  exec socat STDIO UNIX-CONNECT:/var/run/docker.sock
elif command -v python3 >/dev/null 2>&1; then
  exec python3 -u -c '
import os, select, socket, sys
s = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
s.connect("/var/run/docker.sock")
s.setblocking(False)
stdin_fd = sys.stdin.fileno()
stdout_fd = sys.stdout.fileno()
sock_fd = s.fileno()
while True:
  fds = [fd for fd in (stdin_fd, sock_fd) if fd >= 0]
  r, _, _ = select.select(fds, [], [])
  if stdin_fd >= 0 and stdin_fd in r:
    data = os.read(stdin_fd, 65536)
    if not data:
      try:
        s.shutdown(socket.SHUT_WR)
      except Exception:
        pass
      stdin_fd = -1
    else:
      s.sendall(data)
  if sock_fd in r:
    data = s.recv(65536)
    if not data:
      break
    os.write(stdout_fd, data)
  if stdin_fd == -1:
    r2, _, _ = select.select([sock_fd], [], [], 0.2)
    if not r2:
      break
'
elif command -v nc >/dev/null 2>&1; then
  exec nc -U /var/run/docker.sock
else
  echo "Dockyard: install socat or python3 inside WSL to relay /var/run/docker.sock" >&2
  exit 1
fi"#;

pub struct WslDockerBridge {
    pub distro: String,
    port: u16,
    shutdown_tx: watch::Sender<bool>,
    proxy_child: Arc<Mutex<Option<Child>>>,
}

impl WslDockerBridge {
    async fn try_start_tcp_proxy(distro: &str) -> Option<(u16, Child)> {
        let mut cmd = hidden_command("wsl.exe");
        cmd.args(["-d", distro, "--exec", "python3", "-u", "-c", WSL_TCP_PROXY_PY])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        let mut child = cmd.spawn().ok()?;
        let stdout = child.stdout.take()?;
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();

        let port = match timeout(Duration::from_secs(5), async {
            loop {
                line.clear();
                let n = reader.read_line(&mut line).await.ok()?;
                if n == 0 {
                    return None;
                }
                if let Some(rest) = line.trim().strip_prefix("PORT:") {
                    if let Ok(p) = rest.parse::<u16>() {
                        return Some(p);
                    }
                }
            }
        })
        .await
        {
            Ok(Some(p)) => p,
            _ => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                return None;
            }
        };

        // Verify Windows localhost forwarding can reach the WSL2 loopback port
        match timeout(
            Duration::from_millis(1500),
            TcpStream::connect(("127.0.0.1", port)),
        )
        .await
        {
            Ok(Ok(stream)) => {
                drop(stream);
                Some((port, child))
            }
            _ => {
                let _ = child.kill().await;
                let _ = child.wait().await;
                None
            }
        }
    }

    pub async fn start(distro: String) -> Result<Self, String> {
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

        if let Some((port, child)) = Self::try_start_tcp_proxy(&distro).await {
            return Ok(Self {
                distro,
                port,
                shutdown_tx,
                proxy_child: Arc::new(Mutex::new(Some(child))),
            });
        }

        let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
            .await
            .map_err(|e| format!("Failed to bind WSL bridge listener: {e}"))?;
        let port = listener
            .local_addr()
            .map_err(|e| format!("Failed to read bridge local addr: {e}"))?
            .port();

        let sem = Arc::new(Semaphore::new(24));
        let distro_clone = distro.clone();

        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = shutdown_rx.changed() => {
                        if *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accepted = listener.accept() => {
                        let Ok((mut socket, _)) = accepted else {
                            break;
                        };
                        let Ok(permit) = sem.clone().acquire_owned().await else {
                            break;
                        };
                        let distro_inner = distro_clone.clone();
                        let mut rx = shutdown_rx.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            let mut cmd = hidden_command("wsl.exe");
                            cmd.args(["-d", &distro_inner, "--exec", "sh", "-c", WSL_SOCKET_RELAY_SH])
                                .stdin(Stdio::piped())
                                .stdout(Stdio::piped())
                                .stderr(Stdio::null())
                                .kill_on_drop(true);

                            let Ok(mut child) = cmd.spawn() else {
                                let _ = socket.shutdown().await;
                                return;
                            };

                            let Some(mut child_stdin) = child.stdin.take() else {
                                let _ = child.kill().await;
                                let _ = child.wait().await;
                                return;
                            };
                            let Some(mut child_stdout) = child.stdout.take() else {
                                let _ = child.kill().await;
                                let _ = child.wait().await;
                                return;
                            };

                            let (mut sock_read, mut sock_write) = socket.split();
                            let to_child = async {
                                let _ = io::copy(&mut sock_read, &mut child_stdin).await;
                                let _ = child_stdin.shutdown().await;
                                drop(child_stdin);
                            };
                            let from_child = async {
                                let _ = io::copy(&mut child_stdout, &mut sock_write).await;
                                let _ = sock_write.shutdown().await;
                            };

                            tokio::pin!(to_child);
                            tokio::pin!(from_child);

                            tokio::select! {
                                _ = rx.changed() => {}
                                _ = async {
                                    tokio::select! {
                                        _ = &mut to_child => {
                                            let _ = timeout(Duration::from_secs(1), &mut from_child).await;
                                        }
                                        _ = &mut from_child => {}
                                    }
                                } => {}
                            }

                            let _ = child.kill().await;
                            let _ = child.wait().await;
                        });
                    }
                }
            }
        });

        Ok(Self {
            distro,
            port,
            shutdown_tx,
            proxy_child: Arc::new(Mutex::new(None)),
        })
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub async fn close(&self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(mut child) = self.proxy_child.lock().await.take() {
            let _ = child.kill().await;
            let _ = child.wait().await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_utf16le_wsl_list_and_filters_docker_desktop() {
        let text = "\u{feff}Ubuntu-22.04\r\ndocker-desktop\r\ndocker-desktop-data\r\nDebian\r\n";
        let utf16: Vec<u8> = text.encode_utf16().flat_map(|u| u.to_le_bytes()).collect();
        let parsed = parse_wsl_list_output(&utf16);
        assert_eq!(parsed, vec!["Ubuntu-22.04", "Debian"]);
    }

    #[test]
    fn parses_wsl_verbose_output() {
        let raw = b"  NAME                   STATE           VERSION\r\n* Ubuntu                 Running         2\r\n  docker-desktop-data    Stopped         2\r\n  Debian                 Stopped         2\r\n";
        let parsed = parse_wsl_verbose_list_output(raw);
        assert_eq!(
            parsed,
            vec![
                WslVerboseDistro {
                    name: "Ubuntu".into(),
                    state: "Running".into(),
                    version: 2,
                    is_default: true
                },
                WslVerboseDistro {
                    name: "Debian".into(),
                    state: "Stopped".into(),
                    version: 2,
                    is_default: false
                }
            ]
        );
    }

    #[test]
    fn ranks_candidates_with_preference_and_socket() {
        let distros = vec![
            WslDistroInfo {
                name: "Debian".into(),
                has_docker_socket: false,
                is_default: Some(true),
                state: Some("Stopped".into()),
                error: None,
            },
            WslDistroInfo {
                name: "Ubuntu".into(),
                has_docker_socket: true,
                is_default: Some(false),
                state: Some("Running".into()),
                error: None,
            },
        ];
        assert_eq!(
            rank_wsl_candidates(&distros, None),
            vec!["Ubuntu", "Debian"]
        );
        assert_eq!(
            rank_wsl_candidates(&distros, Some("Debian")),
            vec!["Debian", "Ubuntu"]
        );
    }
}
