use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::UpdaterExt;

use dockyard_core::config::settings::load_settings;

use crate::events;
use crate::platform::window::notify_tray;
use crate::state::AppState;

const GITHUB_REPO: &str = "RubendAvidaPereira/dockyard";
pub const AUTO_UPDATE_CHECK_INTERVAL_SECS: u64 = 30 * 60;
const AUTO_UPDATE_POLL_TICK_SECS: u64 = 60;
const AUTO_UPDATE_INITIAL_GRACE_SECS: u64 = 15;
const UPDATER_CHECK_TIMEOUT_SECS: u64 = 20;

static LAST_UPDATE_CHECK_MS: AtomicU64 = AtomicU64::new(0);
static UPDATE_CHECK_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn now_unix_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn should_run_periodic_check(now_ms: u64, last_checked_ms: u64, interval_ms: u64) -> bool {
    if last_checked_ms == 0 {
        return true;
    }
    now_ms.saturating_sub(last_checked_ms) >= interval_ms
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub current_version: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pub_date: Option<String>,
    pub install_mode: String,
    pub release_url: String,
    pub configured: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub percent: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GitHubReleaseResponse {
    tag_name: String,
    body: Option<String>,
    published_at: Option<String>,
    html_url: Option<String>,
}

pub fn has_updater_pubkey(config: &tauri::Config) -> bool {
    config
        .plugins
        .0
        .get("updater")
        .and_then(|v| v.get("pubkey"))
        .and_then(|v| v.as_str())
        .is_some_and(|s| !s.trim().is_empty())
}

pub fn detect_install_mode() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                if exe_dir.join("portable.flag").exists()
                    || exe_dir.join("README-PORTABLE.txt").exists()
                {
                    return "portable";
                }
            }
        }
        return "in-app";
    }

    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("APPIMAGE").is_some() {
            return "in-app";
        }
        return "manual";
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        "manual"
    }
}

fn parse_semver_tuple(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim().strip_prefix('v').unwrap_or(raw.trim());
    let core = trimmed.split(['-', '+']).next()?.trim();
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = parts.next()?.parse::<u64>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    Some((major, minor, patch))
}

pub fn is_newer_version(current: &str, candidate: &str) -> bool {
    match (parse_semver_tuple(current), parse_semver_tuple(candidate)) {
        (Some(cur), Some(cand)) => cand > cur,
        _ => false,
    }
}

async fn check_github_latest_release(
    current_version: &str,
    install_mode: &str,
    configured: bool,
) -> Result<UpdateCheckResult, String> {
    let url = format!("https://api.github.com/repos/{GITHUB_REPO}/releases/latest");
    let latest_page = format!("https://github.com/{GITHUB_REPO}/releases/latest");

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

    let resp = client
        .get(&url)
        .header("User-Agent", format!("Dockyard/{current_version}"))
        .header("Accept", "application/vnd.github+json")
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("Failed to reach GitHub Releases: {e}"))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(UpdateCheckResult {
            available: false,
            current_version: current_version.to_string(),
            version: None,
            notes: None,
            pub_date: None,
            install_mode: install_mode.to_string(),
            release_url: latest_page,
            configured,
            error: None,
        });
    }

    if !resp.status().is_success() {
        return Err(format!(
            "GitHub Releases check failed with HTTP {}",
            resp.status()
        ));
    }

    let release: GitHubReleaseResponse = resp
        .json()
        .await
        .map_err(|e| format!("Failed to parse GitHub release metadata: {e}"))?;

    let latest_version = release
        .tag_name
        .trim()
        .strip_prefix('v')
        .unwrap_or(release.tag_name.trim())
        .to_string();

    let available = is_newer_version(current_version, &latest_version);

    Ok(UpdateCheckResult {
        available,
        current_version: current_version.to_string(),
        version: if available {
            Some(latest_version)
        } else {
            None
        },
        notes: release.body.filter(|b| !b.trim().is_empty()),
        pub_date: release.published_at,
        install_mode: install_mode.to_string(),
        release_url: release.html_url.unwrap_or(latest_page),
        configured,
        error: None,
    })
}

