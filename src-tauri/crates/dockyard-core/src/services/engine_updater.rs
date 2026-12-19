use std::collections::HashSet;
use std::process::Stdio;
use std::sync::Arc;
use std::time::Instant;

use chrono::{DateTime, Duration as ChronoDuration, Utc};
use serde::Deserialize;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{Mutex, broadcast};
use tokio::time::{Duration, sleep, timeout};
use uuid::Uuid;

use crate::infrastructure::docker_client::DockerClientManager;
use crate::infrastructure::ssh::{build_ssh_exec_command, posix_shell_quote};
use crate::infrastructure::wsl::{hidden_command, wait_for_wsl_docker_ready};
use crate::services::daemon_config::get_daemon_config;
use crate::services::host_terminal::list_host_shell_profiles;
use crate::services::system::get_system_info;
use dockyard_domain::{
    DockerEngineStatus, EngineInstalledPackage, EnginePackageFlavor, EnginePackageManager,
    EngineUpdateAction, EngineUpdateCheckResult, EngineUpdateOutputChunk, EngineUpdateRuntimeSnapshot,
    EngineUpdateSeverity, EngineUpdateStage, EngineUpdateStartRequest, EngineUpdateStatusEvent,
    EngineUpgradeCapability, HostShellKind, ResolvedTarget,
};

const MAX_OUTPUT_CHARS: usize = 64 * 1024;
const UPSTREAM_CACHE_TTL_SECS: u64 = 60 * 60;
const RECENT_RELEASE_MAX_DAYS: i64 = 180;
const MOBY_RELEASES_API_URL: &str = "https://api.github.com/repos/moby/moby/releases?per_page=20";
const MOBY_RELEASES_WEB_URL: &str = "https://github.com/moby/moby/releases";

pub const ALLOWED_DOCKER_PACKAGES: &[&str] = &[
    "docker-ce",
    "docker-ce-cli",
    "containerd.io",
    "docker-buildx-plugin",
    "docker-compose-plugin",
    "docker-ce-rootless-extras",
    "docker.io",
    "docker-compose-v2",
    "docker-compose",
    "docker-buildx",
    "containerd",
    "moby-engine",
    "docker",
    "docker-cli",
    "docker-cli-compose",
    "docker-cli-buildx",
];

const LINUX_PROBE_SCRIPT: &str = r#"
OS_ID=""
OS_CODENAME=""
if [ -r /etc/os-release ]; then
  . /etc/os-release 2>/dev/null || true
  OS_ID="${ID:-}"
  OS_CODENAME="${VERSION_CODENAME:-${UBUNTU_CODENAME:-}}"
fi

PM="unknown"
if command -v apt-get >/dev/null 2>&1 && command -v dpkg-query >/dev/null 2>&1; then
  PM="apt"
elif command -v dnf >/dev/null 2>&1 && command -v rpm >/dev/null 2>&1; then
  PM="dnf"
elif command -v yum >/dev/null 2>&1 && command -v rpm >/dev/null 2>&1; then
  PM="yum"
elif command -v pacman >/dev/null 2>&1; then
  PM="pacman"
elif command -v apk >/dev/null 2>&1; then
  PM="apk"
elif command -v zypper >/dev/null 2>&1 && command -v rpm >/dev/null 2>&1; then
  PM="zypper"
elif command -v snap >/dev/null 2>&1 && snap list docker >/dev/null 2>&1; then
  PM="snap"
fi

CUR_UID=$(id -u 2>/dev/null || echo 1000)
SUDO_NOPASSWD=0
if [ "$CUR_UID" -eq 0 ]; then
  SUDO_NOPASSWD=1
elif command -v sudo >/dev/null 2>&1 && sudo -n true >/dev/null 2>&1; then
  SUDO_NOPASSWD=1
fi

HAS_PKEXEC=0
if command -v pkexec >/dev/null 2>&1; then
  HAS_PKEXEC=1
fi

SNAP_DOCKER=0
if command -v snap >/dev/null 2>&1 && snap list docker >/dev/null 2>&1; then
  SNAP_DOCKER=1
fi

printf 'PM=%s\n' "$PM"
printf 'OS_ID=%s\n' "$OS_ID"
printf 'OS_CODENAME=%s\n' "$OS_CODENAME"
printf 'UID=%s\n' "$CUR_UID"
printf 'SUDO_NOPASSWD=%s\n' "$SUDO_NOPASSWD"
printf 'HAS_PKEXEC=%s\n' "$HAS_PKEXEC"
printf 'SNAP_DOCKER=%s\n' "$SNAP_DOCKER"

PKGS="docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin docker-ce-rootless-extras docker.io docker-compose-v2 docker-compose docker-buildx containerd moby-engine docker docker-cli docker-cli-compose docker-cli-buildx"

case "$PM" in
  apt)
    for p in $PKGS; do
      inst=$(dpkg-query -W -f='${Status}\t${Version}' "$p" 2>/dev/null || true)
      case "$inst" in
        install\ ok\ installed*)
          ver=$(printf '%s' "$inst" | awk -F'\t' '{print $2}')
          cand=""
          if command -v apt-cache >/dev/null 2>&1; then
            cand=$(LC_ALL=C apt-cache policy "$p" 2>/dev/null | awk '/Candidate:/ {print $2; exit}')
            if [ "$cand" = "(none)" ]; then cand=""; fi
          fi
          printf 'PKG=%s|%s|%s\n' "$p" "$ver" "$cand"
          ;;
      esac
    done
    ;;
  dnf|yum)
    upd_list=""
    if [ "$PM" = "dnf" ]; then
      upd_list=$(LC_ALL=C dnf -q -C check-update 2>/dev/null || true)
    else
      upd_list=$(LC_ALL=C yum -q -C check-update 2>/dev/null || true)
    fi
    for p in $PKGS; do
      if ver=$(rpm -q --qf '%{VERSION}-%{RELEASE}' "$p" 2>/dev/null); then
        cand=$(printf '%s\n' "$upd_list" | awk -v pkg="$p" 'index($1, pkg".") == 1 || $1 == pkg {print $2; exit}')
        printf 'PKG=%s|%s|%s\n' "$p" "$ver" "$cand"
      fi
    done
    ;;
  pacman)
    qu=$(LC_ALL=C pacman -Qu 2>/dev/null || true)
    for p in $PKGS; do
      if line=$(LC_ALL=C pacman -Q "$p" 2>/dev/null); then
        ver=$(printf '%s' "$line" | awk '{print $2}')
        cand=$(printf '%s\n' "$qu" | awk -v pkg="$p" '$1 == pkg {print $4; exit}')
        printf 'PKG=%s|%s|%s\n' "$p" "$ver" "$cand"
      fi
    done
    ;;
  apk)
    for p in $PKGS; do
      if apk info -e "$p" >/dev/null 2>&1; then
        ver=$(apk info -v "$p" 2>/dev/null | head -n1 | sed "s/^${p}-//")
        cand=$(LC_ALL=C apk list -u "$p" 2>/dev/null | head -n1 | awk '{print $1}' | sed "s/^${p}-//")
        printf 'PKG=%s|%s|%s\n' "$p" "$ver" "$cand"
      fi
    done
    ;;
  zypper)
    for p in $PKGS; do
      if ver=$(rpm -q --qf '%{VERSION}-%{RELEASE}' "$p" 2>/dev/null); then
        printf 'PKG=%s|%s|\n' "$p" "$ver"
      fi
    done
    ;;
  snap)
    ver=$(snap list docker 2>/dev/null | awk 'NR==2 {print $2}')
    if [ -n "$ver" ]; then
      printf 'PKG=docker|%s|\n' "$ver"
    fi
    ;;
esac
"#;

#[derive(Debug, Clone, Deserialize)]
pub struct GitHubMobyRelease {
    pub tag_name: String,
    pub body: Option<String>,
    pub published_at: Option<String>,
    pub html_url: Option<String>,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UpstreamReleaseInfo {
    pub version: String,
    pub notes: Option<String>,
    pub published_at: Option<String>,
    pub release_url: String,
}

#[derive(Debug, Clone)]
struct CachedUpstreamRelease {
    info: UpstreamReleaseInfo,
    etag: Option<String>,
    fetched_at: Instant,
}

#[derive(Debug, Clone)]
pub struct HostProbeResult {
    pub package_manager: EnginePackageManager,
    pub package_flavor: EnginePackageFlavor,
    pub capability: EngineUpgradeCapability,
    pub can_migrate_to_docker_ce: bool,
    pub migration_command: Option<String>,
    pub recommended_command: Option<String>,
    pub repo_candidate_version: Option<String>,
    pub installed_packages: Vec<EngineInstalledPackage>,
    pub os_id: Option<String>,
    pub os_codename: Option<String>,
    pub uid: Option<u32>,
    pub sudo_nopasswd: bool,
    pub has_pkexec: bool,
    pub is_rootless: bool,
    pub warning: Option<String>,
}

pub fn validate_package_name(name: &str) -> bool {
    ALLOWED_DOCKER_PACKAGES.contains(&name)
}

pub fn build_target_key(status: &DockerEngineStatus) -> String {
    match status.resolved_target {
        ResolvedTarget::Wsl => format!(
            "wsl:{}",
            status
                .wsl_distro
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("default")
        ),
        ResolvedTarget::Unix => format!("unix:{}", status.endpoint.trim()),
        ResolvedTarget::Ssh => {
            if let Some(id) = status
                .ssh_target_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                format!("ssh:{id}")
            } else {
                format!("ssh:{}", status.endpoint.trim())
            }
        }
        ResolvedTarget::Windows => "windows".to_string(),
        ResolvedTarget::Custom => format!("custom:{}", status.endpoint.trim()),
        ResolvedTarget::None => "none".to_string(),
    }
}

