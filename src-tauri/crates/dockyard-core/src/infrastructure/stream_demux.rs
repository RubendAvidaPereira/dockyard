use std::collections::BTreeMap;

use dockyard_domain::{
    ContainerResourceSample, ContainerStatsPoint, ContainerSummary, EngineStatsSnapshot,
};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DemuxedFrame {
    pub stream: String,
    pub text: String,
}

pub fn demux_docker_frames(chunk: &[u8], remainder: &[u8]) -> (Vec<DemuxedFrame>, Vec<u8>) {
    let mut buffer = Vec::with_capacity(remainder.len() + chunk.len());
    buffer.extend_from_slice(remainder);
    buffer.extend_from_slice(chunk);

    let mut frames = Vec::new();
    let mut offset = 0usize;

    while buffer.len() - offset >= 8 {
        let stream_code = buffer[offset];
        let payload_size = u32::from_be_bytes([
            buffer[offset + 4],
            buffer[offset + 5],
            buffer[offset + 6],
            buffer[offset + 7],
        ]) as usize;

        if buffer.len() - offset < 8 + payload_size {
            break;
        }

        let payload = &buffer[offset + 8..offset + 8 + payload_size];
        let stream = if stream_code == 2 {
            "stderr".to_string()
        } else {
            "stdout".to_string()
        };

        if !payload.is_empty() {
            frames.push(DemuxedFrame {
                stream,
                text: String::from_utf8_lossy(payload).into_owned(),
            });
        }

        offset += 8 + payload_size;
    }

    (frames, buffer[offset..].to_vec())
}

#[derive(Debug, Clone)]
pub struct ComposeGroup {
    pub project_name: Option<String>,
    pub containers: Vec<ContainerSummary>,
}

pub fn group_containers_by_compose(containers: &[ContainerSummary]) -> Vec<ComposeGroup> {
    let mut project_map: BTreeMap<String, Vec<ContainerSummary>> = BTreeMap::new();
    let mut standalone: Vec<ContainerSummary> = Vec::new();

    for container in containers {
        if let Some(ref project) = container.compose_project {
            project_map
                .entry(project.clone())
                .or_default()
                .push(container.clone());
        } else {
            standalone.push(container.clone());
        }
    }

    let mut groups: Vec<ComposeGroup> = project_map
        .into_iter()
        .map(|(project_name, mut items)| {
            items.sort_by(|a, b| a.name.cmp(&b.name));
            ComposeGroup {
                project_name: Some(project_name),
                containers: items,
            }
        })
        .collect();

    if !standalone.is_empty() {
        standalone.sort_by(|a, b| a.name.cmp(&b.name));
        groups.push(ComposeGroup {
            project_name: None,
            containers: standalone,
        });
    }

    groups
}

fn round2(val: f64) -> f64 {
    (val * 100.0).round() / 100.0
}

