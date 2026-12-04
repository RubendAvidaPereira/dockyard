use std::sync::OnceLock;

use dockyard_domain::FsReadFileResult;
use regex::Regex;
use serde_json::Value;

pub const REDACTED_PLACEHOLDER: &str = "[REDACTED]";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RedactionOutcome<T> {
    pub value: T,
    pub redacted_count: usize,
}

const NON_SECRET_SUFFIXES: &[&str] = &[
    "_ENABLED",
    "_METHOD",
    "_MODE",
    "_TYPE",
    "_PROVIDER",
    "_PORT",
    "_HOST",
    "_USER",
    "_USERNAME",
    "_NAME",
    "_PATH",
    "_FILE",
    "_DIR",
    "_VERSION",
    "_TIMEOUT",
    "_COUNT",
    "_LIMIT",
    "_MAX",
    "_MIN",
    "_TTL",
    "_ALGO",
    "_ALGORITHM",
    "_ISSUER",
    "_AUDIENCE",
    "_SCOPE",
    "_SCOPES",
    "_REGION",
    "_ENDPOINT",
    "_DOMAIN",
    "_PREFIX",
    "_HEADER",
    "_LENGTH",
    "_SIZE",
    "_INTERVAL",
    "_FORMAT",
];

const SENSITIVE_EXACT_OR_CONTAINS: &[&str] = &[
    "PASSWORD",
    "PASSWD",
    "PASSPHRASE",
    "PGPASSWORD",
    "DB_PASS",
    "REDIS_PASS",
    "MYSQL_PASS",
    "SMTP_PASS",
    "AUTH_PASS",
    "SECRET",
    "SECRETS",
    "TOKEN",
    "TOKENS",
    "JWT",
    "BEARER",
    "OAUTH",
    "API_KEY",
    "APIKEY",
    "APP_KEY",
    "PRIVATE_KEY",
    "ACCESS_KEY",
    "SECRET_KEY",
    "SIGNING_KEY",
    "ENCRYPTION_KEY",
    "MASTER_KEY",
    "SSH_KEY",
    "TLS_KEY",
    "SSL_KEY",
    "LICENSE_KEY",
    "AUTH_KEY",
    "CLIENT_SECRET",
    "WEBHOOK_SECRET",
    "COOKIE_SECRET",
    "SESSION_SECRET",
    "CREDENTIAL",
    "CREDENTIALS",
    "AUTHORIZATION",
    "DSN",
    "CONNECTION_STRING",
    "CONN_STR",
    "DATABASE_URL",
    "DB_URL",
    "REDIS_URL",
    "MONGO_URL",
    "MONGODB_URI",
    "AMQP_URL",
    "PRIVATE",
    "CERT_KEY",
    "NPM_AUTH",
    "DOCKER_AUTH",
    "SLACK_WEBHOOK",
    "DISCORD_WEBHOOK",
];

fn normalize_key(key: &str) -> String {
    let trimmed = key.trim().trim_start_matches('-');
    let mut out = String::with_capacity(trimmed.len() + 4);
    let chars: Vec<char> = trimmed.chars().collect();
    for (i, &ch) in chars.iter().enumerate() {
        if ch == '-' || ch == '.' {
            out.push('_');
            continue;
        }
        if i > 0 && ch.is_ascii_uppercase() {
            let prev = chars[i - 1];
            let next_is_lower = chars.get(i + 1).is_some_and(|c| c.is_ascii_lowercase());
            if prev.is_ascii_lowercase() || prev.is_ascii_digit() || (prev.is_ascii_uppercase() && next_is_lower) {
                out.push('_');
            }
        }
        out.push(ch.to_ascii_uppercase());
    }
    out
}