pub async fn resolve_host_terminal_profile_id(status: &DockerEngineStatus) -> Option<String> {
    match status.resolved_target {
        ResolvedTarget::Wsl => status
            .wsl_distro
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|d| format!("wsl:{d}")),
        ResolvedTarget::Ssh => status
            .ssh_target_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(|id| format!("ssh:{id}")),
        ResolvedTarget::Unix => {
            let profiles = list_host_shell_profiles().await;
            profiles
                .into_iter()
                .find(|p| p.kind == HostShellKind::Linux)
                .map(|p| p.id)
        }
        ResolvedTarget::Windows => {
            let profiles = list_host_shell_profiles().await;
            profiles
                .into_iter()
                .find(|p| p.kind == HostShellKind::Windows)
                .map(|p| p.id)
        }
        ResolvedTarget::Custom | ResolvedTarget::None => None,
    }
}

pub fn is_prerelease_tag(raw: &str) -> bool {
    let lower = raw.trim().to_ascii_lowercase();
    for marker in ["-rc", ".rc", "-beta", ".beta", "-alpha", ".alpha", "-tp", "-dev"] {
        if lower.contains(marker) {
            return true;
        }
    }
    false
}

pub fn parse_docker_semver(raw: &str) -> Option<(u64, u64, u64)> {
    let mut s = raw.trim();
    if s.is_empty() {
        return None;
    }

    let lower = s.to_ascii_lowercase();
    if lower.starts_with("docker-v") {
        s = &s[8..];
    } else if lower.starts_with("docker-") {
        s = &s[7..];
    } else if lower.starts_with('v') {
        s = &s[1..];
    }

    if let Some((epoch, rest)) = s.split_once(':') {
        if !epoch.is_empty() && epoch.chars().all(|c| c.is_ascii_digit()) {
            s = rest;
        }
    }

    let core = s
        .split(|c: char| c == '-' || c == '+' || c == '~' || c.is_whitespace())
        .next()?
        .trim();
    if core.is_empty() {
        return None;
    }

    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next()?.parse::<u64>().ok()?;
    let patch = match parts.next() {
        Some(p) => p.parse::<u64>().ok()?,
        None => 0,
    };
    if parts.next().is_some() {
        return None;
    }

    Some((major, minor, patch))
}

pub fn compare_docker_versions(current: &str, candidate: &str) -> Option<EngineUpdateSeverity> {
    let cur = parse_docker_semver(current)?;
    let cand = parse_docker_semver(candidate)?;
    if cand <= cur {
        return None;
    }
    if cand.0 > cur.0 {
        Some(EngineUpdateSeverity::Major)
    } else if cand.1 > cur.1 {
        Some(EngineUpdateSeverity::Minor)
    } else {
        Some(EngineUpdateSeverity::Patch)
    }
}

pub fn is_recent_release_date(published_at: Option<&str>, now_utc: DateTime<Utc>) -> bool {
    let Some(raw) = published_at.map(str::trim).filter(|s| !s.is_empty()) else {
        return true;
    };
    let Ok(parsed) = DateTime::parse_from_rfc3339(raw) else {
        return true;
    };
    let age = now_utc.signed_duration_since(parsed.with_timezone(&Utc));
    age <= ChronoDuration::days(RECENT_RELEASE_MAX_DAYS)
}

pub fn select_highest_stable_release(releases: &[GitHubMobyRelease]) -> Option<UpstreamReleaseInfo> {
    let mut best: Option<((u64, u64, u64), UpstreamReleaseInfo)> = None;

    for rel in releases {
        if rel.draft || rel.prerelease || is_prerelease_tag(&rel.tag_name) {
            continue;
        }
        let Some(ver_tuple) = parse_docker_semver(&rel.tag_name) else {
            continue;
        };
        let version = format!("{}.{}.{}", ver_tuple.0, ver_tuple.1, ver_tuple.2);
        let release_url = rel
            .html_url
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .unwrap_or_else(|| format!("{MOBY_RELEASES_WEB_URL}/tag/{}", rel.tag_name.trim()));

        let info = UpstreamReleaseInfo {
            version,
            notes: rel
                .body
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_string),
            published_at: rel.published_at.clone(),
            release_url,
        };

        let is_better = match &best {
            Some((best_ver, _)) => ver_tuple > *best_ver,
            None => true,
        };
        if is_better {
            best = Some((ver_tuple, info));
        }
    }

    best.map(|(_, info)| info)
}

fn is_valid_codename(codename: &str) -> bool {
    !codename.is_empty()
        && codename
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
}

fn daemon_restart_shell_snippet(is_rootless: bool) -> &'static str {
    if is_rootless {
        "systemctl --user restart docker"
    } else {
        "if command -v systemctl >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1; then systemctl daemon-reload || true; systemctl restart docker; elif command -v service >/dev/null 2>&1; then service docker restart; else pkill dockerd || true; fi"
    }
}

/// Generates a POSIX-`sh` APT refresh snippet that tries a normal `apt-get update` first,
/// and if an unrelated third-party repository fails, falls back to refreshing only
/// `download.docker.com` (or official Ubuntu/Debian) sources while preserving existing
/// `/var/lib/apt/lists/` caches via `APT::Get::List-Cleanup="0"`.
fn apt_resilient_update_snippet() -> &'static str {
    "if ! apt-get update; then \
       echo \"[dockyard] Warning: Full apt-get update failed; attempting targeted repository refresh...\"; \
       DOCKYARD_APT_TMP=$(mktemp -d) || exit 1; \
       : > \"$DOCKYARD_APT_TMP/empty.list\"; \
       mkdir -p \"$DOCKYARD_APT_TMP/parts\"; \
       for f in /etc/apt/sources.list.d/*.list /etc/apt/sources.list.d/*.sources; do \
         [ -f \"$f\" ] || continue; \
         if grep -v \"^[[:space:]]*#\" \"$f\" 2>/dev/null | grep -qi \"download\\.docker\\.com\"; then \
           cp -f \"$f\" \"$DOCKYARD_APT_TMP/parts/\"; \
         fi; \
       done; \
       if [ -f /etc/apt/sources.list ]; then \
         grep -i \"download\\.docker\\.com\" /etc/apt/sources.list 2>/dev/null | grep -v \"^[[:space:]]*#\" > \"$DOCKYARD_APT_TMP/parts/dockyard-docker.list\" || true; \
         [ -s \"$DOCKYARD_APT_TMP/parts/dockyard-docker.list\" ] || rm -f \"$DOCKYARD_APT_TMP/parts/dockyard-docker.list\"; \
       fi; \
       if [ -z \"$(ls -A \"$DOCKYARD_APT_TMP/parts\" 2>/dev/null)\" ]; then \
         for f in /etc/apt/sources.list.d/ubuntu.sources /etc/apt/sources.list.d/debian.sources; do \
           [ -f \"$f\" ] || continue; \
           cp -f \"$f\" \"$DOCKYARD_APT_TMP/parts/\"; \
         done; \
         if [ -f /etc/apt/sources.list ]; then \
           grep -E \"^[[:space:]]*deb(-src)?[[:space:]].*(archive\\.ubuntu\\.com|security\\.ubuntu\\.com|ports\\.ubuntu\\.com|deb\\.debian\\.org|security\\.debian\\.org)\" /etc/apt/sources.list 2>/dev/null > \"$DOCKYARD_APT_TMP/parts/dockyard-distro.list\" || true; \
           [ -s \"$DOCKYARD_APT_TMP/parts/dockyard-distro.list\" ] || rm -f \"$DOCKYARD_APT_TMP/parts/dockyard-distro.list\"; \
         fi; \
       fi; \
       if [ -z \"$(ls -A \"$DOCKYARD_APT_TMP/parts\" 2>/dev/null)\" ]; then \
         rm -rf \"$DOCKYARD_APT_TMP\"; \
         exit 100; \
       fi; \
       apt-get update -o Dir::Etc::sourcelist=\"$DOCKYARD_APT_TMP/empty.list\" -o Dir::Etc::sourceparts=\"$DOCKYARD_APT_TMP/parts\" -o APT::Get::List-Cleanup=\"0\"; \
       DOCKYARD_APT_RC=$?; \
       rm -rf \"$DOCKYARD_APT_TMP\"; \
       [ \"$DOCKYARD_APT_RC\" -eq 0 ] || exit \"$DOCKYARD_APT_RC\"; \
     fi"
}

pub fn format_package_upgrade_error(code: i32, uses_pkexec: bool, stderr_tail: &str) -> String {
    if uses_pkexec && (code == 126 || code == 127) {
        return "Administrator authentication was cancelled or pkexec is unavailable.".to_string();
    }

    let trimmed = stderr_tail.trim();
    let base = if trimmed.is_empty() {
        format!("Package upgrade exited with code {code}.")
    } else {
        format!("Package upgrade exited with code {code}: {trimmed}")
    };

    let lower = trimmed.to_ascii_lowercase();
    let hint = if lower.contains("does not have a release file")
        || lower.contains("404  not found")
        || lower.contains("404 not found")
        || lower.contains("failed to fetch")
    {
        Some(
            "Hint: An APT repository on this host failed to refresh (for example a broken or mismatched third-party source in /etc/apt/sources.list or /etc/apt/sources.list.d/). Fix or disable the failing repository in the Host Terminal and retry.",
        )
    } else if lower.contains("no_pubkey")
        || lower.contains("is not signed")
        || lower.contains("signatures couldn't be verified")
        || lower.contains("gpg error")
    {
        Some(
            "Hint: An APT repository GPG signature check failed on this host. Refresh or remove the offending repository key/source in /etc/apt/sources.list.d/ and retry.",
        )
    } else if lower.contains("could not get lock")
        || lower.contains("unable to lock")
        || lower.contains("is another process using it")
    {
        Some(
            "Hint: Another package manager process holds the APT/dpkg lock on this host. Wait for it to complete and retry.",
        )
    } else if lower.contains("dpkg was interrupted") || lower.contains("dpkg --configure -a") {
        Some(
            "Hint: Previous package configuration on this host was interrupted. Run 'sudo dpkg --configure -a' in the Host Terminal and retry.",
        )
    } else {
        None
    };

    match hint {
        Some(h) => format!("{base}\n{h}"),
        None => base,
    }
}