pub fn calculate_container_stats(raw: &serde_json::Value) -> ContainerStatsPoint {
    let cpu_stats = raw.get("cpu_stats").unwrap_or(&serde_json::Value::Null);
    let pre_cpu_stats = raw.get("precpu_stats").unwrap_or(&serde_json::Value::Null);

    let total_usage = cpu_stats
        .pointer("/cpu_usage/total_usage")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let pre_total_usage = pre_cpu_stats
        .pointer("/cpu_usage/total_usage")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let cpu_delta = total_usage.saturating_sub(pre_total_usage) as f64;

    let sys_usage = cpu_stats
        .get("system_cpu_usage")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let pre_sys_usage = pre_cpu_stats
        .get("system_cpu_usage")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let system_delta = sys_usage.saturating_sub(pre_sys_usage) as f64;

    let online_cpus = cpu_stats
        .get("online_cpus")
        .and_then(|v| v.as_u64())
        .or_else(|| {
            cpu_stats
                .pointer("/cpu_usage/percpu_usage")
                .and_then(|v| v.as_array())
                .map(|a| a.len() as u64)
        })
        .or_else(|| raw.get("num_procs").and_then(|v| v.as_u64()))
        .unwrap_or(1)
        .max(1) as f64;

    let mut cpu_percent = 0.0;
    if system_delta > 0.0 && cpu_delta > 0.0 {
        cpu_percent = (cpu_delta / system_delta) * online_cpus * 100.0;
    } else if let (Some(num_procs), Some(read_str), Some(preread_str)) = (
        raw.get("num_procs").and_then(|v| v.as_u64()),
        raw.get("read").and_then(|v| v.as_str()),
        raw.get("preread").and_then(|v| v.as_str()),
    ) {
        if cpu_delta > 0.0 && num_procs > 0 {
            if let (Ok(r), Ok(pr)) = (
                chrono::DateTime::parse_from_rfc3339(read_str),
                chrono::DateTime::parse_from_rfc3339(preread_str),
            ) {
                let delta_ns = (r - pr).num_milliseconds() as f64 * 1_000_000.0;
                if delta_ns > 0.0 {
                    cpu_percent = (cpu_delta / (delta_ns * num_procs as f64)) * 100.0;
                }
            }
        }
    }

    let mem_stats = raw.get("memory_stats").unwrap_or(&serde_json::Value::Null);
    let cache = mem_stats
        .pointer("/stats/inactive_file")
        .or_else(|| mem_stats.pointer("/stats/total_inactive_file"))
        .or_else(|| mem_stats.pointer("/stats/cache"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let raw_usage = mem_stats
        .get("usage")
        .or_else(|| mem_stats.get("privateworkingset"))
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    let memory_usage = raw_usage.saturating_sub(cache);
    let memory_limit = mem_stats.get("limit").and_then(|v| v.as_u64()).unwrap_or(0);
    let memory_percent = if memory_limit > 0 {
        (memory_usage as f64 / memory_limit as f64) * 100.0
    } else {
        0.0
    };

    let mut network_rx = 0u64;
    let mut network_tx = 0u64;
    if let Some(networks) = raw.get("networks").and_then(|v| v.as_object()) {
        for iface in networks.values() {
            network_rx += iface.get("rx_bytes").and_then(|v| v.as_u64()).unwrap_or(0);
            network_tx += iface.get("tx_bytes").and_then(|v| v.as_u64()).unwrap_or(0);
        }
    }

    let mut block_read = 0u64;
    let mut block_write = 0u64;
    if let Some(io_entries) = raw
        .pointer("/blkio_stats/io_service_bytes_recursive")
        .and_then(|v| v.as_array())
    {
        for entry in io_entries {
            let op = entry
                .get("op")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            let val = entry.get("value").and_then(|v| v.as_u64()).unwrap_or(0);
            if op == "read" {
                block_read += val;
            } else if op == "write" {
                block_write += val;
            }
        }
    } else if let Some(storage) = raw.get("storage_stats") {
        block_read = storage
            .get("read_size_bytes")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
        block_write = storage
            .get("write_size_bytes")
            .and_then(|v| v.as_u64())
            .unwrap_or(0);
    }

    ContainerStatsPoint {
        timestamp: chrono::Utc::now().timestamp_millis(),
        cpu_percent: round2(cpu_percent.clamp(0.0, online_cpus * 100.0)),
        memory_usage,
        memory_limit,
        memory_percent: round2(memory_percent.clamp(0.0, 100.0)),
        network_rx,
        network_tx,
        block_read,
        block_write,
    }
}

pub fn aggregate_engine_stats(
    mut samples: Vec<ContainerResourceSample>,
    running_containers: usize,
    timestamp: Option<i64>,
) -> EngineStatsSnapshot {
    let mut total_cpu_percent = 0.0;
    let mut total_memory_usage = 0u64;
    let mut total_network_rx = 0u64;
    let mut total_network_tx = 0u64;
    let mut total_block_read = 0u64;
    let mut total_block_write = 0u64;

    for s in &samples {
        total_cpu_percent += s.cpu_percent;
        total_memory_usage += s.memory_usage;
        total_network_rx += s.network_rx;
        total_network_tx += s.network_tx;
        total_block_read += s.block_read;
        total_block_write += s.block_write;
    }

    samples.sort_by(|a, b| {
        b.cpu_percent
            .partial_cmp(&a.cpu_percent)
            .unwrap_or(std::cmp::Ordering::Equal)
            .then_with(|| b.memory_usage.cmp(&a.memory_usage))
    });

    EngineStatsSnapshot {
        timestamp: timestamp.unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
        running_containers,
        sampled_containers: samples.len(),
        total_cpu_percent: round2(total_cpu_percent),
        total_memory_usage,
        total_network_rx,
        total_network_tx,
        total_block_read,
        total_block_write,
        containers: samples,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn demuxes_split_and_multi_frames() {
        let mut frame1 = vec![1, 0, 0, 0, 0, 0, 0, 5];
        frame1.extend_from_slice(b"hello");
        let mut frame2 = vec![2, 0, 0, 0, 0, 0, 0, 3];
        frame2.extend_from_slice(b"err");
        let mut all = Vec::new();
        all.extend_from_slice(&frame1);
        all.extend_from_slice(&frame2);

        let (f_a, rem_a) = demux_docker_frames(&all[..10], &[]);
        assert!(f_a.is_empty());
        assert_eq!(rem_a.len(), 10);

        let (f_b, rem_b) = demux_docker_frames(&all[10..], &rem_a);
        assert!(rem_b.is_empty());
        assert_eq!(f_b.len(), 2);
        assert_eq!(f_b[0].stream, "stdout");
        assert_eq!(f_b[0].text, "hello");
        assert_eq!(f_b[1].stream, "stderr");
        assert_eq!(f_b[1].text, "err");
    }

    #[test]
    fn calculates_linux_container_stats() {
        let raw = serde_json::json!({
            "cpu_stats": {
                "cpu_usage": { "total_usage": 2000 },
                "system_cpu_usage": 10000,
                "online_cpus": 2
            },
            "precpu_stats": {
                "cpu_usage": { "total_usage": 1000 },
                "system_cpu_usage": 6000
            },
            "memory_stats": {
                "usage": 10485760,
                "limit": 104857600,
                "stats": { "inactive_file": 485760 }
            },
            "networks": {
                "eth0": { "rx_bytes": 100, "tx_bytes": 200 }
            },
            "blkio_stats": {
                "io_service_bytes_recursive": [
                    { "op": "Read", "value": 4096 },
                    { "op": "Write", "value": 8192 }
                ]
            }
        });

        let stats = calculate_container_stats(&raw);
        assert_eq!(stats.cpu_percent, 50.0);
        assert_eq!(stats.memory_usage, 10000000);
        assert_eq!(stats.network_rx, 100);
        assert_eq!(stats.network_tx, 200);
        assert_eq!(stats.block_read, 4096);
        assert_eq!(stats.block_write, 8192);
    }
}
