use bollard::container::LogOutput;
use bollard::query_parameters::LogsOptions;
use futures_util::StreamExt;
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use tokio::sync::{Mutex, Semaphore};
use tokio::task::JoinHandle;
use tokio::time::{Duration, interval, timeout};
use uuid::Uuid;

use crate::infrastructure::docker_client::DockerClientManager;
use crate::services::containers::list_containers;
use dockyard_domain::{
    ContainerLogStats, ContainerState, ContainerSummary, LogContainerError, LogEntry,
    LogErrorGroup, LogLevel, LogQueryRequest, LogQueryResponse, LogSearchMatch, LogSearchRequest,
    LogSearchResponse, LogSummaryRequest, LogSummaryResponse, LogSummaryTotals, MultiLogBatchEvent,
    MultiLogStartRequest, MultiLogStatusEvent, MultiLogUpdateRequest, ScannedLogContainer,
    TimeSpec,
};

const MAX_CONCURRENT_LOG_FETCHES: usize = 6;
const MAX_CONCURRENT_ATTACHES: usize = 8;
const DEFAULT_TAIL_WITH_SINCE: usize = 2000;
const MAX_LINES_PER_CONTAINER_FETCH: usize = 10_000;
const MAX_BYTES_PER_CONTAINER_FETCH: usize = 8 * 1024 * 1024;
const PER_CONTAINER_FETCH_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PENDING_LOG_ENTRIES: usize = 20_000;

fn effective_tail(tail_per_container: Option<usize>, has_since: bool) -> usize {
    match tail_per_container {
        Some(t) => t.min(MAX_LINES_PER_CONTAINER_FETCH),
        None if has_since => DEFAULT_TAIL_WITH_SINCE,
        None => 300,
    }
}

fn ansi_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"[\x1b\x9b][\[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><~]")
            .unwrap()
    })
}

fn docker_ts_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2}))\s?(.*)$")
            .unwrap()
    })
}

pub fn strip_ansi(input: &str) -> String {
    ansi_re().replace_all(input, "").into_owned()
}

pub fn parse_time_spec(input: Option<&TimeSpec>, now_secs: Option<i64>) -> Result<Option<i64>, String> {
    let Some(spec) = input else {
        return Ok(None);
    };
    let now = now_secs.unwrap_or_else(|| chrono::Utc::now().timestamp());

    match spec {
        TimeSpec::Number(n) => {
            if !n.is_finite() || *n < 0.0 {
                return Err(format!("Invalid numeric timestamp: {n}"));
            }
            let secs = if *n > 1e12 {
                (*n / 1000.0).floor() as i64
            } else {
                n.floor() as i64
            };
            Ok(Some(secs))
        }
        TimeSpec::String(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            if trimmed.chars().all(|c| c.is_ascii_digit()) {
                let num = trimmed
                    .parse::<i64>()
                    .map_err(|e| format!("Invalid numeric timestamp: {e}"))?;
                return Ok(Some(if num > 1_000_000_000_000 {
                    num / 1000
                } else {
                    num
                }));
            }
            static REL_RE: OnceLock<Regex> = OnceLock::new();
            let rel_re = REL_RE.get_or_init(|| Regex::new(r"(?i)^(\d+)(s|m|h|d)$").unwrap());
            if let Some(caps) = rel_re.captures(trimmed) {
                let val = caps[1].parse::<i64>().unwrap_or(0);
                let mult = match caps[2].to_lowercase().as_str() {
                    "s" => 1,
                    "m" => 60,
                    "h" => 3600,
                    "d" => 86400,
                    _ => 1,
                };
                return Ok(Some((now - val * mult).max(0)));
            }
            let dt = chrono::DateTime::parse_from_rfc3339(trimmed).map_err(|_| {
                format!(
                    "Invalid time specification \"{raw}\". Use relative duration (e.g. \"15m\", \"2h\", \"1d\"), ISO-8601 timestamp, or Unix seconds."
                )
            })?;
            Ok(Some(dt.timestamp().max(0)))
        }
    }
}

pub fn parse_docker_timestamp_line(raw_line: &str) -> (Option<String>, Option<i64>, String) {
    let Some(caps) = docker_ts_re().captures(raw_line) else {
        return (None, None, raw_line.to_string());
    };
    let ts_raw = &caps[1];
    let msg = caps.get(2).map(|m| m.as_str()).unwrap_or("").to_string();
    let Ok(dt) = chrono::DateTime::parse_from_rfc3339(ts_raw) else {
        return (None, None, raw_line.to_string());
    };
    let utc = dt.with_timezone(&chrono::Utc);
    (
        Some(utc.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)),
        Some(utc.timestamp_millis()),
        msg,
    )
}

fn map_level_val(val: &serde_json::Value) -> Option<LogLevel> {
    if let Some(n) = val.as_f64() {
        return Some(if n >= 50.0 {
            LogLevel::Error
        } else if n >= 40.0 {
            LogLevel::Warn
        } else if n >= 30.0 {
            LogLevel::Info
        } else {
            LogLevel::Debug
        });
    }
    let s = val.as_str()?.trim().to_lowercase();
    match s.as_str() {
        "fatal" | "ftl" | "critical" | "crit" | "panic" | "error" | "err" | "fail" | "failure" => {
            Some(LogLevel::Error)
        }
        "warn" | "warning" | "wrn" => Some(LogLevel::Warn),
        "info" | "information" | "inf" | "notice" => Some(LogLevel::Info),
        "debug" | "dbg" | "dbug" | "trace" | "trce" | "verbose" | "vrb" => Some(LogLevel::Debug),
        _ => None,
    }
}

