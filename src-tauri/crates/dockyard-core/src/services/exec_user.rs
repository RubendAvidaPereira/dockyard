use bollard::query_parameters::InspectContainerOptions;

use crate::infrastructure::docker_client::DockerClientManager;

pub const FALLBACK_NON_ROOT_USER: &str = "65534:65534";

/// Returns `true` if a Docker `--user` specification refers to root (UID 0)
/// or has an empty user component (e.g. `:1000`), which Docker treats as UID 0.
/// An empty/whitespace-only string returns `false` (unspecified).
pub fn is_root_user_spec(user: &str) -> bool {
    let trimmed = user.trim();
    if trimmed.is_empty() {
        return false;
    }
    let user_part = trimmed.split(':').next().unwrap_or("").trim();
    if user_part.is_empty() {
        return true;
    }
    if user_part.eq_ignore_ascii_case("root") {
        return true;
    }
    user_part.parse::<i64>().is_ok_and(|uid| uid == 0)
}

/// Resolves a non-root user for container terminal exec:
/// 1. If `requested_user` is non-empty, reject root specs or return it as-is.
/// 2. Otherwise, if `container_config_user` is non-empty and non-root, use it.
/// 3. Otherwise, fall back to `65534:65534` (nobody).
pub fn resolve_non_root_user_from_config(
    requested_user: Option<&str>,
    container_config_user: Option<&str>,
) -> Result<String, String> {
    if let Some(req) = requested_user.map(str::trim).filter(|s| !s.is_empty()) {
        if is_root_user_spec(req) {
            return Err(
                "Refusing to open container terminal as root user (UID 0). Specify a non-root user or leave blank to use a non-root default."
                    .to_string(),
            );
        }
        return Ok(req.to_string());
    }

    if let Some(cfg) = container_config_user
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        if !is_root_user_spec(cfg) {
            return Ok(cfg.to_string());
        }
    }

    Ok(FALLBACK_NON_ROOT_USER.to_string())
}

pub async fn inspect_container_user(
    mgr: &DockerClientManager,
    container_id_or_name: &str,
) -> Option<String> {
    let docker = mgr.get_client().await.ok()?;
    let info = docker
        .inspect_container(container_id_or_name, None::<InspectContainerOptions>)
        .await
        .ok()?;
    info.config
        .and_then(|c| c.user)
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
}

pub async fn resolve_non_root_exec_user(
    mgr: &DockerClientManager,
    container_id_or_name: &str,
    requested_user: Option<&str>,
) -> Result<String, String> {
    if let Some(req) = requested_user.map(str::trim).filter(|s| !s.is_empty()) {
        return resolve_non_root_user_from_config(Some(req), None);
    }
    let cfg_user = inspect_container_user(mgr, container_id_or_name).await;
    resolve_non_root_user_from_config(None, cfg_user.as_deref())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_root_user_specs() {
        for spec in [
            "root",
            "ROOT",
            "Root",
            " root ",
            "root:1000",
            "root:root",
            "0",
            "00",
            "+0",
            "-0",
            "0:0",
            "0:1000",
            ":1000",
            ":",
        ] {
            assert!(is_root_user_spec(spec), "expected root for {spec:?}");
        }
    }

    #[test]
    fn allows_non_root_and_empty_specs() {
        for spec in [
            "",
            "   ",
            "1000",
            "1000:0",
            "1000:1000",
            "node",
            "nobody",
            "65534:65534",
            "rooter",
            "nonroot:1000",
        ] {
            assert!(!is_root_user_spec(spec), "expected non-root for {spec:?}");
        }
    }

    #[test]
    fn resolves_requested_non_root_user_over_config() {
        assert_eq!(
            resolve_non_root_user_from_config(Some(" 1001:1001 "), Some("node")).unwrap(),
            "1001:1001"
        );
    }

    #[test]
    fn rejects_explicit_root_request() {
        assert!(resolve_non_root_user_from_config(Some("root"), Some("node")).is_err());
        assert!(resolve_non_root_user_from_config(Some("0"), None).is_err());
        assert!(resolve_non_root_user_from_config(Some("0:1000"), None).is_err());
        assert!(resolve_non_root_user_from_config(Some(":1000"), None).is_err());
    }

    #[test]
    fn uses_container_non_root_config_user_when_request_empty() {
        assert_eq!(
            resolve_non_root_user_from_config(None, Some("node")).unwrap(),
            "node"
        );
        assert_eq!(
            resolve_non_root_user_from_config(Some("   "), Some("1000:1000")).unwrap(),
            "1000:1000"
        );
    }

    #[test]
    fn falls_back_to_nobody_when_config_missing_or_root() {
        assert_eq!(
            resolve_non_root_user_from_config(None, None).unwrap(),
            FALLBACK_NON_ROOT_USER
        );
        assert_eq!(
            resolve_non_root_user_from_config(None, Some("")).unwrap(),
            FALLBACK_NON_ROOT_USER
        );
        assert_eq!(
            resolve_non_root_user_from_config(None, Some("root")).unwrap(),
            FALLBACK_NON_ROOT_USER
        );
        assert_eq!(
            resolve_non_root_user_from_config(None, Some("0:0")).unwrap(),
            FALLBACK_NON_ROOT_USER
        );
    }
}