pub fn is_sensitive_key(key: &str) -> bool {
    let norm = normalize_key(key);
    if norm.is_empty() || norm == "PWD" || norm == "OLDPWD" {
        return false;
    }

    for suffix in NON_SECRET_SUFFIXES {
        if norm.ends_with(suffix) {
            return false;
        }
    }

    let segments: Vec<&str> = norm.split('_').filter(|s| !s.is_empty()).collect();
    for term in SENSITIVE_EXACT_OR_CONTAINS {
        if norm == *term {
            return true;
        }
        if term.contains('_') {
            if norm.contains(term) {
                return true;
            }
        } else if segments.iter().any(|seg| seg == term) {
            return true;
        }
    }

    false
}

fn file_basename(path: &str) -> &str {
    path.rsplit(['/', '\\']).next().unwrap_or(path)
}

pub fn is_env_file_path(path: &str) -> bool {
    let base = file_basename(path).trim().to_ascii_lowercase();
    base == ".env" || base.starts_with(".env.") || (base.ends_with(".env") && base.len() > 4)
}

pub fn is_secret_file_path(path: &str) -> bool {
    let normalized = path.trim().replace('\\', "/").to_ascii_lowercase();
    let base = file_basename(&normalized);
    if is_env_file_path(base) {
        return true;
    }
    if matches!(
        base,
        "id_rsa"
            | "id_ed25519"
            | "id_ecdsa"
            | ".npmrc"
            | ".pypirc"
            | ".netrc"
            | ".htpasswd"
            | ".pgpass"
            | "credentials"
            | "secrets.yml"
            | "secrets.yaml"
            | "secrets.json"
            | "auth.json"
    ) {
        return true;
    }
    if normalized.ends_with("/.docker/config.json") || normalized == ".docker/config.json" {
        return true;
    }
    base.ends_with(".pem")
        || base.ends_with(".key")
        || base.ends_with(".p12")
        || base.ends_with(".pfx")
}

fn is_already_redacted(val: &str) -> bool {
    let trimmed = val.trim();
    trimmed == REDACTED_PLACEHOLDER
        || trimmed == "[REDACTED PRIVATE KEY]"
        || trimmed.contains(REDACTED_PLACEHOLDER)
}

fn pure_template_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(?:\$\{[A-Za-z_][A-Za-z0-9_]*\}|\$[A-Za-z_][A-Za-z0-9_]*)$").unwrap()
    })
}

fn template_default_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| {
        Regex::new(r"^(\$\{[A-Za-z_][A-Za-z0-9_]*:-?)(.+)(\})$").unwrap()
    })
}

fn is_template_placeholder(val: &str) -> bool {
    let trimmed = val.trim();
    if trimmed.is_empty() || trimmed == "\"\"" || trimmed == "''" {
        return true;
    }
    let unquoted = strip_matching_quotes(trimmed);
    if unquoted.is_empty() {
        return true;
    }
    pure_template_re().is_match(unquoted)
}

fn strip_matching_quotes(s: &str) -> &str {
    if s.len() >= 2
        && ((s.starts_with('"') && s.ends_with('"')) || (s.starts_with('\'') && s.ends_with('\'')))
    {
        &s[1..s.len() - 1]
    } else {
        s
    }
}

fn mask_template_default(val: &str) -> Option<(String, usize)> {
    let caps = template_default_re().captures(val.trim())?;
    let prefix = caps.get(1)?.as_str();
    let default_val = caps.get(2)?.as_str();
    let suffix = caps.get(3)?.as_str();
    if is_already_redacted(default_val) || default_val.trim().is_empty() {
        return Some((val.to_string(), 0));
    }
    Some((format!("{prefix}{REDACTED_PLACEHOLDER}{suffix}"), 1))
}

pub fn redact_url_credentials(text: &str) -> (String, usize) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r#"([a-zA-Z][a-zA-Z0-9+.-]*://)([^\s:/"'`@<>\x1b]*):([^\s/@"'`<>\x1b]+)@"#)
            .unwrap()
    });
    let mut count = 0usize;
    let replaced = re.replace_all(text, |caps: &regex::Captures| {
        let scheme = &caps[1];
        let user = &caps[2];
        let pass = &caps[3];
        if is_already_redacted(pass) || is_template_placeholder(pass) {
            caps[0].to_string()
        } else {
            count += 1;
            format!("{scheme}{user}:{REDACTED_PLACEHOLDER}@")
        }
    });
    (replaced.into_owned(), count)
}