async fn check_for_update_inner(app: &AppHandle) -> Result<UpdateCheckResult, String> {
    let current_version = app.package_info().version.to_string();
    let install_mode = detect_install_mode();
    let configured = has_updater_pubkey(app.config());

    if configured && install_mode == "in-app" {
        let updater_res = app
            .updater_builder()
            .timeout(Duration::from_secs(UPDATER_CHECK_TIMEOUT_SECS))
            .header("Cache-Control", "no-cache")
            .and_then(|builder| builder.build())
            .or_else(|_| app.updater());

        if let Ok(updater) = updater_res {
            let check_res = match tokio::time::timeout(
                Duration::from_secs(UPDATER_CHECK_TIMEOUT_SECS),
                updater.check(),
            )
            .await
            {
                Ok(res) => res.map_err(|e| e.to_string()),
                Err(_) => Err("Update check timed out".to_string()),
            };

            match check_res {
                Ok(Some(update)) => {
                    let next_version = update
                        .version
                        .trim()
                        .strip_prefix('v')
                        .unwrap_or(update.version.trim())
                        .to_string();
                    return Ok(UpdateCheckResult {
                        available: true,
                        current_version,
                        version: Some(next_version.clone()),
                        notes: update.body.filter(|b| !b.trim().is_empty()),
                        pub_date: update.date.map(|d| d.to_string()),
                        install_mode: "in-app".to_string(),
                        release_url: format!(
                            "https://github.com/{GITHUB_REPO}/releases/tag/v{next_version}"
                        ),
                        configured: true,
                        error: None,
                    });
                }
                Ok(None) => {
                    return Ok(UpdateCheckResult {
                        available: false,
                        current_version,
                        version: None,
                        notes: None,
                        pub_date: None,
                        install_mode: "in-app".to_string(),
                        release_url: format!("https://github.com/{GITHUB_REPO}/releases/latest"),
                        configured: true,
                        error: None,
                    });
                }
                Err(msg) => {
                    // Fall back to GitHub Releases API if latest.json isn't published yet
                    if let Ok(mut fallback) =
                        check_github_latest_release(&current_version, "manual", true).await
                    {
                        fallback.error = Some(msg);
                        return Ok(fallback);
                    }
                    return Err(msg);
                }
            }
        }
    }

    let fallback_mode = if install_mode == "in-app" {
        "manual"
    } else {
        install_mode
    };
    check_github_latest_release(&current_version, fallback_mode, configured).await
}

pub async fn perform_update_check(app: &AppHandle) -> Result<UpdateCheckResult, String> {
    let lock = UPDATE_CHECK_LOCK.get_or_init(|| tokio::sync::Mutex::new(()));
    let _guard = lock.lock().await;
    let res = check_for_update_inner(app).await;
    if res.is_ok() {
        LAST_UPDATE_CHECK_MS.store(now_unix_ms(), Ordering::SeqCst);
    }
    res
}

pub fn spawn_periodic_update_checker(
    app: AppHandle,
    is_quitting: Arc<std::sync::atomic::AtomicBool>,
) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(AUTO_UPDATE_INITIAL_GRACE_SECS)).await;

        let mut last_notified_version: Option<String> = None;
        let interval_ms = AUTO_UPDATE_CHECK_INTERVAL_SECS * 1000;

        loop {
            if is_quitting.load(Ordering::SeqCst) {
                break;
            }

            let auto_check = load_settings().auto_check_updates.unwrap_or(true);
            if auto_check {
                let now_ms = now_unix_ms();
                let last_ms = LAST_UPDATE_CHECK_MS.load(Ordering::SeqCst);
                if should_run_periodic_check(now_ms, last_ms, interval_ms) {
                    if let Ok(result) = perform_update_check(&app).await {
                        let _ = app.emit(events::UPDATER_CHECK_RESULT, result.clone());
                        if result.available {
                            if let Some(ver) = result.version.as_deref() {
                                if last_notified_version.as_deref() != Some(ver) {
                                    last_notified_version = Some(ver.to_string());
                                    notify_tray(
                                        &app,
                                        "Dockyard Update Available",
                                        &format!("Dockyard v{ver} is available to install."),
                                    );
                                }
                            }
                        }
                    }
                }
            }

            tokio::time::sleep(Duration::from_secs(AUTO_UPDATE_POLL_TICK_SECS)).await;
        }
    });
}

#[tauri::command]
pub async fn updater_check(app: AppHandle) -> Result<UpdateCheckResult, String> {
    perform_update_check(&app).await
}