pub fn detect_log_level(plain_text: &str, prev_level: Option<LogLevel>) -> (LogLevel, bool) {
    let trimmed = plain_text.trim();
    if trimmed.is_empty() {
        return (LogLevel::Unknown, false);
    }

    let mut is_json = false;
    if trimmed.starts_with('{') && trimmed.ends_with('}') {
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str::<serde_json::Value>(trimmed)
        {
            is_json = true;
            let candidate = map
                .iter()
                .find(|(k, _)| {
                    matches!(
                        k.to_ascii_lowercase().as_str(),
                        "level" | "lvl" | "@l" | "severity" | "severitytext" | "loglevel" | "log_level"
                    )
                })
                .map(|(_, v)| v)
                .or_else(|| map.get("log").and_then(|l| l.get("level")));
            if let Some(lvl) = candidate.and_then(map_level_val) {
                return (lvl, true);
            }
            let has_error_field = map.iter().any(|(k, v)| {
                matches!(
                    k.to_ascii_lowercase().as_str(),
                    "error" | "err" | "exception" | "@x"
                ) && match v {
                    serde_json::Value::Null => false,
                    serde_json::Value::String(s) => !s.trim().is_empty(),
                    serde_json::Value::Bool(b) => *b,
                    serde_json::Value::Object(o) => !o.is_empty(),
                    serde_json::Value::Array(a) => !a.is_empty(),
                    _ => true,
                }
            });
            if has_error_field {
                return (LogLevel::Error, true);
            }
        }
    }

    static ERR_RE: OnceLock<Regex> = OnceLock::new();
    let err_re = ERR_RE.get_or_init(|| {
        Regex::new(r#"(?i)\b(FATAL|FTL|CRITICAL|CRIT|PANIC|ERROR|ERR|EXCEPTION|TRACEBACK|UNHANDLED)\b|(?:^|\s|\[)fail(?::|\])|^Traceback \(most recent call last\):|"\s+5\d{2}\s+\d+"#).unwrap()
    });
    if err_re.is_match(trimmed) {
        return (LogLevel::Error, is_json);
    }

    static WARN_RE: OnceLock<Regex> = OnceLock::new();
    let warn_re =
        WARN_RE.get_or_init(|| Regex::new(r"(?i)\b(WARN|WARNING|WRN|DEPRECATED)\b").unwrap());
    if warn_re.is_match(trimmed) {
        return (LogLevel::Warn, is_json);
    }

    static DBG_RE: OnceLock<Regex> = OnceLock::new();
    let dbg_re =
        DBG_RE.get_or_init(|| Regex::new(r"(?i)\b(DEBUG|DBG|DBUG|TRACE|TRCE|VERBOSE)\b").unwrap());
    if dbg_re.is_match(trimmed) {
        return (LogLevel::Debug, is_json);
    }

    static INFO_RE: OnceLock<Regex> = OnceLock::new();
    let info_re = INFO_RE.get_or_init(|| Regex::new(r"(?i)\b(INFO|INF|NOTICE)\b").unwrap());
    if info_re.is_match(trimmed) {
        return (LogLevel::Info, is_json);
    }

    if matches!(prev_level, Some(LogLevel::Error | LogLevel::Warn)) {
        static CONT_RE: OnceLock<Regex> = OnceLock::new();
        let cont_re = CONT_RE.get_or_init(|| {
            Regex::new(r#"^\s+(at\s+|File\s+"|\.\.\.\s+\d+\s+more)|(?i)^Caused by:"#).unwrap()
        });
        if cont_re.is_match(plain_text) {
            return (prev_level.unwrap(), is_json);
        }
    }

    (LogLevel::Unknown, is_json)
}

pub fn build_log_entry(
    c: &ContainerSummary,
    stream: &str,
    raw_line: &str,
    id: String,
    prev_level: Option<LogLevel>,
) -> LogEntry {
    let (timestamp, timestamp_ms, message) = parse_docker_timestamp_line(raw_line);
    let plain_text = strip_ansi(&message);
    let (level, is_json) = detect_log_level(&plain_text, prev_level);
    LogEntry {
        id,
        container_id: c.id.clone(),
        short_id: c.short_id.clone(),
        container_name: c.name.clone(),
        compose_project: c.compose_project.clone(),
        compose_service: c.compose_service.clone(),
        stream: stream.to_string(),
        timestamp,
        timestamp_ms,
        message,
        plain_text,
        level,
        is_json: Some(is_json),
    }
}

pub fn normalize_error_signature(plain_text: &str) -> String {
    let mut s = plain_text.trim().to_string();
    static TS_PREFIX: OnceLock<Regex> = OnceLock::new();
    let ts_re = TS_PREFIX.get_or_init(|| {
        Regex::new(r"^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?\s*").unwrap()
    });
    s = ts_re.replace(&s, "").into_owned();

    static UUID_RE: OnceLock<Regex> = OnceLock::new();
    s = UUID_RE
        .get_or_init(|| Regex::new(r"(?i)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}").unwrap())
        .replace_all(&s, "<UUID>")
        .into_owned();

    static IP_RE: OnceLock<Regex> = OnceLock::new();
    s = IP_RE
        .get_or_init(|| Regex::new(r"\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b").unwrap())
        .replace_all(&s, "<IP>")
        .into_owned();

    static HEX_RE: OnceLock<Regex> = OnceLock::new();
    s = HEX_RE
        .get_or_init(|| Regex::new(r"(?i)\b(?:0x[0-9a-f]+|[0-9a-f]{12,})\b").unwrap())
        .replace_all(&s, "<HEX>")
        .into_owned();

    static NUM_RE: OnceLock<Regex> = OnceLock::new();
    s = NUM_RE
        .get_or_init(|| Regex::new(r"\b\d+(?:\.\d+)?\b").unwrap())
        .replace_all(&s, "<NUM>")
        .into_owned();

    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(180).collect()
}

enum Matcher {
    Regex(Regex),
    Exact(String),
    Lower(String),
}

impl Matcher {
    fn compile(pattern: Option<&str>, is_regex: bool, case_sensitive: bool) -> Result<Option<Self>, String> {
        let Some(raw) = pattern.map(str::trim).filter(|s| !s.is_empty()) else {
            return Ok(None);
        };
        if is_regex {
            let pat = if case_sensitive {
                raw.to_string()
            } else {
                format!("(?i){raw}")
            };
            let re = Regex::new(&pat).map_err(|e| format!("Invalid regular expression \"{raw}\": {e}"))?;
            Ok(Some(Self::Regex(re)))
        } else if case_sensitive {
            Ok(Some(Self::Exact(raw.to_string())))
        } else {
            Ok(Some(Self::Lower(raw.to_lowercase())))
        }
    }

    fn matches(&self, text: &str) -> bool {
        match self {
            Self::Regex(re) => re.is_match(text),
            Self::Exact(needle) => text.contains(needle),
            Self::Lower(needle) => text.to_lowercase().contains(needle),
        }
    }
}

fn to_scanned(c: &ContainerSummary) -> ScannedLogContainer {
    ScannedLogContainer {
        id: c.id.clone(),
        short_id: c.short_id.clone(),
        name: c.name.clone(),
        state: c.state,
        compose_project: c.compose_project.clone(),
    }
}

async fn resolve_target_containers(
    mgr: &DockerClientManager,
    container_ids: Option<&[String]>,
    stack: Option<&str>,
    running_only: Option<bool>,
) -> Result<(Vec<ContainerSummary>, Vec<LogContainerError>), String> {
    let all = list_containers(mgr, false).await?;
    let mut unresolved = Vec::new();

    if let Some(ids) = container_ids.filter(|v| !v.is_empty()) {
        let mut matched = Vec::new();
        let mut seen = HashSet::new();
        for raw in ids {
            let needle = raw.trim().trim_start_matches('/');
            if needle.is_empty() {
                continue;
            }
            let found = all
                .iter()
                .find(|c| c.id == needle || c.short_id == needle || c.name == needle)
                .or_else(|| all.iter().find(|c| c.id.starts_with(needle)));
            if let Some(c) = found {
                if seen.insert(c.id.clone()) {
                    matched.push(c.clone());
                }
            } else {
                unresolved.push(LogContainerError {
                    container_id: needle.to_string(),
                    container_name: None,
                    error: format!("Container \"{needle}\" not found"),
                });
            }
        }
        return Ok((matched, unresolved));
    }

    if let Some(st) = stack.map(str::trim).filter(|s| !s.is_empty()) {
        let exact: Vec<ContainerSummary> = all
            .iter()
            .filter(|c| c.compose_project.as_deref() == Some(st))
            .cloned()
            .collect();
        let list = if exact.is_empty() {
            all.into_iter()
                .filter(|c| {
                    c.compose_project
                        .as_deref()
                        .map(|p| p.eq_ignore_ascii_case(st))
                        .unwrap_or(false)
                })
                .collect()
        } else {
            exact
        };
        let filtered = if running_only == Some(true) {
            list.into_iter()
                .filter(|c| c.state == ContainerState::Running)
                .collect()
        } else {
            list
        };
        return Ok((filtered, unresolved));
    }

    let only_running = running_only != Some(false);
    let targets = if only_running {
        all.into_iter()
            .filter(|c| c.state == ContainerState::Running)
            .collect()
    } else {
        all
    };
    Ok((targets, unresolved))
}

async fn fetch_container_log_entries(
    mgr: &DockerClientManager,
    summary: &ContainerSummary,
    tail: Option<usize>,
    since: Option<i64>,
    until: Option<i64>,
) -> Result<Vec<LogEntry>, String> {
    let docker = mgr.get_client().await?;
    let tail_str = tail
        .map(|t| t.min(MAX_LINES_PER_CONTAINER_FETCH).to_string())
        .unwrap_or_else(|| DEFAULT_TAIL_WITH_SINCE.to_string());

    let mut stream = docker.logs(
        &summary.id,
        Some(LogsOptions {
            follow: false,
            stdout: true,
            stderr: true,
            timestamps: true,
            tail: tail_str,
            since: since.unwrap_or(0) as i32,
            until: until.unwrap_or(0) as i32,
        }),
    );

    let mut entries = Vec::new();
    let mut seq = 0usize;
    let mut total_bytes = 0usize;
    let mut prev_level: Option<LogLevel> = None;

    let read_res = timeout(PER_CONTAINER_FETCH_TIMEOUT, async {
        while let Some(item) = stream.next().await {
            let output = item.map_err(|e| e.to_string())?;
            let (kind, bytes) = match output {
                LogOutput::StdOut { message } => ("stdout", message),
                LogOutput::StdErr { message } => ("stderr", message),
                LogOutput::Console { message } => ("tty", message),
                LogOutput::StdIn { message } => ("stdout", message),
            };
            total_bytes += bytes.len();
            let text = String::from_utf8_lossy(&bytes);
            for line in text.lines() {
                if line.is_empty() {
                    continue;
                }
                seq += 1;
                let entry = build_log_entry(
                    summary,
                    kind,
                    line,
                    format!("{}-{seq}", summary.short_id),
                    prev_level,
                );
                prev_level = Some(entry.level);
                entries.push(entry);
                if entries.len() >= MAX_LINES_PER_CONTAINER_FETCH {
                    return Ok::<(), String>(());
                }
            }
            if total_bytes >= MAX_BYTES_PER_CONTAINER_FETCH {
                return Ok::<(), String>(());
            }
        }
        Ok::<(), String>(())
    })
    .await;

    match read_res {
        Ok(Ok(())) => Ok(entries),
        Ok(Err(e)) => Err(e),
        Err(_) => {
            if entries.is_empty() {
                Err("Timed out fetching container logs".to_string())
            } else {
                Ok(entries)
            }
        }
    }
}

async fn fetch_logs_across_targets(
    mgr: &DockerClientManager,
    container_ids: Option<&[String]>,
    stack: Option<&str>,
    running_only: Option<bool>,
    since: Option<&TimeSpec>,
    until: Option<&TimeSpec>,
    tail_per_container: Option<usize>,
) -> Result<(Vec<ContainerSummary>, HashMap<String, Vec<LogEntry>>, Vec<LogContainerError>), String> {
    let since_sec = parse_time_spec(since, None)?;
    let until_sec = parse_time_spec(until, None)?;
    let tail = Some(effective_tail(tail_per_container, since_sec.is_some()));

    let (targets, mut errors) = resolve_target_containers(mgr, container_ids, stack, running_only).await?;
    let mut entries_by_container = HashMap::new();

    let sem = Arc::new(tokio::sync::Semaphore::new(MAX_CONCURRENT_LOG_FETCHES));
    let mut handles = Vec::new();
    for target in targets.clone() {
        let mgr_c = mgr.clone();
        let sem_c = sem.clone();
        handles.push(tokio::spawn(async move {
            let _permit = sem_c.acquire().await;
            let res = fetch_container_log_entries(&mgr_c, &target, tail, since_sec, until_sec).await;
            (target, res)
        }));
    }

    for h in handles {
        if let Ok((target, res)) = h.await {
            match res {
                Ok(entries) => {
                    entries_by_container.insert(target.id, entries);
                }
                Err(err) => {
                    errors.push(LogContainerError {
                        container_id: target.id.clone(),
                        container_name: Some(target.name),
                        error: err,
                    });
                    entries_by_container.insert(target.id, Vec::new());
                }
            }
        }
    }

    Ok((targets, entries_by_container, errors))
}

pub async fn query_container_logs(
    mgr: &DockerClientManager,
    req: LogQueryRequest,
) -> Result<LogQueryResponse, String> {
    let (targets, entries_by_container, errors) = fetch_logs_across_targets(
        mgr,
        req.container_ids.as_deref(),
        req.stack.as_deref(),
        req.running_only,
        req.since.as_ref(),
        req.until.as_ref(),
        req.tail_per_container.or(Some(100)),
    )
    .await?;

    let level_set: Option<HashSet<LogLevel>> = req
        .levels
        .filter(|v| !v.is_empty())
        .map(|v| v.into_iter().collect());

    let mut merged: Vec<LogEntry> = Vec::new();
    for list in entries_by_container.into_values() {
        for entry in list {
            if let Some(ref st) = req.stream {
                if st != "all" && entry.stream != *st {
                    continue;
                }
            }
            if let Some(ref set) = level_set {
                if !set.contains(&entry.level) {
                    continue;
                }
            }
            merged.push(entry);
        }
    }

    merged.sort_by(|a, b| {
        a.timestamp_ms
            .unwrap_or(0)
            .cmp(&b.timestamp_ms.unwrap_or(0))
            .then_with(|| a.id.cmp(&b.id))
    });
    if req.sort.as_deref() == Some("desc") {
        merged.reverse();
    }

    let max_lines = req.max_lines.unwrap_or(500).max(1);
    let total_matched = merged.len();
    let truncated = total_matched > max_lines;
    if truncated {
        merged.truncate(max_lines);
    }

    Ok(LogQueryResponse {
        entries: merged,
        scanned_containers: targets.iter().map(to_scanned).collect(),
        total_matched,
        truncated,
        errors,
    })
}

pub async fn search_container_logs(
    mgr: &DockerClientManager,
    req: LogSearchRequest,
) -> Result<LogSearchResponse, String> {
    let case_sensitive = req.case_sensitive.unwrap_or(false);
    let include = Matcher::compile(
        req.query.as_deref(),
        req.regex.unwrap_or(false),
        case_sensitive,
    )?;
    let exclude = Matcher::compile(
        req.exclude.as_deref(),
        req.exclude_regex.unwrap_or(false),
        case_sensitive,
    )?;

    let tail = req
        .tail_per_container
        .or_else(|| if req.since.is_some() { None } else { Some(500) });

    let (targets, entries_by_container, errors) = fetch_logs_across_targets(
        mgr,
        req.container_ids.as_deref(),
        req.stack.as_deref(),
        req.running_only,
        req.since.as_ref(),
        req.until.as_ref(),
        tail,
    )
    .await?;

    let level_set: Option<HashSet<LogLevel>> = req
        .levels
        .filter(|v| !v.is_empty())
        .map(|v| v.into_iter().collect());
    let context_lines = req.context_lines.unwrap_or(0).min(10);
    let max_matches = req.max_matches.or(req.max_lines).unwrap_or(500).max(1);

    let mut all_matches: Vec<LogSearchMatch> = Vec::new();
    let mut counts_by_container: HashMap<String, usize> = HashMap::new();
    let mut total_scanned_lines = 0usize;

    for container_entries in entries_by_container.values() {
        total_scanned_lines += container_entries.len();
        for (i, entry) in container_entries.iter().enumerate() {
            if let Some(ref st) = req.stream {
                if st != "all" && entry.stream != *st {
                    continue;
                }
            }
            if let Some(ref set) = level_set {
                if !set.contains(&entry.level) {
                    continue;
                }
            }
            if let Some(ref ex) = exclude {
                if ex.matches(&entry.plain_text) {
                    continue;
                }
            }
            if let Some(ref inc) = include {
                if !inc.matches(&entry.plain_text) {
                    continue;
                }
            }

            let before = if context_lines > 0 {
                container_entries[i.saturating_sub(context_lines)..i].to_vec()
            } else {
                Vec::new()
            };
            let after = if context_lines > 0 {
                let end = (i + 1 + context_lines).min(container_entries.len());
                container_entries[i + 1..end].to_vec()
            } else {
                Vec::new()
            };

            *counts_by_container
                .entry(entry.container_id.clone())
                .or_insert(0) += 1;
            all_matches.push(LogSearchMatch {
                entry: entry.clone(),
                before,
                after,
            });
        }
    }

    all_matches.sort_by(|a, b| {
        a.entry
            .timestamp_ms
            .unwrap_or(0)
            .cmp(&b.entry.timestamp_ms.unwrap_or(0))
            .then_with(|| a.entry.id.cmp(&b.entry.id))
    });
    if req.sort.as_deref() == Some("desc") {
        all_matches.reverse();
    }

    let total_matches = all_matches.len();
    let truncated = total_matches > max_matches;
    if truncated {
        all_matches.truncate(max_matches);
    }

    Ok(LogSearchResponse {
        matches: all_matches,
        scanned_containers: targets.iter().map(to_scanned).collect(),
        counts_by_container,
        total_scanned_lines,
        total_matches,
        truncated,
        errors,
    })
}

fn empty_level_map() -> HashMap<String, usize> {
    let mut m = HashMap::new();
    for k in ["error", "warn", "info", "debug", "unknown"] {
        m.insert(k.to_string(), 0);
    }
    m
}

fn level_key(lvl: LogLevel) -> &'static str {
    match lvl {
        LogLevel::Error => "error",
        LogLevel::Warn => "warn",
        LogLevel::Info => "info",
        LogLevel::Debug => "debug",
        LogLevel::Unknown => "unknown",
    }
}

pub async fn summarize_container_logs(
    mgr: &DockerClientManager,
    req: LogSummaryRequest,
) -> Result<LogSummaryResponse, String> {
    let default_since = if req.since.is_none() && req.tail_per_container.is_none() {
        Some(TimeSpec::String("1h".to_string()))
    } else {
        None
    };
    let since_ref = req.since.as_ref().or(default_since.as_ref());
    let (targets, entries_by_container, errors) = fetch_logs_across_targets(
        mgr,
        req.container_ids.as_deref(),
        req.stack.as_deref(),
        req.running_only,
        since_ref,
        req.until.as_ref(),
        req.tail_per_container.or(Some(500)),
    )
    .await?;

    let include_warnings = req.include_warnings.unwrap_or(true);
    let max_groups = req.max_groups.unwrap_or(25).max(1);
    let max_recent_errors = req.max_recent_errors.unwrap_or(30).max(1);

    let mut total_lines = 0usize;
    let mut total_stdout = 0usize;
    let mut total_stderr = 0usize;
    let mut total_levels = empty_level_map();
    let mut container_stats = Vec::new();
    let mut recent_errors: Vec<LogEntry> = Vec::new();

    struct GroupAcc {
        signature: String,
        level: String,
        count: usize,
        containers: HashSet<String>,
        first_ms: Option<i64>,
        last_ms: Option<i64>,
        first_seen: Option<String>,
        last_seen: Option<String>,
        sample: LogEntry,
    }
    let mut groups: HashMap<String, GroupAcc> = HashMap::new();

    for c in &targets {
        let entries = entries_by_container.get(&c.id).map(Vec::as_slice).unwrap_or(&[]);
        let mut levels = empty_level_map();
        let mut stdout_lines = 0usize;
        let mut stderr_lines = 0usize;
        let mut first_log_at = None;
        let mut last_log_at = None;

        for entry in entries {
            total_lines += 1;
            if entry.stream == "stderr" {
                stderr_lines += 1;
                total_stderr += 1;
            } else {
                stdout_lines += 1;
                total_stdout += 1;
            }
            let lk = level_key(entry.level);
            *levels.entry(lk.to_string()).or_insert(0) += 1;
            *total_levels.entry(lk.to_string()).or_insert(0) += 1;

            if let Some(ref ts) = entry.timestamp {
                if first_log_at.is_none() {
                    first_log_at = Some(ts.clone());
                }
                last_log_at = Some(ts.clone());
            }

            let is_error = entry.level == LogLevel::Error
                || (entry.stream == "stderr" && entry.level == LogLevel::Unknown);
            let is_warn = entry.level == LogLevel::Warn;
            if is_error || (include_warnings && is_warn) {
                let gl = if is_error { "error" } else { "warn" };
                recent_errors.push(entry.clone());
                let sig = normalize_error_signature(&entry.plain_text);
                if !sig.is_empty() {
                    let key = format!("{gl}:{sig}");
                    groups
                        .entry(key)
                        .and_modify(|g| {
                            g.count += 1;
                            g.containers.insert(c.name.clone());
                            if let Some(ms) = entry.timestamp_ms {
                                if g.first_ms.map(|f| ms < f).unwrap_or(true) {
                                    g.first_ms = Some(ms);
                                    g.first_seen = entry.timestamp.clone();
                                }
                                if g.last_ms.map(|l| ms > l).unwrap_or(true) {
                                    g.last_ms = Some(ms);
                                    g.last_seen = entry.timestamp.clone();
                                }
                            }
                        })
                        .or_insert_with(|| {
                            let mut cs = HashSet::new();
                            cs.insert(c.name.clone());
                            GroupAcc {
                                signature: sig,
                                level: gl.to_string(),
                                count: 1,
                                containers: cs,
                                first_ms: entry.timestamp_ms,
                                last_ms: entry.timestamp_ms,
                                first_seen: entry.timestamp.clone(),
                                last_seen: entry.timestamp.clone(),
                                sample: entry.clone(),
                            }
                        });
                }
            }
        }

        container_stats.push(ContainerLogStats {
            container_id: c.id.clone(),
            short_id: c.short_id.clone(),
            container_name: c.name.clone(),
            state: c.state,
            compose_project: c.compose_project.clone(),
            total_lines: entries.len(),
            stdout_lines,
            stderr_lines,
            levels,
            first_log_at,
            last_log_at,
        });
    }

    let mut error_groups: Vec<LogErrorGroup> = groups
        .into_values()
        .map(|g| LogErrorGroup {
            signature: g.signature,
            level: g.level,
            count: g.count,
            containers: g.containers.into_iter().collect(),
            first_seen: g.first_seen,
            last_seen: g.last_seen,
            sample: g.sample,
        })
        .collect();
    error_groups.sort_by(|a, b| {
        let a_err = a.level == "error";
        let b_err = b.level == "error";
        b_err.cmp(&a_err).then_with(|| b.count.cmp(&a.count))
    });
    error_groups.truncate(max_groups);

    recent_errors.sort_by(|a, b| {
        a.timestamp_ms
            .unwrap_or(0)
            .cmp(&b.timestamp_ms.unwrap_or(0))
            .then_with(|| a.id.cmp(&b.id))
    });
    let start_idx = recent_errors.len().saturating_sub(max_recent_errors);
    let mut recent_out = recent_errors.split_off(start_idx);
    recent_out.reverse();

    Ok(LogSummaryResponse {
        containers: container_stats,
        totals: LogSummaryTotals {
            lines: total_lines,
            stdout: total_stdout,
            stderr: total_stderr,
            levels: total_levels,
        },
        error_groups,
        recent_errors: recent_out,
        errors,
    })
}

struct MultiSessionInner {
    stopped: bool,
    auto_attach_running: bool,
    tail: usize,
    since: Option<i64>,
    desired_ids: HashSet<String>,
    attach_seq: Arc<AtomicU64>,
    streams: HashMap<String, JoinHandle<()>>,
    pending_entries: Vec<LogEntry>,
    pending_statuses: Vec<MultiLogStatusEvent>,
    flush_task: JoinHandle<()>,
    event_task: Option<JoinHandle<()>>,
}

#[derive(Clone, Default)]
pub struct MultiLogRegistry {
    sessions: Arc<Mutex<HashMap<String, Arc<Mutex<MultiSessionInner>>>>>,
}

impl MultiLogRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub async fn start_session<F>(
        &self,
        mgr: &DockerClientManager,
        req: MultiLogStartRequest,
        emit: F,
    ) -> Result<String, String>
    where
        F: Fn(MultiLogBatchEvent) + Send + Sync + 'static,
    {
        let session_id = req
            .session_id
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| Uuid::new_v4().to_string());
        let since = parse_time_spec(req.since.as_ref(), None)?;
        let desired_ids: HashSet<String> = req.container_ids.iter().cloned().collect();
        let emit_arc = Arc::new(emit);

        let inner = Arc::new(Mutex::new(MultiSessionInner {
            stopped: false,
            auto_attach_running: req.auto_attach_running.unwrap_or(false),
            tail: req.tail.unwrap_or(150),
            since,
            desired_ids,
            attach_seq: Arc::new(AtomicU64::new(1)),
            streams: HashMap::new(),
            pending_entries: Vec::new(),
            pending_statuses: Vec::new(),
            flush_task: tokio::spawn(async {}),
            event_task: None,
        }));

        let sid_flush = session_id.clone();
        let inner_flush = inner.clone();
        let emit_flush = emit_arc.clone();
        let flush_task = tokio::spawn(async move {
            let mut ticker = interval(Duration::from_millis(30));
            loop {
                ticker.tick().await;
                let batch = {
                    let mut guard = inner_flush.lock().await;
                    if guard.stopped {
                        break;
                    }
                    if guard.pending_entries.is_empty() && guard.pending_statuses.is_empty() {
                        None
                    } else {
                        let entries = std::mem::take(&mut guard.pending_entries);
                        let statuses = if guard.pending_statuses.is_empty() {
                            None
                        } else {
                            Some(std::mem::take(&mut guard.pending_statuses))
                        };
                        Some(MultiLogBatchEvent {
                            session_id: sid_flush.clone(),
                            entries,
                            statuses,
                        })
                    }
                };
                if let Some(b) = batch {
                    (emit_flush)(b);
                }
            }
        });

        {
            let mut guard = inner.lock().await;
            guard.flush_task = flush_task;
            if guard.auto_attach_running {
                guard.event_task = Some(Self::spawn_auto_attach(mgr.clone(), inner.clone()));
            }
        }

        self.sessions.lock().await.insert(session_id.clone(), inner.clone());
        let mgr_c = mgr.clone();
        let inner_c = inner;
        let ids_c = req.container_ids;
        tokio::spawn(async move {
            Self::sync_containers(&mgr_c, &inner_c, &ids_c).await;
        });
        Ok(session_id)
    }

    pub async fn update_session(
        &self,
        mgr: &DockerClientManager,
        req: MultiLogUpdateRequest,
    ) {
        let Some(inner) = self.sessions.lock().await.get(&req.session_id).cloned() else {
            return;
        };
        {
            let mut guard = inner.lock().await;
            if guard.stopped {
                return;
            }
            if let Some(t) = req.tail {
                guard.tail = t;
            }
            let next_auto = req.auto_attach_running.unwrap_or(false);
            if next_auto != guard.auto_attach_running {
                guard.auto_attach_running = next_auto;
                if next_auto {
                    guard.event_task = Some(Self::spawn_auto_attach(mgr.clone(), inner.clone()));
                } else if let Some(h) = guard.event_task.take() {
                    h.abort();
                }
            }
        }
        Self::sync_containers(mgr, &inner, &req.container_ids).await;
    }

    pub async fn stop_session(&self, session_id: &str) {
        if let Some(inner) = self.sessions.lock().await.remove(session_id) {
            let mut guard = inner.lock().await;
            guard.stopped = true;
            guard.desired_ids.clear();
            guard.flush_task.abort();
            if let Some(h) = guard.event_task.take() {
                h.abort();
            }
            for (_, h) in guard.streams.drain() {
                h.abort();
            }
        }
    }

    pub async fn stop_all(&self) {
        let keys: Vec<String> = self.sessions.lock().await.keys().cloned().collect();
        for k in keys {
            self.stop_session(&k).await;
        }
    }

    fn spawn_auto_attach(
        mgr: DockerClientManager,
        inner: Arc<Mutex<MultiSessionInner>>,
    ) -> JoinHandle<()> {
        let mut rx = mgr.subscribe_events();
        tokio::spawn(async move {
            while let Ok(evt) = rx.recv().await {
                if inner.lock().await.stopped {
                    break;
                }
                if evt.event_type == "container" && evt.action == "start" {
                    if let Some(cid) = evt.id {
                        if let Ok(all) = list_containers(&mgr, false).await {
                            if let Some(summary) = all.into_iter().find(|c| c.id == cid) {
                                {
                                    let mut guard = inner.lock().await;
                                    if guard.stopped || !guard.auto_attach_running {
                                        continue;
                                    }
                                    guard.desired_ids.insert(summary.id.clone());
                                }
                                Self::attach_container(&mgr, &inner, summary, 50).await;
                            }
                        }
                    }
                }
            }
        })
    }

    async fn sync_containers(
        mgr: &DockerClientManager,
        inner: &Arc<Mutex<MultiSessionInner>>,
        desired_ids: &[String],
    ) {
        let desired: HashSet<String> = desired_ids.iter().cloned().collect();
        let to_attach: Vec<String>;
        let tail: usize;
        {
            let mut guard = inner.lock().await;
            if guard.stopped {
                return;
            }
            guard.desired_ids = desired.clone();
            let existing: Vec<String> = guard.streams.keys().cloned().collect();
            for id in existing {
                if !desired.contains(&id) {
                    if let Some(h) = guard.streams.remove(&id) {
                        h.abort();
                    }
                    guard.pending_statuses.push(MultiLogStatusEvent {
                        container_id: id,
                        container_name: None,
                        status: "detached".to_string(),
                        error: None,
                    });
                }
            }
            to_attach = desired
                .into_iter()
                .filter(|id| !guard.streams.contains_key(id))
                .collect();
            tail = guard.tail;
        }

        if to_attach.is_empty() {
            return;
        }
        let Ok(all) = list_containers(mgr, false).await else {
            return;
        };
        let by_id: HashMap<String, ContainerSummary> =
            all.into_iter().map(|c| (c.id.clone(), c)).collect();

        let sem = Arc::new(Semaphore::new(MAX_CONCURRENT_ATTACHES));
        let mut attach_handles = Vec::new();
        for id in to_attach {
            if let Some(summary) = by_id.get(&id).cloned() {
                let mgr_c = mgr.clone();
                let inner_c = inner.clone();
                let sem_c = sem.clone();
                attach_handles.push(tokio::spawn(async move {
                    let _permit = sem_c.acquire().await;
                    Self::attach_container(&mgr_c, &inner_c, summary, tail).await;
                }));
            } else {
                let mut guard = inner.lock().await;
                if !guard.stopped {
                    guard.pending_statuses.push(MultiLogStatusEvent {
                        container_id: id,
                        container_name: None,
                        status: "error".to_string(),
                        error: Some("Container not found".to_string()),
                    });
                }
            }
        }
        for h in attach_handles {
            let _ = h.await;
        }
    }

    async fn attach_container(
        mgr: &DockerClientManager,
        inner: &Arc<Mutex<MultiSessionInner>>,
        summary: ContainerSummary,
        tail: usize,
    ) {
        let (since, attach_nonce) = {
            let guard = inner.lock().await;
            if guard.stopped
                || !guard.desired_ids.contains(&summary.id)
                || guard.streams.contains_key(&summary.id)
            {
                return;
            }
            (
                guard.since.unwrap_or(0) as i32,
                guard.attach_seq.fetch_add(1, Ordering::Relaxed),
            )
        };
        let Ok(docker) = mgr.get_client().await else {
            return;
        };

        let inner_c = inner.clone();
        let summary_c = summary.clone();
        let handle = tokio::spawn(async move {
            let mut stream = docker.logs(
                &summary_c.id,
                Some(LogsOptions {
                    follow: true,
                    stdout: true,
                    stderr: true,
                    timestamps: true,
                    tail: tail.to_string(),
                    since,
                    ..Default::default()
                }),
            );
            let mut seq = 0usize;
            let mut prev_level: Option<LogLevel> = None;

            while let Some(item) = stream.next().await {
                match item {
                    Ok(output) => {
                        let (kind, bytes) = match output {
                            LogOutput::StdOut { message } => ("stdout", message),
                            LogOutput::StdErr { message } => ("stderr", message),
                            LogOutput::Console { message } => ("tty", message),
                            LogOutput::StdIn { message } => ("stdout", message),
                        };
                        let text = String::from_utf8_lossy(&bytes);
                        let mut batch = Vec::new();
                        for line in text.lines() {
                            if line.is_empty() {
                                continue;
                            }
                            seq += 1;
                            let entry = build_log_entry(
                                &summary_c,
                                kind,
                                line,
                                format!("{}-{attach_nonce}-{seq}", summary_c.short_id),
                                prev_level,
                            );
                            prev_level = Some(entry.level);
                            batch.push(entry);
                        }
                        if !batch.is_empty() {
                            let mut guard = inner_c.lock().await;
                            if guard.stopped || !guard.desired_ids.contains(&summary_c.id) {
                                break;
                            }
                            guard.pending_entries.extend(batch);
                            if guard.pending_entries.len() > MAX_PENDING_LOG_ENTRIES {
                                let excess = guard.pending_entries.len() - MAX_PENDING_LOG_ENTRIES;
                                guard.pending_entries.drain(0..excess);
                            }
                        }
                    }
                    Err(e) => {
                        let mut guard = inner_c.lock().await;
                        if !guard.stopped {
                            guard.pending_statuses.push(MultiLogStatusEvent {
                                container_id: summary_c.id.clone(),
                                container_name: Some(summary_c.name.clone()),
                                status: "error".to_string(),
                                error: Some(e.to_string()),
                            });
                        }
                        break;
                    }
                }
            }

            let mut guard = inner_c.lock().await;
            guard.streams.remove(&summary_c.id);
            if !guard.stopped {
                guard.pending_statuses.push(MultiLogStatusEvent {
                    container_id: summary_c.id,
                    container_name: Some(summary_c.name),
                    status: "ended".to_string(),
                    error: None,
                });
            }
        });

        let mut guard = inner.lock().await;
        if guard.stopped
            || !guard.desired_ids.contains(&summary.id)
            || guard.streams.contains_key(&summary.id)
        {
            handle.abort();
            return;
        }
        guard.streams.insert(summary.id.clone(), handle);
        guard.pending_statuses.push(MultiLogStatusEvent {
            container_id: summary.id,
            container_name: Some(summary.name),
            status: "attached".to_string(),
            error: None,
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ansi_timestamps_and_levels() {
        assert_eq!(strip_ansi("\x1b[31mERROR\x1b[0m boom"), "ERROR boom");
        let (ts, ms, msg) = parse_docker_timestamp_line("2026-11-27T16:00:00.123456Z hello");
        assert!(ts.is_some());
        assert!(ms.is_some());
        assert_eq!(msg, "hello");
        assert_eq!(detect_log_level(r#"{"level":"warn","msg":"slow"}"#, None), (LogLevel::Warn, true));
        assert_eq!(detect_log_level(r#"{"Level":"Error","Message":"boom"}"#, None), (LogLevel::Error, true));
        assert_eq!(detect_log_level(r#"{"@l":"Fatal"}"#, None), (LogLevel::Error, true));
        assert_eq!(detect_log_level(r#"{"msg":"req failed","error":"timeout"}"#, None), (LogLevel::Error, true));
        assert_eq!(detect_log_level("fail: Worker[0] crashed", None), (LogLevel::Error, false));
        assert_eq!(detect_log_level("[WRN] retrying", None), (LogLevel::Warn, false));
        assert_eq!(detect_log_level("Unhandled exception occurred", None), (LogLevel::Error, false));
        assert!(parse_time_spec(Some(&TimeSpec::String("15m".into())), Some(1000)).unwrap() == Some(100));
    }

    #[test]
    fn caps_effective_tail_to_safe_bounds() {
        assert_eq!(effective_tail(None, false), 300);
        assert_eq!(effective_tail(None, true), DEFAULT_TAIL_WITH_SINCE);
        assert_eq!(effective_tail(Some(150), true), 150);
        assert_eq!(effective_tail(Some(50_000), true), MAX_LINES_PER_CONTAINER_FETCH);
    }

    #[tokio::test]
    async fn stop_session_marks_stopped_and_clears_session() {
        let mgr = DockerClientManager::new();
        let reg = MultiLogRegistry::new();
        let sid = reg
            .start_session(
                &mgr,
                MultiLogStartRequest {
                    session_id: Some("test-sess-1".to_string()),
                    container_ids: vec![],
                    auto_attach_running: Some(false),
                    tail: Some(50),
                    since: None,
                },
                |_| {},
            )
            .await
            .unwrap();
        assert_eq!(sid, "test-sess-1");
        assert!(reg.sessions.lock().await.contains_key("test-sess-1"));
        reg.stop_session("test-sess-1").await;
        assert!(!reg.sessions.lock().await.contains_key("test-sess-1"));
    }
}