fn redact_sensitive_value(raw: &str) -> (String, usize) {
    let trimmed = raw.trim();
    if is_already_redacted(trimmed) || is_template_placeholder(trimmed) {
        return (raw.to_string(), 0);
    }

    if let Some((masked_tpl, cnt)) = mask_template_default(trimmed) {
        return (masked_tpl, cnt);
    }

    let (url_redacted, url_cnt) = redact_url_credentials(raw);
    if url_cnt > 0 {
        return (url_redacted, url_cnt);
    }

    (REDACTED_PLACEHOLDER.to_string(), 1)
}

fn redact_pem_blocks(text: &str) -> (String, usize) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(
            r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----",
        )
        .unwrap()
    });
    let mut count = 0usize;
    let out = re.replace_all(text, |_caps: &regex::Captures| {
        count += 1;
        "[REDACTED PRIVATE KEY]".to_string()
    });
    (out.into_owned(), count)
}

fn redact_auth_headers_and_bearer(text: &str) -> (String, usize) {
    static AUTH_RE: OnceLock<Regex> = OnceLock::new();
    static BEARER_RE: OnceLock<Regex> = OnceLock::new();

    let auth_re = AUTH_RE.get_or_init(|| {
        Regex::new(
            r#"(?i)(Authorization\s*[:=]\s*(?:Bearer|Basic|Token|ApiKey)\s+)([^\s"',;\x1b]+)"#,
        )
        .unwrap()
    });
    let bearer_re = BEARER_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(Bearer\s+)([A-Za-z0-9\-._~+/=]{16,})").unwrap()
    });

    let mut count = 0usize;
    let step1 = auth_re.replace_all(text, |caps: &regex::Captures| {
        let prefix = &caps[1];
        let tok = &caps[2];
        if is_already_redacted(tok) || is_template_placeholder(tok) {
            caps[0].to_string()
        } else {
            count += 1;
            format!("{prefix}{REDACTED_PLACEHOLDER}")
        }
    });

    let step2 = bearer_re.replace_all(&step1, |caps: &regex::Captures| {
        let prefix = &caps[1];
        let tok = &caps[2];
        if is_already_redacted(tok) || is_template_placeholder(tok) {
            caps[0].to_string()
        } else {
            count += 1;
            format!("{prefix}{REDACTED_PLACEHOLDER}")
        }
    });

    (step2.into_owned(), count)
}

fn redact_known_tokens(text: &str) -> (String, usize) {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(concat!(
            r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b",
            r"|\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b",
            r"|\bgithub_pat_[A-Za-z0-9_]{20,}\b",
            r"|\bglpat-[A-Za-z0-9\-_]{16,}\b",
            r"|\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9\-_]{20,}\b",
            r"|\b(?:rk|pk)_(?:live|test)_[A-Za-z0-9]{16,}\b",
            r"|\bxox[baprs]-[A-Za-z0-9\-]{10,}\b",
            r"|\bAIza[0-9A-Za-z\-_]{35}\b",
            r"|\bhf_[A-Za-z0-9]{20,}\b",
            r"|\bnpm_[A-Za-z0-9]{20,}\b",
            r"|\beyJ[A-Za-z0-9\-_]{10,}\.eyJ[A-Za-z0-9\-_]{10,}\.[A-Za-z0-9\-_]{10,}\b",
        ))
        .unwrap()
    });
    let mut count = 0usize;
    let out = re.replace_all(text, |_caps: &regex::Captures| {
        count += 1;
        REDACTED_PLACEHOLDER.to_string()
    });
    (out.into_owned(), count)
}

