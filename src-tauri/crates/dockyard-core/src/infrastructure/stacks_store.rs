use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

use crate::infrastructure::compose_runner::{get_dir_name_for_path, sanitize_project_name};
use dockyard_domain::{CreateStackRequest, UpdateStackRequest};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredStack {
    pub id: String,
    pub name: String,
    pub source_type: String,
    pub compose_file_path: String,
    pub working_dir: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub env_file_path: Option<String>,
    pub auto_start: bool,
    pub created_at: i64,
    pub updated_at: i64,
}

fn normalize_lf(text: &str) -> String {
    text.replace("\r\n", "\n")
}

pub struct StacksStore {
    base_dir: PathBuf,
    registry_path: PathBuf,
}

impl StacksStore {
    pub fn new(base_dir: PathBuf) -> Self {
        let registry_path = base_dir.join("registry.json");
        Self {
            base_dir,
            registry_path,
        }
    }

    pub fn list(&self) -> Vec<StoredStack> {
        let Ok(raw) = fs::read_to_string(&self.registry_path) else {
            return Vec::new();
        };
        serde_json::from_str::<Vec<StoredStack>>(&raw).unwrap_or_default()
    }

    pub fn get_by_id(&self, id: &str) -> Option<StoredStack> {
        self.list().into_iter().find(|s| s.id == id)
    }

    pub fn get_by_name(&self, name: &str) -> Option<StoredStack> {
        let target = name.trim().to_lowercase();
        self.list()
            .into_iter()
            .find(|s| s.name.to_lowercase() == target)
    }

    fn save(&self, records: &[StoredStack]) -> Result<(), String> {
        fs::create_dir_all(&self.base_dir).map_err(|e| e.to_string())?;
        let json = serde_json::to_string_pretty(records).map_err(|e| e.to_string())?;
        fs::write(&self.registry_path, json).map_err(|e| e.to_string())
    }

    pub fn create(&self, req: &CreateStackRequest) -> Result<StoredStack, String> {
        let name = sanitize_project_name(&req.name);
        if name.is_empty() {
            return Err("Stack name must contain at least one letter or number.".to_string());
        }
        let mut existing = self.list();
        if existing
            .iter()
            .any(|s| s.name.eq_ignore_ascii_case(&name))
        {
            return Err(format!("A stack named \"{name}\" already exists."));
        }

        let id = Uuid::new_v4().to_string();
        let now = chrono::Utc::now().timestamp_millis();
        let (compose_file_path, working_dir, env_file_path) = if req.source_type == "inline" {
            let yaml = normalize_lf(req.compose_yaml.as_deref().unwrap_or(""));
            if yaml.trim().is_empty() {
                return Err("Compose YAML cannot be empty.".to_string());
            }
            let stack_dir = self.base_dir.join(&id);
            fs::create_dir_all(&stack_dir).map_err(|e| e.to_string())?;
            let compose_p = stack_dir.join("compose.yaml");
            fs::write(&compose_p, yaml).map_err(|e| e.to_string())?;
            let env = normalize_lf(req.env_content.as_deref().unwrap_or(""));
            let env_p = if !env.trim().is_empty() {
                let p = stack_dir.join(".env");
                fs::write(&p, env).map_err(|e| e.to_string())?;
                Some(p.to_string_lossy().into_owned())
            } else {
                None
            };
            (
                compose_p.to_string_lossy().into_owned(),
                stack_dir.to_string_lossy().into_owned(),
                env_p,
            )
        } else {
            let linked = req.compose_file_path.as_deref().unwrap_or("").trim();
            if linked.is_empty() {
                return Err("Compose file path is required.".to_string());
            }
            (
                linked.to_string(),
                get_dir_name_for_path(linked),
                req.env_file_path
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string),
            )
        };

        let record = StoredStack {
            id,
            name,
            source_type: req.source_type.clone(),
            compose_file_path,
            working_dir,
            env_file_path,
            auto_start: req.auto_start,
            created_at: now,
            updated_at: now,
        };
        existing.push(record.clone());
        self.save(&existing)?;
        Ok(record)
    }

    pub fn update(&self, id: &str, req: &UpdateStackRequest) -> Result<StoredStack, String> {
        let mut records = self.list();
        let idx = records
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| format!("Stack not found: {id}"))?;

        if let Some(ref raw_name) = req.name {
            let next_name = sanitize_project_name(raw_name);
            if next_name.is_empty() {
                return Err("Stack name must contain at least one letter or number.".to_string());
            }
            if records
                .iter()
                .any(|s| s.id != id && s.name.eq_ignore_ascii_case(&next_name))
            {
                return Err(format!("A stack named \"{next_name}\" already exists."));
            }
            records[idx].name = next_name;
        }

        if records[idx].source_type == "inline" {
            if let Some(ref yaml) = req.compose_yaml {
                let norm = normalize_lf(yaml);
                if norm.trim().is_empty() {
                    return Err("Compose YAML cannot be empty.".to_string());
                }
                fs::write(&records[idx].compose_file_path, norm).map_err(|e| e.to_string())?;
            }
            if let Some(ref env_content) = req.env_content {
                let norm = normalize_lf(env_content);
                let env_path = PathBuf::from(&records[idx].working_dir).join(".env");
                if norm.trim().is_empty() {
                    let _ = fs::remove_file(&env_path);
                    records[idx].env_file_path = None;
                } else {
                    fs::write(&env_path, norm).map_err(|e| e.to_string())?;
                    records[idx].env_file_path = Some(env_path.to_string_lossy().into_owned());
                }
            }
        } else {
            if let Some(ref compose_p) = req.compose_file_path {
                let trimmed = compose_p.trim();
                if !trimmed.is_empty() {
                    records[idx].compose_file_path = trimmed.to_string();
                    records[idx].working_dir = get_dir_name_for_path(trimmed);
                }
            }
            if let Some(ref env_p) = req.env_file_path {
                let trimmed = env_p.trim();
                records[idx].env_file_path = if trimmed.is_empty() {
                    None
                } else {
                    Some(trimmed.to_string())
                };
            }
        }

        if let Some(auto_start) = req.auto_start {
            records[idx].auto_start = auto_start;
        }
        records[idx].updated_at = chrono::Utc::now().timestamp_millis();
        let updated = records[idx].clone();
        self.save(&records)?;
        Ok(updated)
    }

    pub fn remove(&self, id: &str) -> Result<(), String> {
        let mut records = self.list();
        let idx = records
            .iter()
            .position(|s| s.id == id)
            .ok_or_else(|| format!("Stack not found: {id}"))?;
        let removed = records.remove(idx);
        self.save(&records)?;
        if removed.source_type == "inline" {
            let _ = fs::remove_dir_all(&removed.working_dir);
        }
        Ok(())
    }
}