#[tauri::command]
pub async fn updater_install(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if detect_install_mode() != "in-app" {
        return Err(
            "In-app installation is only supported for installed builds. Please download the update from GitHub Releases."
                .to_string(),
        );
    }

    if !has_updater_pubkey(app.config()) {
        return Err(
            "In-app updater signing key is not configured in this build. Please download the update from GitHub Releases."
                .to_string(),
        );
    }

    let updater = app
        .updater()
        .map_err(|e| format!("Updater unavailable: {e}"))?;
    let update = updater
        .check()
        .await
        .map_err(|e| format!("Failed to check for updates: {e}"))?
        .ok_or_else(|| "Dockyard is already up to date.".to_string())?;

    let downloaded = Arc::new(AtomicU64::new(0));
    let downloaded_for_chunk = Arc::clone(&downloaded);
    let app_for_chunk = app.clone();
    let app_for_finish = app.clone();
    let quitting_flag = Arc::clone(&state.is_quitting);

    let _ = app.emit(
        events::UPDATER_PROGRESS,
        UpdateProgressEvent {
            stage: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(0.0),
            message: Some("Starting download...".to_string()),
        },
    );

    let result = update
        .download_and_install(
            move |chunk_length, content_length| {
                let total_downloaded =
                    downloaded_for_chunk.fetch_add(chunk_length as u64, Ordering::SeqCst)
                        + chunk_length as u64;
                let percent = content_length.and_then(|total| {
                    if total > 0 {
                        Some(((total_downloaded as f64 / total as f64) * 100.0).min(100.0))
                    } else {
                        None
                    }
                });
                let _ = app_for_chunk.emit(
                    events::UPDATER_PROGRESS,
                    UpdateProgressEvent {
                        stage: "downloading".to_string(),
                        downloaded_bytes: total_downloaded,
                        total_bytes: content_length,
                        percent,
                        message: None,
                    },
                );
            },
            move || {
                quitting_flag.store(true, Ordering::SeqCst);
                let _ = app_for_finish.emit(
                    events::UPDATER_PROGRESS,
                    UpdateProgressEvent {
                        stage: "installing".to_string(),
                        downloaded_bytes: downloaded.load(Ordering::SeqCst),
                        total_bytes: None,
                        percent: Some(100.0),
                        message: Some("Installing update...".to_string()),
                    },
                );
            },
        )
        .await;

    if let Err(err) = result {
        state.is_quitting.store(false, Ordering::SeqCst);
        let msg = err.to_string();
        let _ = app.emit(
            events::UPDATER_PROGRESS,
            UpdateProgressEvent {
                stage: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                percent: None,
                message: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    let _ = app.emit(
        events::UPDATER_PROGRESS,
        UpdateProgressEvent {
            stage: "restarting".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100.0),
            message: Some("Restarting Dockyard...".to_string()),
        },
    );

    state.shutdown().await;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::{is_newer_version, should_run_periodic_check, AUTO_UPDATE_CHECK_INTERVAL_SECS};

    #[test]
    fn compares_semantic_versions_correctly() {
        assert!(is_newer_version("1.0.0", "1.0.1"));
        assert!(is_newer_version("1.0.0", "v1.1.0"));
        assert!(is_newer_version("1.2.9", "2.0.0"));
        assert!(!is_newer_version("1.0.0", "1.0.0"));
        assert!(!is_newer_version("1.2.0", "1.1.9"));
        assert!(!is_newer_version("1.0.0", "invalid"));
    }

    #[test]
    fn periodic_check_interval_is_thirty_minutes() {
        assert_eq!(AUTO_UPDATE_CHECK_INTERVAL_SECS, 30 * 60);
        let interval_ms = AUTO_UPDATE_CHECK_INTERVAL_SECS * 1000;
        assert!(should_run_periodic_check(1_000, 0, interval_ms));
        assert!(!should_run_periodic_check(
            1_000 + interval_ms - 1,
            1_000,
            interval_ms
        ));
        assert!(should_run_periodic_check(
            1_000 + interval_ms,
            1_000,
            interval_ms
        ));
        assert!(should_run_periodic_check(
            1_000 + interval_ms * 3,
            1_000,
            interval_ms
        ));
    }
}