pub fn build_upgrade_script(
    pm: EnginePackageManager,
    packages: &[String],
    include_restart: bool,
    is_rootless: bool,
    use_sudo: bool,
) -> Result<String, String> {
    if pm != EnginePackageManager::Snap && packages.is_empty() {
        return Err("No installed Docker packages were detected to upgrade.".to_string());
    }

    let mut clean_pkgs = Vec::with_capacity(packages.len());
    for pkg in packages {
        let trimmed = pkg.trim();
        if !validate_package_name(trimmed) {
            return Err(format!("Unsupported Docker package name '{trimmed}'."));
        }
        if !clean_pkgs.iter().any(|existing: &String| existing == trimmed) {
            clean_pkgs.push(trimmed.to_string());
        }
    }
    let pkg_list = clean_pkgs.join(" ");

    let mut inner = match pm {
        EnginePackageManager::Apt => format!(
            "export DEBIAN_FRONTEND=noninteractive && {} && apt-get install -y --only-upgrade -o DPkg::Lock::Timeout=60 -o Dpkg::Options::=\"--force-confdef\" -o Dpkg::Options::=\"--force-confold\" {pkg_list}",
            apt_resilient_update_snippet()
        ),
        EnginePackageManager::Dnf => format!("dnf upgrade -y {pkg_list}"),
        EnginePackageManager::Yum => format!("yum update -y {pkg_list}"),
        EnginePackageManager::Apk => format!("apk update && apk upgrade {pkg_list}"),
        EnginePackageManager::Zypper => {
            format!("zypper --non-interactive refresh && zypper --non-interactive update {pkg_list}")
        }
        EnginePackageManager::Snap => "snap refresh docker".to_string(),
        EnginePackageManager::Pacman => {
            return Err(
                "Arch Linux does not support partial package upgrades. Run `sudo pacman -Syu` in the Host Terminal."
                    .to_string(),
            );
        }
        _ => {
            return Err(
                "Automatic package upgrade is not supported for this package manager.".to_string(),
            );
        }
    };

    if include_restart {
        inner.push_str(" && ");
        inner.push_str(daemon_restart_shell_snippet(is_rootless));
    }

    if use_sudo {
        Ok(format!("sudo -n sh -c {}", posix_shell_quote(&inner)))
    } else {
        Ok(inner)
    }
}

pub fn build_docker_ce_migration_script(
    os_id: &str,
    codename: &str,
    include_restart: bool,
    use_sudo: bool,
) -> Result<String, String> {
    let os_clean = os_id.trim().to_ascii_lowercase();
    if os_clean != "ubuntu" && os_clean != "debian" {
        return Err(format!(
            "Docker CE APT migration is only supported on Ubuntu and Debian (detected '{os_id}')."
        ));
    }

    let codename_clean = codename.trim().to_ascii_lowercase();
    if !is_valid_codename(&codename_clean) {
        return Err(format!(
            "Invalid or missing distribution codename '{codename}' for Docker CE migration."
        ));
    }

    let apt_refresh = apt_resilient_update_snippet();
    let mut inner = format!(
        "export DEBIAN_FRONTEND=noninteractive && \
         for pkg in docker.io docker-doc docker-compose docker-compose-v2 podman-docker containerd runc; do \
           apt-get remove -y -o DPkg::Lock::Timeout=60 \"$pkg\" >/dev/null 2>&1 || true; \
         done && \
         if ! dpkg -s ca-certificates >/dev/null 2>&1 || ! command -v curl >/dev/null 2>&1; then \
           {apt_refresh} && \
           apt-get install -y -o DPkg::Lock::Timeout=60 ca-certificates curl; \
         fi && \
         install -m 0755 -d /etc/apt/keyrings && \
         curl -fsSL https://download.docker.com/linux/{os_clean}/gpg -o /etc/apt/keyrings/docker.asc && \
         chmod a+r /etc/apt/keyrings/docker.asc && \
         echo \"deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/{os_clean} {codename_clean} stable\" > /etc/apt/sources.list.d/docker.list && \
         {apt_refresh} && \
         apt-get install -y -o DPkg::Lock::Timeout=60 -o Dpkg::Options::=\"--force-confdef\" -o Dpkg::Options::=\"--force-confold\" docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin"
    );

    if include_restart {
        inner.push_str(" && ");
        inner.push_str(daemon_restart_shell_snippet(false));
    }

    if use_sudo {
        Ok(format!("sudo -n sh -c {}", posix_shell_quote(&inner)))
    } else {
        Ok(inner)
    }
}

fn select_primary_package(packages: &[EngineInstalledPackage]) -> Option<&EngineInstalledPackage> {
    for preferred in [
        "docker-ce",
        "docker-ce-rootless-extras",
        "docker.io",
        "moby-engine",
        "docker",
    ] {
        if let Some(found) = packages.iter().find(|p| p.name == preferred) {
            return Some(found);
        }
    }
    packages.first()
}

pub fn parse_linux_probe_output(
    stdout: &str,
    resolved_target: ResolvedTarget,
    is_rootless: bool,
) -> HostProbeResult {
    let mut pm = EnginePackageManager::Unknown;
    let mut os_id: Option<String> = None;
    let mut os_codename: Option<String> = None;
    let mut uid: Option<u32> = None;
    let mut sudo_nopasswd = false;
    let mut has_pkexec = false;
    let mut snap_docker = false;
    let mut installed_packages: Vec<EngineInstalledPackage> = Vec::new();
    let mut seen_pkgs = HashSet::new();

    for raw_line in stdout.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if let Some(val) = line.strip_prefix("PM=") {
            pm = match val.trim() {
                "apt" => EnginePackageManager::Apt,
                "dnf" => EnginePackageManager::Dnf,
                "yum" => EnginePackageManager::Yum,
                "pacman" => EnginePackageManager::Pacman,
                "apk" => EnginePackageManager::Apk,
                "zypper" => EnginePackageManager::Zypper,
                "snap" => EnginePackageManager::Snap,
                _ => EnginePackageManager::Unknown,
            };
        } else if let Some(val) = line.strip_prefix("OS_ID=") {
            let trimmed = val.trim().trim_matches('"').to_ascii_lowercase();
            if !trimmed.is_empty() {
                os_id = Some(trimmed);
            }
        } else if let Some(val) = line.strip_prefix("OS_CODENAME=") {
            let trimmed = val.trim().trim_matches('"').to_ascii_lowercase();
            if !trimmed.is_empty() {
                os_codename = Some(trimmed);
            }
        } else if let Some(val) = line.strip_prefix("UID=") {
            uid = val.trim().parse::<u32>().ok();
        } else if let Some(val) = line.strip_prefix("SUDO_NOPASSWD=") {
            sudo_nopasswd = val.trim() == "1";
        } else if let Some(val) = line.strip_prefix("HAS_PKEXEC=") {
            has_pkexec = val.trim() == "1";
        } else if let Some(val) = line.strip_prefix("SNAP_DOCKER=") {
            snap_docker = val.trim() == "1";
        } else if let Some(val) = line.strip_prefix("PKG=") {
            let mut parts = val.splitn(3, '|');
            let name = parts.next().unwrap_or("").trim();
            let installed = parts.next().unwrap_or("").trim();
            let candidate = parts.next().unwrap_or("").trim();
            if !name.is_empty()
                && validate_package_name(name)
                && !installed.is_empty()
                && seen_pkgs.insert(name.to_string())
            {
                installed_packages.push(EngineInstalledPackage {
                    name: name.to_string(),
                    installed_version: installed.to_string(),
                    candidate_version: (!candidate.is_empty()).then(|| candidate.to_string()),
                });
            }
        }
    }

    if installed_packages.is_empty() && snap_docker {
        pm = EnginePackageManager::Snap;
    }

    let has_pkg = |target: &str| installed_packages.iter().any(|p| p.name == target);
    let package_flavor = if is_rootless {
        EnginePackageFlavor::Rootless
    } else if has_pkg("docker-ce") || has_pkg("docker-ce-rootless-extras") {
        EnginePackageFlavor::DockerCe
    } else if has_pkg("docker.io") {
        EnginePackageFlavor::DockerIo
    } else if has_pkg("moby-engine") {
        EnginePackageFlavor::MobyEngine
    } else {
        EnginePackageFlavor::Unknown
    };

    let primary_pkg = select_primary_package(&installed_packages);
    let repo_candidate_version = primary_pkg.and_then(|p| p.candidate_version.clone());

    let supports_auto_pm = matches!(
        pm,
        EnginePackageManager::Apt
            | EnginePackageManager::Dnf
            | EnginePackageManager::Yum
            | EnginePackageManager::Apk
            | EnginePackageManager::Zypper
            | EnginePackageManager::Snap
    );

    let capability = if pm == EnginePackageManager::Pacman {
        EngineUpgradeCapability::TerminalAssisted
    } else if !supports_auto_pm || (installed_packages.is_empty() && pm != EnginePackageManager::Snap) {
        EngineUpgradeCapability::ManualOnly
    } else {
        match resolved_target {
            ResolvedTarget::Wsl => {
                if pm == EnginePackageManager::Snap {
                    EngineUpgradeCapability::ManualOnly
                } else {
                    EngineUpgradeCapability::Automatic
                }
            }
            ResolvedTarget::Ssh => {
                if uid == Some(0) || sudo_nopasswd {
                    EngineUpgradeCapability::Automatic
                } else {
                    EngineUpgradeCapability::TerminalAssisted
                }
            }
            ResolvedTarget::Unix => {
                if uid == Some(0) || sudo_nopasswd || has_pkexec {
                    EngineUpgradeCapability::Automatic
                } else {
                    EngineUpgradeCapability::TerminalAssisted
                }
            }
            _ => EngineUpgradeCapability::ManualOnly,
        }
    };

    let can_migrate_to_docker_ce = pm == EnginePackageManager::Apt
        && package_flavor == EnginePackageFlavor::DockerIo
        && matches!(os_id.as_deref(), Some("ubuntu" | "debian"))
        && os_codename.as_deref().is_some_and(is_valid_codename)
        && matches!(
            resolved_target,
            ResolvedTarget::Wsl | ResolvedTarget::Unix | ResolvedTarget::Ssh
        );

    let use_sudo_for_display =
        resolved_target != ResolvedTarget::Wsl && uid.unwrap_or(1000) != 0;

    let migration_command = if can_migrate_to_docker_ce {
        let oid = os_id.as_deref().unwrap_or("");
        let codename = os_codename.as_deref().unwrap_or("");
        build_docker_ce_migration_script(oid, codename, true, false)
            .ok()
            .map(|cmd| {
                if use_sudo_for_display {
                    format!("sudo sh -c {}", posix_shell_quote(&cmd))
                } else {
                    cmd
                }
            })
    } else {
        None
    };

    let pkg_names: Vec<String> = installed_packages.iter().map(|p| p.name.clone()).collect();
    let recommended_command = if pm == EnginePackageManager::Pacman {
        Some(if use_sudo_for_display {
            "sudo pacman -Syu && sudo systemctl restart docker".to_string()
        } else {
            "pacman -Syu && systemctl restart docker".to_string()
        })
    } else if supports_auto_pm {
        build_upgrade_script(pm, &pkg_names, !is_rootless, is_rootless, false)
            .ok()
            .map(|cmd| {
                if use_sudo_for_display {
                    let prefix = format!("sudo sh -c {}", posix_shell_quote(&cmd));
                    if is_rootless {
                        format!("{prefix} && systemctl --user restart docker")
                    } else {
                        prefix
                    }
                } else {
                    cmd
                }
            })
    } else {
        None
    };

    let mut warning = None;
    if package_flavor == EnginePackageFlavor::DockerIo {
        warning = Some(
            "This host uses the distro-maintained docker.io package, which often lags behind upstream Docker CE releases. You can switch to Docker's official APT repository to stay current."
                .to_string(),
        );
    } else if pm == EnginePackageManager::Pacman {
        warning = Some(
            "Arch Linux requires a full system upgrade (pacman -Syu) rather than a partial Docker package upgrade."
                .to_string(),
        );
    } else if resolved_target == ResolvedTarget::Ssh
        && capability == EngineUpgradeCapability::TerminalAssisted
    {
        warning = Some(
            "Passwordless sudo is not enabled on this SSH host. Run the upgrade in Dockyard's SSH Host Terminal to enter your sudo password interactively."
                .to_string(),
        );
    }

    HostProbeResult {
        package_manager: pm,
        package_flavor,
        capability,
        can_migrate_to_docker_ce,
        migration_command,
        recommended_command,
        repo_candidate_version,
        installed_packages,
        os_id,
        os_codename,
        uid,
        sudo_nopasswd,
        has_pkexec,
        is_rootless,
        warning,
    }
}

