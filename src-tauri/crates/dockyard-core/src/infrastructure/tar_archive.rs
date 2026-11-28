use std::fs;
use std::io::{Cursor, Read};
use std::path::Path;
use tar::{Archive, Builder, Header};

use dockyard_domain::FsEntryType;

#[derive(Debug, Clone)]
pub struct ParsedTarEntry {
    pub name: String,
    pub entry_type: FsEntryType,
    pub size: u64,
    pub mode: u32,
    pub mtime_secs: u64,
    pub link_target: Option<String>,
    pub data: Vec<u8>,
}

pub fn create_single_file_tar(file_name: &str, content: &[u8], mode: u32) -> Result<Vec<u8>, String> {
    let clean = file_name.trim_start_matches('/');
    let mut builder = Builder::new(Vec::new());
    let mut header = Header::new_ustar();
    header.set_size(content.len() as u64);
    header.set_mode(mode & 0o7777);
    header.set_entry_type(tar::EntryType::Regular);
    header.set_mtime(chrono::Utc::now().timestamp().max(0) as u64);
    builder
        .append_data(&mut header, clean, Cursor::new(content))
        .map_err(|e| format!("Failed to pack tar file: {e}"))?;
    builder
        .into_inner()
        .map_err(|e| format!("Failed to finalize tar: {e}"))
}

pub fn create_directory_tar(host_path: &Path, entry_name: Option<&str>) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(host_path)
        .map_err(|e| format!("Failed to stat {}: {e}", host_path.display()))?;
    let root_name = entry_name
        .map(|s| s.trim_start_matches('/').to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            host_path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| "upload".to_string())
        });

    let mut builder = Builder::new(Vec::new());
    if meta.is_dir() {
        builder
            .append_dir_all(&root_name, host_path)
            .map_err(|e| format!("Failed to pack directory tar: {e}"))?;
    } else {
        builder
            .append_path_with_name(host_path, &root_name)
            .map_err(|e| format!("Failed to pack file tar: {e}"))?;
    }
    builder
        .into_inner()
        .map_err(|e| format!("Failed to finalize directory tar: {e}"))
}

pub fn parse_tar_buffer(buf: &[u8]) -> Result<Vec<ParsedTarEntry>, String> {
    let mut archive = Archive::new(Cursor::new(buf));
    let entries = archive
        .entries()
        .map_err(|e| format!("Failed to read tar entries: {e}"))?;

    let mut out = Vec::new();
    for entry_res in entries {
        let mut entry = entry_res.map_err(|e| format!("Tar entry error: {e}"))?;
        let header = entry.header();
        let kind = match header.entry_type() {
            tar::EntryType::Directory => FsEntryType::Dir,
            tar::EntryType::Symlink | tar::EntryType::Link => FsEntryType::Symlink,
            tar::EntryType::Regular | tar::EntryType::Continuous => FsEntryType::File,
            _ => FsEntryType::Other,
        };
        let path_str = entry
            .path()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_default();
        let mode = header.mode().unwrap_or(0o644);
        let size = header.size().unwrap_or(0);
        let mtime_secs = header.mtime().unwrap_or(0);
        let link_target = header
            .link_name()
            .ok()
            .flatten()
            .map(|p| p.to_string_lossy().into_owned());

        let mut data = Vec::new();
        if matches!(kind, FsEntryType::File) {
            entry
                .read_to_end(&mut data)
                .map_err(|e| format!("Failed reading tar entry data: {e}"))?;
        }

        out.push(ParsedTarEntry {
            name: path_str,
            entry_type: kind,
            size,
            mode,
            mtime_secs,
            link_target,
            data,
        });
    }
    Ok(out)
}

pub fn is_binary_buffer(buf: &[u8]) -> bool {
    let sample = &buf[..buf.len().min(8192)];
    if sample.contains(&0) {
        return true;
    }
    std::str::from_utf8(sample).is_err()
}

pub fn format_unix_mode(mode: u32, entry_type: FsEntryType) -> String {
    let prefix = match entry_type {
        FsEntryType::Dir => 'd',
        FsEntryType::Symlink => 'l',
        _ => '-',
    };
    let bits = [
        (0o400, 'r'),
        (0o200, 'w'),
        (0o100, 'x'),
        (0o040, 'r'),
        (0o020, 'w'),
        (0o010, 'x'),
        (0o004, 'r'),
        (0o002, 'w'),
        (0o001, 'x'),
    ];
    let mut s = String::with_capacity(10);
    s.push(prefix);
    for (mask, ch) in bits {
        s.push(if mode & mask != 0 { ch } else { '-' });
    }
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_single_file_tar_and_long_names() {
        let long_name = format!("very/deep/{}/file.txt", "segment_".repeat(16));
        let tar_bytes = create_single_file_tar(&long_name, b"hello rust tar", 0o644).unwrap();
        let parsed = parse_tar_buffer(&tar_bytes).unwrap();
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].name, long_name);
        assert_eq!(parsed[0].data, b"hello rust tar");
        assert!(!is_binary_buffer(&parsed[0].data));
        assert!(is_binary_buffer(&[0, 1, 2, 3]));
    }
}