fn redact_inline_kv(text: &str) -> (String, usize) {
    static JSON_KV_RE: OnceLock<Regex> = OnceLock::new();
    static INLINE_KV_RE: OnceLock<Regex> = OnceLock::new();

    let json_re = JSON_KV_RE.get_or_init(|| {
        Regex::new(r#""([A-Za-z0-9_.-]+)"(\s*:\s*)"([^"\r\n\x1b]*)""#).unwrap()
    });
    let inline_re = INLINE_KV_RE.get_or_init(|| {
        Regex::new(
            r#"(?m)((?:^|[\s,(;{])(?:export\s+|--)?([A-Za-z_][A-Za-z0-9_.-]*))(\s*=\s*|:\s+)(?:"([^"\r\n\x1b]*)"|'([^'\r\n\x1b]*)'|([^\s"',;}\r\n\x1b]+))"#,
        )
        .unwrap()
    });

    let mut count = 0usize;
    let step1 = json_re.replace_all(text, |caps: &regex::Captures| {
        let key = &caps[1];
        let sep = &caps[2];
        let val = &caps[3];
        if !is_sensitive_key(key) {
            return caps[0].to_string();
        }
        let (masked, c) = redact_sensitive_value(val);
        count += c;
        format!("\"{key}\"{sep}\"{masked}\"")
    });

    let step2 = inline_re.replace_all(&step1, |caps: &regex::Captures| {
        let prefix = &caps[1];
        let key = &caps[2];
        let sep = &caps[3];
        if !is_sensitive_key(key) {
            return caps[0].to_string();
        }
        if let Some(dq) = caps.get(4) {
            let (masked, c) = redact_sensitive_value(dq.as_str());
            count += c;
            format!("{prefix}{sep}\"{masked}\"")
        } else if let Some(sq) = caps.get(5) {
            let (masked, c) = redact_sensitive_value(sq.as_str());
            count += c;
            format!("{prefix}{sep}'{masked}'")
        } else if let Some(uq) = caps.get(6) {
            let raw_uq = uq.as_str();
            if key.eq_ignore_ascii_case("authorization")
                && matches!(
                    raw_uq.to_ascii_lowercase().as_str(),
                    "bearer" | "basic" | "token" | "apikey"
                )
            {
                return caps[0].to_string();
            }
            let (masked, c) = redact_sensitive_value(raw_uq);
            count += c;
            format!("{prefix}{sep}{masked}")
        } else {
            caps[0].to_string()
        }
    });

    (step2.into_owned(), count)
}

pub fn redact_text(text: &str) -> RedactionOutcome<String> {
    if text.is_empty() {
        return RedactionOutcome {
            value: String::new(),
            redacted_count: 0,
        };
    }

    let mut total = 0usize;
    let (s, c) = redact_pem_blocks(text);
    total += c;
    let (s, c) = redact_auth_headers_and_bearer(&s);
    total += c;
    let (s, c) = redact_url_credentials(&s);
    total += c;
    let (s, c) = redact_known_tokens(&s);
    total += c;
    let (s, c) = redact_inline_kv(&s);
    total += c;

    RedactionOutcome {
        value: s,
        redacted_count: total,
    }
}

pub fn redact_env_assignment(entry: &str) -> (String, usize) {
    let Some((key, val)) = entry.split_once('=') else {
        let outcome = redact_text(entry);
        return (outcome.value, outcome.redacted_count);
    };

    if is_sensitive_key(key) {
        let (masked, count) = redact_sensitive_value(val);
        (format!("{key}={masked}"), count)
    } else {
        let outcome = redact_text(val);
        (format!("{key}={}", outcome.value), outcome.redacted_count)
    }
}

fn split_unquoted_comment(val: &str) -> (&str, &str) {
    let bytes = val.as_bytes();
    for i in 0..bytes.len() {
        if bytes[i] == b'#' && i > 0 && bytes[i - 1].is_ascii_whitespace() {
            return (&val[..i], &val[i..]);
        }
    }
    (val, "")
}

pub fn redact_env_file(content: &str) -> RedactionOutcome<String> {
    if content.is_empty() {
        return RedactionOutcome {
            value: String::new(),
            redacted_count: 0,
        };
    }

    let mut out = String::with_capacity(content.len());
    let mut total = 0usize;

    for chunk in content.split_inclusive('\n') {
        let (line, eol) = if let Some(stripped) = chunk.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = chunk.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (chunk, "")
        };

        let trimmed = line.trim_start();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            out.push_str(line);
            out.push_str(eol);
            continue;
        }

        let leading_ws_len = line.len() - trimmed.len();
        let leading_ws = &line[..leading_ws_len];

        let (export_prefix, rest) = if let Some(after_export) = trimmed.strip_prefix("export ") {
            ("export ", after_export.trim_start())
        } else {
            ("", trimmed)
        };

        let Some((key_raw, val_raw)) = rest.split_once('=') else {
            let outcome = redact_text(line);
            total += outcome.redacted_count;
            out.push_str(&outcome.value);
            out.push_str(eol);
            continue;
        };

        let key = key_raw.trim();
        if key.is_empty() {
            out.push_str(line);
            out.push_str(eol);
            continue;
        }

        let val_trimmed = val_raw.trim();
        if val_trimmed.is_empty() || is_already_redacted(val_trimmed) || is_template_placeholder(val_trimmed) {
            out.push_str(line);
            out.push_str(eol);
            continue;
        }

        let quote = if val_trimmed.starts_with('"') && val_trimmed.ends_with('"') && val_trimmed.len() >= 2 {
            Some('"')
        } else if val_trimmed.starts_with('\'') && val_trimmed.ends_with('\'') && val_trimmed.len() >= 2 {
            Some('\'')
        } else {
            None
        };

        let masked_val = if let Some(q) = quote {
            let inner = &val_trimmed[1..val_trimmed.len() - 1];
            if is_already_redacted(inner) || is_template_placeholder(inner) {
                out.push_str(line);
                out.push_str(eol);
                continue;
            }
            if let Some((tpl_masked, cnt)) = mask_template_default(inner) {
                total += cnt;
                format!("{q}{tpl_masked}{q}")
            } else {
                total += 1;
                format!("{q}{REDACTED_PLACEHOLDER}{q}")
            }
        } else {
            let (raw_body, comment) = split_unquoted_comment(val_raw);
            let body_trimmed = raw_body.trim();
            if body_trimmed.is_empty()
                || is_already_redacted(body_trimmed)
                || is_template_placeholder(body_trimmed)
            {
                out.push_str(line);
                out.push_str(eol);
                continue;
            }
            if let Some((tpl_masked, cnt)) = mask_template_default(body_trimmed) {
                total += cnt;
                if comment.is_empty() {
                    tpl_masked
                } else {
                    format!("{tpl_masked} {comment}")
                }
            } else {
                total += 1;
                if comment.is_empty() {
                    REDACTED_PLACEHOLDER.to_string()
                } else {
                    format!("{REDACTED_PLACEHOLDER} {comment}")
                }
            }
        };

        out.push_str(leading_ws);
        out.push_str(export_prefix);
        out.push_str(key_raw);
        out.push('=');
        out.push_str(&masked_val);
        out.push_str(eol);
    }

    RedactionOutcome {
        value: out,
        redacted_count: total,
    }
}