fn is_rootless_endpoint(endpoint: &str) -> bool {
    let trimmed = endpoint.trim().strip_prefix("unix://").unwrap_or(endpoint.trim());
    if trimmed.contains("/run/user/") {
        return true;
    }
    if let Ok(xdg_runtime) = std::env::var("XDG_RUNTIME_DIR") {
        let rt = xdg_runtime.trim().trim_end_matches('/');
        if !rt.is_empty() && trimmed == format!("{rt}/docker.sock") {
            return true;
        }
    }
    false
}

async fn run_linux_probe(
    mgr: &DockerClientManager,
    status: &DockerEngineStatus,
) -> Result<HostProbeResult, String> {
    match status.resolved_target {
        ResolvedTarget::Wsl => {
            let distro = status
                .wsl_distro
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Active WSL2 distribution name is unavailable.".to_string())?;
            let out = timeout(
                Duration::from_secs(15),
                hidden_command("wsl.exe")
                    .args(["-d", distro, "-u", "root", "--exec", "sh", "-c", LINUX_PROBE_SCRIPT])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .output(),
            )
            .await
            .map_err(|_| "WSL2 environment probe timed out.".to_string())?
            .map_err(|e| format!("Failed to probe WSL2 distro '{distro}': {e}"))?;

            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                return Err(if err.is_empty() {
                    "WSL2 environment probe failed.".to_string()
                } else {
                    err
                });
            }
            let stdout = String::from_utf8_lossy(&out.stdout);
            Ok(parse_linux_probe_output(&stdout, ResolvedTarget::Wsl, false))
        }
        ResolvedTarget::Unix => {
            let rootless = is_rootless_endpoint(&status.endpoint);
            let out = timeout(
                Duration::from_secs(15),
                Command::new("sh")
                    .args(["-c", LINUX_PROBE_SCRIPT])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .output(),
            )
            .await
            .map_err(|_| "Local Linux environment probe timed out.".to_string())?
            .map_err(|e| format!("Failed to probe Linux environment: {e}"))?;

            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                return Err(if err.is_empty() {
                    "Linux environment probe failed.".to_string()
                } else {
                    err
                });
            }
            let stdout = String::from_utf8_lossy(&out.stdout);
            Ok(parse_linux_probe_output(
                &stdout,
                ResolvedTarget::Unix,
                rootless,
            ))
        }
        ResolvedTarget::Ssh => {
            let spec = mgr
                .active_ssh_spec()
                .await
                .ok_or_else(|| "Active SSH target configuration is unavailable.".to_string())?;
            let rootless = spec.remote_socket.contains("/run/user/");
            let remote_cmd = format!("sh -c {}", posix_shell_quote(LINUX_PROBE_SCRIPT));
            let mut cmd = build_ssh_exec_command(&spec, &remote_cmd)?;
            let out = timeout(Duration::from_secs(20), cmd.output())
                .await
                .map_err(|_| "Remote SSH environment probe timed out.".to_string())?
                .map_err(|e| format!("Failed to probe remote SSH host: {e}"))?;

            if !out.status.success() {
                let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
                return Err(if err.is_empty() {
                    "Remote SSH environment probe failed.".to_string()
                } else {
                    err
                });
            }
            let stdout = String::from_utf8_lossy(&out.stdout);
            Ok(parse_linux_probe_output(
                &stdout,
                ResolvedTarget::Ssh,
                rootless,
            ))
        }
        _ => Err("Linux host probe is not applicable to this target.".to_string()),
    }
}

fn probe_windows_target(os_name: &str) -> HostProbeResult {
    let user_profile = std::env::var("USERPROFILE").unwrap_or_default();
    let desktop_daemon_json = std::path::PathBuf::from(&user_profile)
        .join(".docker")
        .join("daemon.json");
    let is_desktop = os_name.to_ascii_lowercase().contains("docker desktop")
        || (!user_profile.is_empty() && desktop_daemon_json.exists());

    if is_desktop {
        HostProbeResult {
            package_manager: EnginePackageManager::DockerDesktop,
            package_flavor: EnginePackageFlavor::DockerDesktop,
            capability: EngineUpgradeCapability::ManagedExternally,
            can_migrate_to_docker_ce: false,
            migration_command: None,
            recommended_command: Some("winget upgrade Docker.DockerDesktop".to_string()),
            repo_candidate_version: None,
            installed_packages: Vec::new(),
            os_id: Some("windows".to_string()),
            os_codename: None,
            uid: None,
            sudo_nopasswd: false,
            has_pkexec: false,
            is_rootless: false,
            warning: Some(
                "Docker Desktop manages its own Docker Engine lifecycle. Use Docker Desktop's built-in updater or `winget upgrade Docker.DockerDesktop`."
                    .to_string(),
            ),
        }
    } else {
        HostProbeResult {
            package_manager: EnginePackageManager::WindowsService,
            package_flavor: EnginePackageFlavor::WindowsNative,
            capability: EngineUpgradeCapability::ManualOnly,
            can_migrate_to_docker_ce: false,
            migration_command: None,
            recommended_command: Some(
                "winget upgrade Docker.DockerCLI; Restart-Service -Name docker -Force".to_string(),
            ),
            repo_candidate_version: None,
            installed_packages: Vec::new(),
            os_id: Some("windows".to_string()),
            os_codename: None,
            uid: None,
            sudo_nopasswd: false,
            has_pkexec: false,
            is_rootless: false,
            warning: Some(
                "Native Windows Docker Engine services must be upgraded from an elevated Administrator PowerShell session."
                    .to_string(),
            ),
        }
    }
}

fn probe_custom_target() -> HostProbeResult {
    HostProbeResult {
        package_manager: EnginePackageManager::Unknown,
        package_flavor: EnginePackageFlavor::Unknown,
        capability: EngineUpgradeCapability::ManualOnly,
        can_migrate_to_docker_ce: false,
        migration_command: None,
        recommended_command: None,
        repo_candidate_version: None,
        installed_packages: Vec::new(),
        os_id: None,
        os_codename: None,
        uid: None,
        sudo_nopasswd: false,
        has_pkexec: false,
        is_rootless: false,
        warning: Some(
            "Custom TCP/HTTP Docker endpoints do not expose a host OS shell channel. Upgrade Docker directly on the target machine."
                .to_string(),
        ),
    }
}

fn has_live_restore_enabled(daemon_json_raw: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(daemon_json_raw)
        .ok()
        .and_then(|v| v.get("live-restore").and_then(|lr| lr.as_bool()))
        .unwrap_or(false)
}

#[derive(Clone)]
pub struct EngineUpdateRuntime {
    active_op: Arc<Mutex<Option<String>>>,
    snapshot: Arc<Mutex<EngineUpdateRuntimeSnapshot>>,
    upstream_cache: Arc<Mutex<Option<CachedUpstreamRelease>>>,
    output_tx: broadcast::Sender<EngineUpdateOutputChunk>,
    status_tx: broadcast::Sender<EngineUpdateStatusEvent>,
}

impl Default for EngineUpdateRuntime {
    fn default() -> Self {
        Self::new().0
    }
}

impl EngineUpdateRuntime {
    pub fn new() -> (
        Self,
        broadcast::Receiver<EngineUpdateOutputChunk>,
        broadcast::Receiver<EngineUpdateStatusEvent>,
    ) {
        let (output_tx, output_rx) = broadcast::channel(256);
        let (status_tx, status_rx) = broadcast::channel(128);
        let runtime = Self {
            active_op: Arc::new(Mutex::new(None)),
            snapshot: Arc::new(Mutex::new(EngineUpdateRuntimeSnapshot {
                running: false,
                op_id: None,
                target_key: None,
                action: EngineUpdateAction::Upgrade,
                stage: EngineUpdateStage::Idle,
                output: String::new(),
                previous_version: None,
                new_version: None,
                error: None,
            })),
            upstream_cache: Arc::new(Mutex::new(None)),
            output_tx,
            status_tx,
        };
        (runtime, output_rx, status_rx)
    }

