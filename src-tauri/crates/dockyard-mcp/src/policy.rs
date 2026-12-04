use dockyard_domain::{McpRiskSeverity, McpSettings};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct McpSafetyConfig {
    pub safe_mode: bool,
    pub redact_secrets: bool,
    pub approval_timeout_secs: u64,
}

impl From<&McpSettings> for McpSafetyConfig {
    fn from(settings: &McpSettings) -> Self {
        Self {
            safe_mode: settings.safe_mode,
            redact_secrets: settings.redact_secrets,
            approval_timeout_secs: settings.approval_timeout_secs.clamp(15, 600),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DestructiveToolMeta {
    pub category: &'static str,
    pub severity: McpRiskSeverity,
    pub impact: &'static str,
}

pub fn destructive_tool_meta(tool_name: &str) -> Option<DestructiveToolMeta> {
    let meta = match tool_name {
        // Engine & Daemon
        "engine_switch_connection" => DestructiveToolMeta {
            category: "Engine",
            severity: McpRiskSeverity::High,
            impact: "Switches the active Docker Engine connection target for Dockyard and subsequent MCP calls.",
        },
        "engine_daemon_config_save" => DestructiveToolMeta {
            category: "Engine",
            severity: McpRiskSeverity::Critical,
            impact: "Overwrites daemon.json on the target host and may restart the Docker daemon.",
        },
        "engine_daemon_restart" => DestructiveToolMeta {
            category: "Engine",
            severity: McpRiskSeverity::Critical,
            impact: "Restarts the Docker daemon, interrupting all running containers on the target host.",
        },

        // Containers
        "container_remove" => DestructiveToolMeta {
            category: "Containers",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently deletes the container and any non-persisted writable layer data.",
        },
        "containers_prune" => DestructiveToolMeta {
            category: "Containers",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently removes all stopped containers on the active Docker Engine.",
        },
        "container_exec" => DestructiveToolMeta {
            category: "Containers",
            severity: McpRiskSeverity::High,
            impact: "Executes an arbitrary shell command inside the running container.",
        },
        "container_file_write" => DestructiveToolMeta {
            category: "Container Filesystem",
            severity: McpRiskSeverity::High,
            impact: "Writes or overwrites a file inside the container filesystem.",
        },
        "container_file_delete" => DestructiveToolMeta {
            category: "Container Filesystem",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently deletes a file or directory inside the container filesystem.",
        },
        "container_copy_from_host" => DestructiveToolMeta {
            category: "Container Filesystem",
            severity: McpRiskSeverity::High,
            impact: "Reads a host filesystem path and copies its contents into the container.",
        },
        "container_copy_to_host" => DestructiveToolMeta {
            category: "Container Filesystem",
            severity: McpRiskSeverity::High,
            impact: "Exports files from the container and writes them to the local host filesystem.",
        },

        // Images
        "image_remove" => DestructiveToolMeta {
            category: "Images",
            severity: McpRiskSeverity::High,
            impact: "Deletes the Docker image from local storage.",
        },
        "images_prune" => DestructiveToolMeta {
            category: "Images",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently removes unused Docker images from local storage.",
        },

        // Networks
        "network_disconnect" => DestructiveToolMeta {
            category: "Networks",
            severity: McpRiskSeverity::Medium,
            impact: "Disconnects the container from the Docker network, disrupting network traffic.",
        },
        "network_remove" => DestructiveToolMeta {
            category: "Networks",
            severity: McpRiskSeverity::High,
            impact: "Permanently deletes the Docker network.",
        },
        "networks_prune" => DestructiveToolMeta {
            category: "Networks",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently removes all unused Docker networks.",
        },

        // Volumes
        "volume_remove" => DestructiveToolMeta {
            category: "Volumes",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently deletes the Docker volume and all persisted data inside it.",
        },
        "volumes_prune" => DestructiveToolMeta {
            category: "Volumes",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently deletes all unused Docker volumes and their data.",
        },
        "volume_file_write" => DestructiveToolMeta {
            category: "Volume Filesystem",
            severity: McpRiskSeverity::High,
            impact: "Writes or overwrites a file inside the Docker volume.",
        },
        "volume_file_delete" => DestructiveToolMeta {
            category: "Volume Filesystem",
            severity: McpRiskSeverity::Critical,
            impact: "Permanently deletes a file or directory inside the Docker volume.",
        },
        "volume_exec" => DestructiveToolMeta {
            category: "Volume Filesystem",
            severity: McpRiskSeverity::Critical,
            impact: "Executes an arbitrary command inside a volume helper container with volume access.",
        },
        "volume_import" => DestructiveToolMeta {
            category: "Volume Filesystem",
            severity: McpRiskSeverity::Critical,
            impact: "Extracts a host archive into the Docker volume, overwriting matching files.",
        },
        "volume_export" => DestructiveToolMeta {
            category: "Volume Filesystem",
            severity: McpRiskSeverity::High,
            impact: "Exports volume contents to a tar.gz archive on the local host filesystem.",
        },

        // Stacks
        "stack_update" => DestructiveToolMeta {
            category: "Stacks",
            severity: McpRiskSeverity::High,
            impact: "Modifies stack configuration files (compose.yaml / .env) and may redeploy services.",
        },
        "stack_down" => DestructiveToolMeta {
            category: "Stacks",
            severity: McpRiskSeverity::High,
            impact: "Stops and removes containers and networks belonging to the Compose stack.",
        },
        "stack_delete" => DestructiveToolMeta {
            category: "Stacks",
            severity: McpRiskSeverity::Critical,
            impact: "Deletes the managed stack from Dockyard and optionally tears down containers and volumes.",
        },

        _ => return None,
    };

    Some(meta)
}

pub fn container_host_mount_meta() -> DestructiveToolMeta {
    DestructiveToolMeta {
        category: "Containers",
        severity: McpRiskSeverity::High,
        impact: "Mounts host filesystem paths into a container.",
    }
}