pub fn redact_json_value(value: Value) -> RedactionOutcome<Value> {
    let mut count = 0usize;
    let redacted = redact_json_inner(value, None, &mut count);
    RedactionOutcome {
        value: redacted,
        redacted_count: count,
    }
}

fn redact_json_inner(value: Value, parent_key: Option<&str>, count: &mut usize) -> Value {
    match value {
        Value::Object(map) => {
            let mut next = serde_json::Map::with_capacity(map.len());
            for (k, v) in map {
                let redacted_val = if k.eq_ignore_ascii_case("Env") {
                    match v {
                        Value::Array(arr) => Value::Array(
                            arr.into_iter()
                                .map(|item| match item {
                                    Value::String(s) => {
                                        let (masked, c) = redact_env_assignment(&s);
                                        *count += c;
                                        Value::String(masked)
                                    }
                                    other => redact_json_inner(other, None, count),
                                })
                                .collect(),
                        ),
                        other => redact_json_inner(other, Some(&k), count),
                    }
                } else if k == "envContent" {
                    match v {
                        Value::String(s) => {
                            let outcome = redact_env_file(&s);
                            *count += outcome.redacted_count;
                            Value::String(outcome.value)
                        }
                        other => redact_json_inner(other, Some(&k), count),
                    }
                } else {
                    redact_json_inner(v, Some(&k), count)
                };
                next.insert(k, redacted_val);
            }
            Value::Object(next)
        }
        Value::Array(arr) => Value::Array(
            arr.into_iter()
                .map(|item| redact_json_inner(item, None, count))
                .collect(),
        ),
        Value::String(s) => {
            if parent_key.is_some_and(is_sensitive_key) {
                let (masked, c) = redact_sensitive_value(&s);
                *count += c;
                Value::String(masked)
            } else {
                let outcome = redact_text(&s);
                *count += outcome.redacted_count;
                Value::String(outcome.value)
            }
        }
        other => other,
    }
}