    pub fn subscribe_output(&self) -> broadcast::Receiver<EngineUpdateOutputChunk> {
        self.output_tx.subscribe()
    }

    pub fn subscribe_status(&self) -> broadcast::Receiver<EngineUpdateStatusEvent> {
        self.status_tx.subscribe()
    }

    pub async fn get_snapshot(&self) -> EngineUpdateRuntimeSnapshot {
        self.snapshot.lock().await.clone()
    }

    pub async fn is_running(&self) -> bool {
        self.active_op.lock().await.is_some()
    }

    async fn fetch_upstream_release(&self, force_refresh: bool) -> Result<UpstreamReleaseInfo, String> {
        let cached = self.upstream_cache.lock().await.clone();
        if !force_refresh {
            if let Some(ref c) = cached {
                if c.fetched_at.elapsed() < Duration::from_secs(UPSTREAM_CACHE_TTL_SECS) {
                    return Ok(c.info.clone());
                }
            }
        }

        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(12))
            .build()
            .map_err(|e| format!("Failed to initialize HTTP client: {e}"))?;

        let mut req = client
            .get(MOBY_RELEASES_API_URL)
            .header("User-Agent", format!("Dockyard/{}", env!("CARGO_PKG_VERSION")))
            .header("Accept", "application/vnd.github+json");

        if let Some(ref c) = cached {
            if let Some(ref etag) = c.etag {
                req = req.header("If-None-Match", etag);
            }
        }

        let resp = req
            .send()
            .await
            .map_err(|e| format!("Failed to check upstream Docker Engine releases: {e}"))?;

        if resp.status() == reqwest::StatusCode::NOT_MODIFIED {
            if let Some(mut c) = cached {
                c.fetched_at = Instant::now();
                let info = c.info.clone();
                *self.upstream_cache.lock().await = Some(c);
                return Ok(info);
            }
        }

        if !resp.status().is_success() {
            let status = resp.status();
            if let Some(c) = cached {
                return Ok(c.info);
            }
            return Err(format!(
                "GitHub Docker Engine release check failed with HTTP {status}"
            ));
        }

        let etag = resp
            .headers()
            .get(reqwest::header::ETAG)
            .and_then(|v| v.to_str().ok())
            .map(str::to_string);

        let releases: Vec<GitHubMobyRelease> = resp
            .json()
            .await
            .map_err(|e| format!("Failed to parse upstream Docker Engine releases: {e}"))?;

        let info = select_highest_stable_release(&releases).ok_or_else(|| {
            "No stable Docker Engine releases were found in upstream metadata.".to_string()
        })?;

        *self.upstream_cache.lock().await = Some(CachedUpstreamRelease {
            info: info.clone(),
            etag,
            fetched_at: Instant::now(),
        });

        Ok(info)
    }

    pub async fn check_for_updates(
        &self,
        mgr: &DockerClientManager,
        refresh_repo: bool,
    ) -> Result<EngineUpdateCheckResult, String> {
        let status = mgr.get_status().await;
        if !status.connected {
            return Err("Connect to a Docker Engine target before checking for engine updates.".to_string());
        }

        let info = get_system_info(mgr).await?;
        let target_key = build_target_key(&status);
        let host_terminal_profile_id = resolve_host_terminal_profile_id(&status).await;

        let daemon_cfg = get_daemon_config(mgr, status.wsl_distro.as_deref()).await;
        let live_restore_enabled = has_live_restore_enabled(&daemon_cfg.content);

        let probe_res = match status.resolved_target {
            ResolvedTarget::Wsl | ResolvedTarget::Unix | ResolvedTarget::Ssh => {
                run_linux_probe(mgr, &status).await
            }
            ResolvedTarget::Windows => Ok(probe_windows_target(&info.os)),
            ResolvedTarget::Custom | ResolvedTarget::None => Ok(probe_custom_target()),
        };

        let (probe, probe_error) = match probe_res {
            Ok(p) => (p, None),
            Err(err) => (probe_custom_target(), Some(err)),
        };

        let upstream_res = self.fetch_upstream_release(refresh_repo).await;
        let (upstream, upstream_error) = match upstream_res {
            Ok(u) => (Some(u), None),
            Err(err) => (None, Some(err)),
        };

        let repo_update_available = probe
            .repo_candidate_version
            .as_deref()
            .is_some_and(|cand| {
                let primary_installed = select_primary_package(&probe.installed_packages)
                    .map(|p| p.installed_version.as_str())
                    .unwrap_or(info.server_version.as_str());
                compare_docker_versions(primary_installed, cand).is_some()
                    || compare_docker_versions(&info.server_version, cand).is_some()
            });

        let upstream_severity = upstream
            .as_ref()
            .and_then(|u| compare_docker_versions(&info.server_version, &u.version));
        let repo_severity = probe
            .repo_candidate_version
            .as_deref()
            .and_then(|cand| compare_docker_versions(&info.server_version, cand));

        let update_available = upstream_severity.is_some() || repo_update_available;
        let severity = upstream_severity.or(repo_severity);
        let is_recent_release = upstream
            .as_ref()
            .map(|u| is_recent_release_date(u.published_at.as_deref(), Utc::now()))
            .unwrap_or(true);

        let mut warnings = Vec::new();
        if let Some(w) = probe.warning {
            warnings.push(w);
        }
        if upstream_severity.is_some()
            && !repo_update_available
            && probe.package_flavor == EnginePackageFlavor::DockerCe
            && matches!(
                probe.package_manager,
                EnginePackageManager::Apt
                    | EnginePackageManager::Dnf
                    | EnginePackageManager::Yum
                    | EnginePackageManager::Apk
                    | EnginePackageManager::Zypper
            )
        {
            warnings.push(
                "A newer upstream Docker Engine release exists, though your local package cache has not indexed it yet. Running an upgrade will refresh repository metadata first."
                    .to_string(),
            );
        }
        let warning = if warnings.is_empty() {
            None
        } else {
            Some(warnings.join(" "))
        };

        let error = match (probe_error, upstream_error) {
            (Some(pe), Some(ue)) => Some(format!("{pe} {ue}")),
            (Some(pe), None) => Some(pe),
            (None, Some(ue)) => Some(ue),
            (None, None) => None,
        };

        let published_at = upstream.as_ref().and_then(|u| u.published_at.clone());
        let release_notes = upstream.as_ref().and_then(|u| u.notes.clone());
        let latest_version = upstream.as_ref().map(|u| u.version.clone());
        let release_url = upstream
            .map(|u| u.release_url)
            .unwrap_or_else(|| MOBY_RELEASES_WEB_URL.to_string());

        Ok(EngineUpdateCheckResult {
            target_key,
            target_label: status.target_label,
            resolved_target: status.resolved_target,
            current_version: info.server_version,
            latest_version,
            repo_candidate_version: probe.repo_candidate_version,
            update_available,
            repo_update_available,
            is_recent_release,
            severity,
            package_manager: probe.package_manager,
            package_flavor: probe.package_flavor,
            capability: probe.capability,
            can_migrate_to_docker_ce: probe.can_migrate_to_docker_ce,
            migration_command: probe.migration_command,
            installed_packages: probe.installed_packages,
            running_containers: info.containers_running,
            live_restore_enabled,
            recommended_command: probe.recommended_command,
            host_terminal_profile_id,
            release_notes,
            release_url,
            published_at,
            warning,
            error,
            checked_at_ms: Utc::now().timestamp_millis(),
        })
    }

    async fn append_output(&self, op_id: &str, stream: &str, text: &str) {
        if text.is_empty() {
            return;
        }
        {
            let mut snap = self.snapshot.lock().await;
            snap.output.push_str(text);
            if snap.output.len() > MAX_OUTPUT_CHARS {
                let excess = snap.output.len() - MAX_OUTPUT_CHARS;
                let mut split_idx = excess;
                while split_idx < snap.output.len() && !snap.output.is_char_boundary(split_idx) {
                    split_idx += 1;
                }
                snap.output.drain(..split_idx);
            }
        }
        let _ = self.output_tx.send(EngineUpdateOutputChunk {
            op_id: op_id.to_string(),
            stream: stream.to_string(),
            text: text.to_string(),
            timestamp: Utc::now().timestamp_millis(),
        });
    }

    #[allow(clippy::too_many_arguments)]
    async fn set_stage(
        &self,
        op_id: &str,
        target_key: &str,
        action: EngineUpdateAction,
        stage: EngineUpdateStage,
        message: Option<String>,
        previous_version: Option<String>,
        new_version: Option<String>,
        error: Option<String>,
        engine_status: Option<DockerEngineStatus>,
    ) {
        let running = !matches!(
            stage,
            EngineUpdateStage::Idle
                | EngineUpdateStage::Completed
                | EngineUpdateStage::Failed
                | EngineUpdateStage::Cancelled
        );

        {
            let mut snap = self.snapshot.lock().await;
            snap.running = running;
            snap.op_id = Some(op_id.to_string());
            snap.target_key = Some(target_key.to_string());
            snap.action = action;
            snap.stage = stage;
            if let Some(ref prev) = previous_version {
                snap.previous_version = Some(prev.clone());
            }
            if let Some(ref next) = new_version {
                snap.new_version = Some(next.clone());
            }
            snap.error = error.clone();
        }

        let _ = self.status_tx.send(EngineUpdateStatusEvent {
            op_id: op_id.to_string(),
            target_key: target_key.to_string(),
            action,
            stage,
            message,
            previous_version,
            new_version,
            error,
            engine_status,
        });
    }

    pub async fn start_update(
        &self,
        mgr: DockerClientManager,
        req: EngineUpdateStartRequest,
    ) -> Result<String, String> {
        let op_id = Uuid::new_v4().to_string();
        {
            let mut guard = self.active_op.lock().await;
            if guard.is_some() {
                return Err("A Docker Engine update is already in progress.".to_string());
            }
            *guard = Some(op_id.clone());
        }

        let setup_res = self.prepare_and_spawn(mgr, req, op_id.clone()).await;
        if let Err(err) = setup_res {
            *self.active_op.lock().await = None;
            return Err(err);
        }
        Ok(op_id)
    }

    async fn prepare_and_spawn(
        &self,
        mgr: DockerClientManager,
        req: EngineUpdateStartRequest,
        op_id: String,
    ) -> Result<(), String> {
        let status = mgr.get_status().await;
        if !status.connected {
            return Err("Docker Engine is not connected.".to_string());
        }

        let target_key = build_target_key(&status);
        if target_key != req.expected_target_key {
            return Err(format!(
                "Active Docker target changed ('{target_key}' != '{}'). Refresh and try again.",
                req.expected_target_key
            ));
        }

        if !matches!(
            status.resolved_target,
            ResolvedTarget::Wsl | ResolvedTarget::Unix | ResolvedTarget::Ssh
        ) {
            return Err(
                "In-app Docker Engine upgrades are only available for WSL2, Linux, and passwordless SSH hosts."
                    .to_string(),
            );
        }

        let sys_info = get_system_info(&mgr).await?;
        let previous_version = sys_info.server_version.clone();
        let probe = run_linux_probe(&mgr, &status).await?;

        if req.action == EngineUpdateAction::MigrateDockerCe {
            if !probe.can_migrate_to_docker_ce {
                return Err(
                    "Docker CE repository migration is not applicable for this host.".to_string(),
                );
            }
        } else if probe.capability != EngineUpgradeCapability::Automatic {
            return Err(probe.warning.unwrap_or_else(|| {
                "This host requires running the upgrade command in Host Terminal or manually."
                    .to_string()
            }));
        }

        let include_companions = req.include_companion_packages.unwrap_or(true);
        let packages: Vec<String> = if include_companions {
            probe
                .installed_packages
                .iter()
                .map(|p| p.name.clone())
                .collect()
        } else {
            select_primary_package(&probe.installed_packages)
                .map(|p| vec![p.name.clone()])
                .unwrap_or_default()
        };

        let needs_rootless_user_restart =
            probe.is_rootless && status.resolved_target == ResolvedTarget::Unix;
        let include_restart_in_elevated_script = !needs_rootless_user_restart;

        let script = match req.action {
            EngineUpdateAction::MigrateDockerCe => {
                let os_id = probe.os_id.as_deref().unwrap_or("");
                let codename = probe.os_codename.as_deref().unwrap_or("");
                let use_sudo = match status.resolved_target {
                    ResolvedTarget::Ssh => probe.uid != Some(0),
                    ResolvedTarget::Unix => probe.uid != Some(0) && probe.sudo_nopasswd,
                    ResolvedTarget::Wsl => false,
                    _ => false,
                };
                build_docker_ce_migration_script(
                    os_id,
                    codename,
                    include_restart_in_elevated_script,
                    use_sudo,
                )?
            }
            EngineUpdateAction::Upgrade => {
                let use_sudo = match status.resolved_target {
                    ResolvedTarget::Ssh => probe.uid != Some(0),
                    ResolvedTarget::Unix => probe.uid != Some(0) && probe.sudo_nopasswd,
                    ResolvedTarget::Wsl => false,
                    _ => false,
                };
                build_upgrade_script(
                    probe.package_manager,
                    &packages,
                    include_restart_in_elevated_script,
                    probe.is_rootless,
                    use_sudo,
                )?
            }
        };

        {
            let mut snap = self.snapshot.lock().await;
            snap.running = true;
            snap.op_id = Some(op_id.clone());
            snap.target_key = Some(target_key.clone());
            snap.action = req.action;
            snap.stage = EngineUpdateStage::Preflight;
            snap.output.clear();
            snap.previous_version = Some(previous_version.clone());
            snap.new_version = None;
            snap.error = None;
        }

        let runtime = self.clone();
        tokio::spawn(async move {
            runtime
                .execute_update_task(
                    mgr,
                    status,
                    target_key,
                    op_id,
                    req.action,
                    previous_version,
                    probe,
                    script,
                    needs_rootless_user_restart,
                )
                .await;
        });

        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    async fn execute_update_task(
        &self,
        mgr: DockerClientManager,
        status: DockerEngineStatus,
        target_key: String,
        op_id: String,
        action: EngineUpdateAction,
        previous_version: String,
        probe: HostProbeResult,
        script: String,
        needs_rootless_user_restart: bool,
    ) {
        self.set_stage(
            &op_id,
            &target_key,
            action,
            EngineUpdateStage::Preflight,
            Some(format!("Preparing update for {} (v{previous_version})", status.target_label)),
            Some(previous_version.clone()),
            None,
            None,
            None,
        )
        .await;

        self.append_output(
            &op_id,
            "stdout",
            &format!(
                "[dockyard] Target: {} ({target_key})\n[dockyard] Current Docker Engine: v{previous_version}\n",
                status.target_label
            ),
        )
        .await;

        let initial_stage = if action == EngineUpdateAction::MigrateDockerCe {
            EngineUpdateStage::MigratingRepo
        } else if matches!(
            probe.package_manager,
            EnginePackageManager::Apt | EnginePackageManager::Apk | EnginePackageManager::Zypper
        ) {
            EngineUpdateStage::RefreshingRepos
        } else {
            EngineUpdateStage::Upgrading
        };

        let initial_msg = match initial_stage {
            EngineUpdateStage::MigratingRepo => {
                "Configuring official Docker CE APT repository...".to_string()
            }
            EngineUpdateStage::RefreshingRepos => "Refreshing package repository metadata...".to_string(),
            _ => "Upgrading Docker Engine packages...".to_string(),
        };

        self.set_stage(
            &op_id,
            &target_key,
            action,
            initial_stage,
            Some(initial_msg),
            Some(previous_version.clone()),
            None,
            None,
            None,
        )
        .await;

        let uses_pkexec = status.resolved_target == ResolvedTarget::Unix
            && probe.uid != Some(0)
            && !probe.sudo_nopasswd;

        let spawn_res = match status.resolved_target {
            ResolvedTarget::Wsl => {
                let distro = status.wsl_distro.clone().unwrap_or_default();
                hidden_command("wsl.exe")
                    .args(["-d", &distro, "-u", "root", "--exec", "sh", "-c", &script])
                    .stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .kill_on_drop(true)
                    .spawn()
                    .map_err(|e| format!("Failed to spawn wsl.exe for upgrade: {e}"))
            }
            ResolvedTarget::Unix => {
                let program = if uses_pkexec { "pkexec" } else { "sh" };
                let mut cmd = Command::new(program);
                if uses_pkexec {
                    cmd.args(["sh", "-c", &script]);
                } else {
                    cmd.args(["-c", &script]);
                }
                cmd.stdin(Stdio::null())
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .kill_on_drop(true)
                    .spawn()
                    .map_err(|e| format!("Failed to spawn {program} for upgrade: {e}"))
            }
            ResolvedTarget::Ssh => match mgr.active_ssh_spec().await {
                Some(spec) => match build_ssh_exec_command(&spec, &script) {
                    Ok(mut cmd) => cmd
                        .spawn()
                        .map_err(|e| format!("Failed to spawn SSH upgrade command: {e}")),
                    Err(e) => Err(e),
                },
                None => Err("Active SSH target spec disappeared before upgrade started.".to_string()),
            },
            _ => Err("Unsupported target for automated upgrade.".to_string()),
        };

        let mut child = match spawn_res {
            Ok(c) => c,
            Err(err) => {
                self.finish_failed(&op_id, &target_key, action, &previous_version, err)
                    .await;
                return;
            }
        };

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let rt_out = self.clone();
        let op_out = op_id.clone();
        let tk_out = target_key.clone();
        let prev_out = previous_version.clone();
        let out_handle = tokio::spawn(async move {
            let Some(out) = stdout else {
                return;
            };
            let mut reader = BufReader::new(out).lines();
            let mut switched_to_upgrade = initial_stage == EngineUpdateStage::Upgrading;
            while let Ok(Some(line)) = reader.next_line().await {
                if !switched_to_upgrade
                    && (line.contains("Unpacking ")
                        || line.contains("Setting up ")
                        || line.contains("Reading package lists")
                        || line.contains("Upgrading:")
                        || line.contains("Installing:")
                        || line.contains("docker-ce"))
                {
                    switched_to_upgrade = true;
                    rt_out
                        .set_stage(
                            &op_out,
                            &tk_out,
                            action,
                            EngineUpdateStage::Upgrading,
                            Some("Installing updated Docker Engine packages...".to_string()),
                            Some(prev_out.clone()),
                            None,
                            None,
                            None,
                        )
                        .await;
                }
                rt_out
                    .append_output(&op_out, "stdout", &format!("{line}\n"))
                    .await;
            }
        });

        let rt_err = self.clone();
        let op_err = op_id.clone();
        let err_handle = tokio::spawn(async move {
            let Some(err_stream) = stderr else {
                return String::new();
            };
            let mut reader = BufReader::new(err_stream).lines();
            let mut tail = Vec::new();
            while let Ok(Some(line)) = reader.next_line().await {
                rt_err
                    .append_output(&op_err, "stderr", &format!("{line}\n"))
                    .await;
                tail.push(line);
                if tail.len() > 20 {
                    tail.remove(0);
                }
            }
            tail.join("\n")
        });

        let wait_res = child.wait().await;
        let _ = out_handle.await;
        let stderr_tail = err_handle.await.unwrap_or_default();

        match wait_res {
            Ok(exit_status) if exit_status.success() => {}
            Ok(exit_status) => {
                let code = exit_status.code().unwrap_or(1);
                let msg = format_package_upgrade_error(code, uses_pkexec, &stderr_tail);
                self.finish_failed(&op_id, &target_key, action, &previous_version, msg)
                    .await;
                return;
            }
            Err(e) => {
                self.finish_failed(
                    &op_id,
                    &target_key,
                    action,
                    &previous_version,
                    format!("Failed waiting for upgrade process: {e}"),
                )
                .await;
                return;
            }
        }

        // Restart phase
        self.set_stage(
            &op_id,
            &target_key,
            action,
            EngineUpdateStage::Restarting,
            Some("Restarting Docker Engine daemon...".to_string()),
            Some(previous_version.clone()),
            None,
            None,
            None,
        )
        .await;

        if needs_rootless_user_restart {
            self.append_output(
                &op_id,
                "stdout",
                "[dockyard] Restarting rootless Docker user service...\n",
            )
            .await;
            let restart_out = Command::new("systemctl")
                .args(["--user", "restart", "docker"])
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .output()
                .await;
            if let Ok(o) = restart_out {
                if !o.status.success() {
                    let s = String::from_utf8_lossy(&o.stderr).trim().to_string();
                    self.finish_failed(
                        &op_id,
                        &target_key,
                        action,
                        &previous_version,
                        if s.is_empty() {
                            "Failed to restart rootless Docker user service.".to_string()
                        } else {
                            s
                        },
                    )
                    .await;
                    return;
                }
            }
        }

        if status.resolved_target == ResolvedTarget::Wsl {
            if let Some(ref distro) = status.wsl_distro {
                let ready = wait_for_wsl_docker_ready(distro, 30_000).await;
                if !ready {
                    self.append_output(
                        &op_id,
                        "stderr",
                        "[dockyard] Timed out waiting for /var/run/docker.sock in WSL2; attempting reconnect...\n",
                    )
                    .await;
                }
            }
        }

        // Reconnect phase
        self.set_stage(
            &op_id,
            &target_key,
            action,
            EngineUpdateStage::Reconnecting,
            Some("Reconnecting to Docker Engine...".to_string()),
            Some(previous_version.clone()),
            None,
            None,
            None,
        )
        .await;

        let mut engine_status = mgr.reconnect().await;
        for _ in 0..10 {
            if engine_status.connected {
                break;
            }
            sleep(Duration::from_millis(1500)).await;
            engine_status = mgr.reconnect().await;
        }

        if !engine_status.connected {
            let err = engine_status
                .error
                .clone()
                .unwrap_or_else(|| "Docker Engine did not come back online after upgrade.".to_string());
            self.finish_failed(&op_id, &target_key, action, &previous_version, err)
                .await;
            return;
        }

        // Verify phase
        self.set_stage(
            &op_id,
            &target_key,
            action,
            EngineUpdateStage::Verifying,
            Some("Verifying running Docker Engine version...".to_string()),
            Some(previous_version.clone()),
            None,
            None,
            Some(engine_status.clone()),
        )
        .await;

        let new_version = get_system_info(&mgr)
            .await
            .map(|info| info.server_version)
            .unwrap_or_else(|_| previous_version.clone());

        self.append_output(
            &op_id,
            "stdout",
            &format!("[dockyard] Docker Engine verified: v{previous_version} -> v{new_version}\n"),
        )
        .await;

        self.set_stage(
            &op_id,
            &target_key,
            action,
            EngineUpdateStage::Completed,
            Some(format!("Docker Engine updated to v{new_version}")),
            Some(previous_version),
            Some(new_version),
            None,
            Some(engine_status),
        )
        .await;

        *self.active_op.lock().await = None;
    }

    async fn finish_failed(
        &self,
        op_id: &str,
        target_key: &str,
        action: EngineUpdateAction,
        previous_version: &str,
        error: String,
    ) {
        self.append_output(&op_id, "stderr", &format!("[dockyard] Error: {error}\n"))
            .await;
        self.set_stage(
            op_id,
            target_key,
            action,
            EngineUpdateStage::Failed,
            Some("Docker Engine update failed.".to_string()),
            Some(previous_version.to_string()),
            None,
            Some(error),
            None,
        )
        .await;
        *self.active_op.lock().await = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_docker_versions_and_prereleases() {
        assert_eq!(parse_docker_semver("27.5.1"), Some((27, 5, 1)));
        assert_eq!(parse_docker_semver("v28.1.0"), Some((28, 1, 0)));
        assert_eq!(parse_docker_semver("docker-v28.1.0"), Some((28, 1, 0)));
        assert_eq!(
            parse_docker_semver("5:28.1.0-1~ubuntu.24.04~noble"),
            Some((28, 1, 0))
        );
        assert_eq!(
            parse_docker_semver("24.0.7-0ubuntu4.1"),
            Some((24, 0, 7))
        );
        assert_eq!(parse_docker_semver("28.1"), Some((28, 1, 0)));
        assert_eq!(parse_docker_semver("invalid"), None);

        assert!(is_prerelease_tag("docker-v28.2.0-rc.1"));
        assert!(is_prerelease_tag("v28.0.0-beta.2"));
        assert!(is_prerelease_tag("v28.0.0-tp1"));
        assert!(!is_prerelease_tag("docker-v28.1.0"));
        assert!(!is_prerelease_tag("5:28.1.0-1~ubuntu.24.04~noble"));
        assert!(!is_prerelease_tag("28.1.0-1.el9"));
    }

    #[test]
    fn selects_highest_stable_release_ignoring_backports_and_prereleases() {
        let releases = vec![
            GitHubMobyRelease {
                tag_name: "docker-v28.2.0-rc.1".into(),
                body: Some("RC".into()),
                published_at: Some("2026-12-03T10:00:00Z".into()),
                html_url: None,
                draft: false,
                prerelease: true,
            },
            GitHubMobyRelease {
                tag_name: "docker-v27.5.9".into(),
                body: Some("Backport patch".into()),
                published_at: Some("2026-12-02T10:00:00Z".into()),
                html_url: None,
                draft: false,
                prerelease: false,
            },
            GitHubMobyRelease {
                tag_name: "docker-v28.1.3".into(),
                body: Some("Latest stable".into()),
                published_at: Some("2026-11-28T10:00:00Z".into()),
                html_url: Some("https://github.com/moby/moby/releases/tag/docker-v28.1.3".into()),
                draft: false,
                prerelease: false,
            },
            GitHubMobyRelease {
                tag_name: "docker-v29.0.0".into(),
                body: Some("Draft".into()),
                published_at: None,
                html_url: None,
                draft: true,
                prerelease: false,
            },
        ];

        let selected = select_highest_stable_release(&releases).unwrap();
        assert_eq!(selected.version, "28.1.3");
        assert_eq!(selected.notes.as_deref(), Some("Latest stable"));
        assert_eq!(
            selected.release_url,
            "https://github.com/moby/moby/releases/tag/docker-v28.1.3"
        );
    }

    #[test]
    fn compares_docker_version_severity() {
        assert_eq!(
            compare_docker_versions("27.5.1", "27.5.2"),
            Some(EngineUpdateSeverity::Patch)
        );
        assert_eq!(
            compare_docker_versions("27.5.1", "27.6.0"),
            Some(EngineUpdateSeverity::Minor)
        );
        assert_eq!(
            compare_docker_versions("27.5.1", "28.0.0"),
            Some(EngineUpdateSeverity::Major)
        );
        assert_eq!(compare_docker_versions("28.1.0", "28.1.0"), None);
        assert_eq!(compare_docker_versions("28.1.0", "27.5.9"), None);
    }

    #[test]
    fn parses_linux_probe_for_apt_docker_ce_and_docker_io() {
        let ce_probe = "\
PM=apt
OS_ID=ubuntu
OS_CODENAME=noble
UID=0
SUDO_NOPASSWD=1
HAS_PKEXEC=0
SNAP_DOCKER=0
PKG=docker-ce|5:27.5.1-1~ubuntu.24.04~noble|5:28.1.0-1~ubuntu.24.04~noble
PKG=docker-ce-cli|5:27.5.1-1~ubuntu.24.04~noble|5:28.1.0-1~ubuntu.24.04~noble
PKG=docker-compose-plugin|2.32.4-1~ubuntu.24.04~noble|2.35.0-1~ubuntu.24.04~noble
";
        let ce_res = parse_linux_probe_output(ce_probe, ResolvedTarget::Wsl, false);
        assert_eq!(ce_res.package_manager, EnginePackageManager::Apt);
        assert_eq!(ce_res.package_flavor, EnginePackageFlavor::DockerCe);
        assert_eq!(ce_res.capability, EngineUpgradeCapability::Automatic);
        assert!(!ce_res.can_migrate_to_docker_ce);
        assert_eq!(
            ce_res.repo_candidate_version.as_deref(),
            Some("5:28.1.0-1~ubuntu.24.04~noble")
        );
        assert_eq!(ce_res.installed_packages.len(), 3);

        let io_probe = "\
PM=apt
OS_ID=ubuntu
OS_CODENAME=noble
UID=1000
SUDO_NOPASSWD=0
HAS_PKEXEC=1
SNAP_DOCKER=0
PKG=docker.io|24.0.7-0ubuntu4.1|26.1.3-0ubuntu1~24.04.1
PKG=docker-compose-v2|2.24.6+ds1-0ubuntu1|
";
        let io_res = parse_linux_probe_output(io_probe, ResolvedTarget::Unix, false);
        assert_eq!(io_res.package_manager, EnginePackageManager::Apt);
        assert_eq!(io_res.package_flavor, EnginePackageFlavor::DockerIo);
        assert_eq!(io_res.capability, EngineUpgradeCapability::Automatic);
        assert!(io_res.can_migrate_to_docker_ce);
        assert!(io_res
            .migration_command
            .as_deref()
            .is_some_and(|c| c.contains("download.docker.com/linux/ubuntu")));
        assert!(io_res.warning.is_some());
    }

    #[test]
    fn parses_linux_probe_for_arch_and_ssh_privilege_modes() {
        let arch_probe = "\
PM=pacman
OS_ID=arch
OS_CODENAME=
UID=1000
SUDO_NOPASSWD=1
HAS_PKEXEC=1
SNAP_DOCKER=0
PKG=docker|1:27.5.1-1|1:28.0.1-1
";
        let arch_res = parse_linux_probe_output(arch_probe, ResolvedTarget::Unix, false);
        assert_eq!(arch_res.package_manager, EnginePackageManager::Pacman);
        assert_eq!(arch_res.capability, EngineUpgradeCapability::TerminalAssisted);
        assert_eq!(
            arch_res.recommended_command.as_deref(),
            Some("sudo pacman -Syu && sudo systemctl restart docker")
        );

        let ssh_nopw = "\
PM=apt
OS_ID=debian
OS_CODENAME=bookworm
UID=1000
SUDO_NOPASSWD=1
HAS_PKEXEC=0
SNAP_DOCKER=0
PKG=docker-ce|5:27.5.1-1~debian.12~bookworm|
";
        let ssh_auto = parse_linux_probe_output(ssh_nopw, ResolvedTarget::Ssh, false);
        assert_eq!(ssh_auto.capability, EngineUpgradeCapability::Automatic);

        let ssh_pw = ssh_nopw.replace("SUDO_NOPASSWD=1", "SUDO_NOPASSWD=0");
        let ssh_term = parse_linux_probe_output(&ssh_pw, ResolvedTarget::Ssh, false);
        assert_eq!(
            ssh_term.capability,
            EngineUpgradeCapability::TerminalAssisted
        );
        assert!(ssh_term.warning.is_some());
    }

    #[test]
    fn builds_safe_upgrade_scripts_and_rejects_unlisted_packages() {
        let pkgs = vec![
            "docker-ce".to_string(),
            "docker-ce-cli".to_string(),
            "docker-compose-plugin".to_string(),
        ];
        let apt_script =
            build_upgrade_script(EnginePackageManager::Apt, &pkgs, true, false, false).unwrap();
        assert!(apt_script.contains("DEBIAN_FRONTEND=noninteractive"));
        assert!(apt_script.contains("APT::Get::List-Cleanup=\"0\""));
        assert!(apt_script.contains("DPkg::Lock::Timeout=60"));
        assert!(apt_script.contains("download\\.docker\\.com"));
        assert!(apt_script.contains("--only-upgrade"));
        assert!(apt_script.contains("--force-confold"));
        assert!(apt_script.contains("docker-ce docker-ce-cli docker-compose-plugin"));
        assert!(apt_script.contains("systemctl restart docker"));

        let ssh_sudo_script =
            build_upgrade_script(EnginePackageManager::Dnf, &["moby-engine".into()], true, false, true)
                .unwrap();
        assert!(ssh_sudo_script.starts_with("sudo -n sh -c "));

        let bad = build_upgrade_script(
            EnginePackageManager::Apt,
            &["docker-ce; rm -rf /".into()],
            true,
            false,
            false,
        );
        assert!(bad.is_err());

        let empty = build_upgrade_script(EnginePackageManager::Apt, &[], true, false, false);
        assert!(empty.is_err());
    }

    #[test]
    fn builds_docker_ce_migration_script_and_sanitizes_inputs() {
        let script = build_docker_ce_migration_script("Ubuntu", "Noble", true, true).unwrap();
        assert!(script.starts_with("sudo -n sh -c "));
        assert!(script.contains("https://download.docker.com/linux/ubuntu/gpg"));
        assert!(script.contains("ubuntu noble stable"));
        assert!(script.contains("docker-ce docker-ce-cli containerd.io"));
        assert!(script.contains("APT::Get::List-Cleanup=\"0\""));
        assert!(script.contains("DPkg::Lock::Timeout=60"));

        assert!(build_docker_ce_migration_script("fedora", "40", true, false).is_err());
        assert!(build_docker_ce_migration_script("ubuntu", "noble; id", true, false).is_err());
        assert!(build_docker_ce_migration_script("debian", "", true, false).is_err());
    }

    #[test]
    fn formats_apt_failure_hints_accurately() {
        let release_err = format_package_upgrade_error(
            100,
            false,
            "E: The repository 'http://packages.azlux.fr/debian noble Release' does not have a Release file.",
        );
        assert!(release_err.contains("exited with code 100"));
        assert!(release_err.contains("Hint: An APT repository on this host failed to refresh"));

        let gpg_err = format_package_upgrade_error(
            100,
            false,
            "W: GPG error: https://example.com stable InRelease: The following signatures couldn't be verified because the public key is not available: NO_PUBKEY 1234",
        );
        assert!(gpg_err.contains("GPG signature check failed"));

        let lock_err = format_package_upgrade_error(
            100,
            false,
            "E: Could not get lock /var/lib/dpkg/lock-frontend. It is held by process 4211",
        );
        assert!(lock_err.contains("APT/dpkg lock"));

        let dpkg_err = format_package_upgrade_error(
            100,
            false,
            "E: dpkg was interrupted, you must manually run 'sudo dpkg --configure -a' to correct the problem.",
        );
        assert!(dpkg_err.contains("dpkg --configure -a"));

        let pkexec_cancel = format_package_upgrade_error(126, true, "");
        assert_eq!(
            pkexec_cancel,
            "Administrator authentication was cancelled or pkexec is unavailable."
        );
    }

    #[test]
    fn builds_target_keys_across_all_resolved_targets() {
        use dockyard_domain::ConnectionMode;

        let base = DockerEngineStatus {
            connected: true,
            connecting: Some(false),
            target_label: "Target".into(),
            mode: ConnectionMode::Auto,
            resolved_target: ResolvedTarget::Wsl,
            wsl_distro: Some("Ubuntu-24.04".into()),
            ssh_target_id: None,
            endpoint: "http://127.0.0.1:2375".into(),
            error: None,
            hint: None,
            ssh_passphrase_required: None,
            ssh_key_path: None,
        };
        assert_eq!(build_target_key(&base), "wsl:Ubuntu-24.04");

        let wsl_default = DockerEngineStatus {
            wsl_distro: None,
            ..base.clone()
        };
        assert_eq!(build_target_key(&wsl_default), "wsl:default");

        let unix = DockerEngineStatus {
            resolved_target: ResolvedTarget::Unix,
            endpoint: "unix:///var/run/docker.sock".into(),
            ..base.clone()
        };
        assert_eq!(build_target_key(&unix), "unix:unix:///var/run/docker.sock");

        let ssh_saved = DockerEngineStatus {
            resolved_target: ResolvedTarget::Ssh,
            ssh_target_id: Some("prod-1".into()),
            endpoint: "http://127.0.0.1:50000".into(),
            ..base.clone()
        };
        assert_eq!(build_target_key(&ssh_saved), "ssh:prod-1");

        let ssh_adhoc = DockerEngineStatus {
            resolved_target: ResolvedTarget::Ssh,
            ssh_target_id: None,
            endpoint: "ssh://deploy@1.2.3.4".into(),
            ..base.clone()
        };
        assert_eq!(build_target_key(&ssh_adhoc), "ssh:ssh://deploy@1.2.3.4");

        let win = DockerEngineStatus {
            resolved_target: ResolvedTarget::Windows,
            ..base.clone()
        };
        assert_eq!(build_target_key(&win), "windows");

        let custom = DockerEngineStatus {
            resolved_target: ResolvedTarget::Custom,
            endpoint: "tcp://10.0.0.5:2375".into(),
            ..base.clone()
        };
        assert_eq!(build_target_key(&custom), "custom:tcp://10.0.0.5:2375");

        let none = DockerEngineStatus {
            resolved_target: ResolvedTarget::None,
            ..base
        };
        assert_eq!(build_target_key(&none), "none");
    }

    #[test]
    fn checks_recent_release_date_window() {
        let now = DateTime::parse_from_rfc3339("2026-12-04T20:00:00Z")
            .unwrap()
            .with_timezone(&Utc);
        assert!(is_recent_release_date(Some("2026-11-24T12:00:00Z"), now));
        assert!(is_recent_release_date(None, now));
        assert!(!is_recent_release_date(Some("2026-01-01T00:00:00Z"), now));
    }

    #[test]
    fn probes_fedora_alpine_rootless_and_windows_targets() {
        let fedora = "\
PM=dnf
OS_ID=fedora
OS_CODENAME=
UID=1000
SUDO_NOPASSWD=0
HAS_PKEXEC=1
SNAP_DOCKER=0
PKG=moby-engine|27.5.1-1.fc41|28.0.1-1.fc41
";
        let fed_res = parse_linux_probe_output(fedora, ResolvedTarget::Unix, false);
        assert_eq!(fed_res.package_manager, EnginePackageManager::Dnf);
        assert_eq!(fed_res.package_flavor, EnginePackageFlavor::MobyEngine);
        assert_eq!(fed_res.capability, EngineUpgradeCapability::Automatic);
        assert_eq!(
            fed_res.repo_candidate_version.as_deref(),
            Some("28.0.1-1.fc41")
        );

        let alpine = "\
PM=apk
OS_ID=alpine
OS_CODENAME=
UID=0
SUDO_NOPASSWD=1
HAS_PKEXEC=0
SNAP_DOCKER=0
PKG=docker|27.5.1-r0|28.1.0-r0
";
        let apk_res = parse_linux_probe_output(alpine, ResolvedTarget::Wsl, false);
        assert_eq!(apk_res.package_manager, EnginePackageManager::Apk);
        assert_eq!(apk_res.capability, EngineUpgradeCapability::Automatic);

        let rootless = "\
PM=apt
OS_ID=ubuntu
OS_CODENAME=noble
UID=1000
SUDO_NOPASSWD=1
HAS_PKEXEC=1
SNAP_DOCKER=0
PKG=docker-ce-rootless-extras|5:27.5.1-1~ubuntu.24.04~noble|
";
        let rootless_res = parse_linux_probe_output(rootless, ResolvedTarget::Unix, true);
        assert_eq!(rootless_res.package_flavor, EnginePackageFlavor::Rootless);
        assert_eq!(rootless_res.capability, EngineUpgradeCapability::Automatic);

        let desktop = probe_windows_target("Docker Desktop");
        assert_eq!(
            desktop.package_manager,
            EnginePackageManager::DockerDesktop
        );
        assert_eq!(desktop.capability, EngineUpgradeCapability::ManagedExternally);
    }
}