pub fn redact_file_read_result(mut res: FsReadFileResult) -> FsReadFileResult {
    if res.is_binary {
        return res;
    }
    res.content = if is_env_file_path(&res.path) {
        redact_env_file(&res.content).value
    } else {
        redact_text(&res.content).value
    };
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn sensitive_key_classification_avoids_false_positives() {
        assert!(is_sensitive_key("POSTGRES_PASSWORD"));
        assert!(is_sensitive_key("AWS_SECRET_ACCESS_KEY"));
        assert!(is_sensitive_key("GITHUB_TOKEN"));
        assert!(is_sensitive_key("DATABASE_URL"));
        assert!(is_sensitive_key("authToken"));
        assert!(is_sensitive_key("api_key"));
        assert!(is_sensitive_key("clientSecret"));

        assert!(!is_sensitive_key("PWD"));
        assert!(!is_sensitive_key("OLDPWD"));
        assert!(!is_sensitive_key("PATH"));
        assert!(!is_sensitive_key("HOME"));
        assert!(!is_sensitive_key("NODE_ENV"));
        assert!(!is_sensitive_key("AUTH_ENABLED"));
        assert!(!is_sensitive_key("TOKEN_EXPIRY_TTL"));
        assert!(!is_sensitive_key("PASSWORD_HASH_ALGO"));
        assert!(!is_sensitive_key("SSL_KEY_PATH"));
        assert!(!is_sensitive_key("POSTGRES_PORT"));
        assert!(!is_sensitive_key("POSTGRES_USER"));
        assert!(!is_sensitive_key("POSTGRES_HOST"));
    }

    #[test]
    fn env_and_secret_file_path_detection() {
        assert!(is_env_file_path("/app/.env"));
        assert!(is_env_file_path("/app/.env.production"));
        assert!(is_env_file_path("C:\\proj\\local.env"));
        assert!(!is_env_file_path("/app/environment.json"));
        assert!(!is_env_file_path("/app/env.ts"));

        assert!(is_secret_file_path("/etc/ssl/private/server.key"));
        assert!(is_secret_file_path("/home/user/.ssh/id_ed25519"));
        assert!(is_secret_file_path("/root/.docker/config.json"));
        assert!(!is_secret_file_path("/app/package.json"));
    }

    #[test]
    fn redacts_docker_inspect_json_without_touching_ids_or_paths() {
        let input = json!({
            "Id": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            "Image": "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789",
            "Config": {
                "Env": [
                    "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
                    "HOME=/root",
                    "PWD=/app",
                    "NODE_ENV=production",
                    "POSTGRES_PASSWORD=super_secret_pw",
                    "DATABASE_URL=postgres://admin:dbpass123@db.internal:5432/app",
                    "AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
                    "API_TOKEN=${RUNTIME_API_TOKEN}",
                    "FALLBACK_SECRET=${MY_SECRET:-inline_default_secret}",
                    "EMPTY_SECRET="
                ]
            }
        });

        let out = redact_json_value(input);
        assert!(out.redacted_count >= 4);
        assert_eq!(
            out.value["Id"],
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
        );
        assert_eq!(
            out.value["Image"],
            "sha256:abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789"
        );

        let env = out.value["Config"]["Env"].as_array().unwrap();
        assert_eq!(env[0], "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin");
        assert_eq!(env[1], "HOME=/root");
        assert_eq!(env[2], "PWD=/app");
        assert_eq!(env[3], "NODE_ENV=production");
        assert_eq!(env[4], "POSTGRES_PASSWORD=[REDACTED]");
        assert_eq!(
            env[5],
            "DATABASE_URL=postgres://admin:[REDACTED]@db.internal:5432/app"
        );
        assert_eq!(env[6], "AWS_SECRET_ACCESS_KEY=[REDACTED]");
        assert_eq!(env[7], "API_TOKEN=${RUNTIME_API_TOKEN}");
        assert_eq!(env[8], "FALLBACK_SECRET=${MY_SECRET:-[REDACTED]}");
        assert_eq!(env[9], "EMPTY_SECRET=");
    }

    #[test]
    fn redacts_env_files_preserving_comments_and_placeholders() {
        let raw = "# Database config\r\nPOSTGRES_USER=app\r\nPOSTGRES_PASSWORD=\"my-secret\"\r\nexport JWT_SECRET='abc123'\r\nAPI_KEY=${VAULT_KEY}\r\nOTHER_KEY=${FALLBACK:-devpass}\r\nEMPTY=\r\n";
        let out = redact_env_file(raw);
        assert_eq!(out.redacted_count, 4);
        assert_eq!(
            out.value,
            "# Database config\r\nPOSTGRES_USER=[REDACTED]\r\nPOSTGRES_PASSWORD=\"[REDACTED]\"\r\nexport JWT_SECRET='[REDACTED]'\r\nAPI_KEY=${VAULT_KEY}\r\nOTHER_KEY=${FALLBACK:-[REDACTED]}\r\nEMPTY=\r\n"
        );
    }

    #[test]
    fn redacts_tokens_pems_jwts_and_preserves_ansi_sequences() {
        let log = "\x1b[31mError\x1b[0m connecting with ghp_1234567890abcdefghij123456 and sk-proj-abcdefghijklmnopqrstuvwxyz1234 and AKIAIOSFODNN7EXAMPLE and eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U\nAuthorization: Bearer my_secret_bearer_token_value\n-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA...\n-----END RSA PRIVATE KEY-----";
        let out = redact_text(log);
        assert!(out.redacted_count >= 5);
        assert!(out.value.contains("\x1b[31mError\x1b[0m"));
        assert!(!out.value.contains("ghp_1234567890"));
        assert!(!out.value.contains("sk-proj-"));
        assert!(!out.value.contains("AKIAIOSFODNN7EXAMPLE"));
        assert!(!out.value.contains("eyJhbGciOiJIUzI1NiJ9"));
        assert!(!out.value.contains("my_secret_bearer_token_value"));
        assert!(!out.value.contains("MIIEowIBAAKCAQEA"));
        assert!(out.value.contains("[REDACTED PRIVATE KEY]"));
        assert!(out.value.contains("Authorization: Bearer [REDACTED]"));
    }

    #[test]
    fn url_credentials_leaves_normal_urls_untouched() {
        let (res, cnt) = redact_url_credentials("http://127.0.0.1:47832/mcp https://example.com/api");
        assert_eq!(cnt, 0);
        assert_eq!(res, "http://127.0.0.1:47832/mcp https://example.com/api");

        let (res2, cnt2) = redact_url_credentials("redis://:mysecret@cache.local:6379/0");
        assert_eq!(cnt2, 1);
        assert_eq!(res2, "redis://:[REDACTED]@cache.local:6379/0");
    }
}
