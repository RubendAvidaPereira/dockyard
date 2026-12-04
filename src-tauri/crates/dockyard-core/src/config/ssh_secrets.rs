use base64::Engine as _;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};

use crate::config::paths::get_user_data_dir;

static SESSION_PASSWORDS: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
static SECRETS_FILE_LOCK: OnceLock<Mutex<()>> = OnceLock::new();

fn session_map() -> &'static Mutex<HashMap<String, String>> {
    SESSION_PASSWORDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn file_lock() -> &'static Mutex<()> {
    SECRETS_FILE_LOCK.get_or_init(|| Mutex::new(()))
}

fn secrets_path() -> PathBuf {
    get_user_data_dir().join("ssh_secrets.json")
}

#[cfg(target_os = "windows")]
fn protect_secret(plain: &str) -> Result<String, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData,
    };

    let mut input_bytes = plain.as_bytes().to_vec();
    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(input_bytes.len())
            .map_err(|_| "Password is too long for DPAPI encryption.".to_string())?,
        pbData: input_bytes.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptProtectData(
            &in_blob,
            std::ptr::null(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("Failed to encrypt SSH password with Windows DPAPI.".to_string());
    }

    let encrypted = unsafe {
        std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec()
    };
    unsafe {
        LocalFree(out_blob.pbData as _);
    }

    Ok(format!(
        "dpapi:{}",
        base64::engine::general_purpose::STANDARD.encode(encrypted)
    ))
}

#[cfg(target_os = "windows")]
fn unprotect_secret(encoded: &str) -> Result<String, String> {
    use windows_sys::Win32::Foundation::LocalFree;
    use windows_sys::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptUnprotectData,
    };

    let b64 = encoded
        .strip_prefix("dpapi:")
        .ok_or_else(|| "Unsupported secret encoding.".to_string())?;
    let mut cipher_bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Corrupt encrypted SSH secret: {e}"))?;

    let in_blob = CRYPT_INTEGER_BLOB {
        cbData: u32::try_from(cipher_bytes.len())
            .map_err(|_| "Encrypted SSH secret is too large.".to_string())?,
        pbData: cipher_bytes.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB {
        cbData: 0,
        pbData: std::ptr::null_mut(),
    };

    let ok = unsafe {
        CryptUnprotectData(
            &in_blob,
            std::ptr::null_mut(),
            std::ptr::null(),
            std::ptr::null_mut(),
            std::ptr::null(),
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
    };
    if ok == 0 || out_blob.pbData.is_null() {
        return Err("Failed to decrypt SSH password with Windows DPAPI.".to_string());
    }

    let plain_bytes = unsafe {
        std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec()
    };
    unsafe {
        LocalFree(out_blob.pbData as _);
    }

    String::from_utf8(plain_bytes)
        .map_err(|_| "Decrypted SSH password is not valid UTF-8.".to_string())
}

#[cfg(not(target_os = "windows"))]
fn protect_secret(plain: &str) -> Result<String, String> {
    Ok(format!(
        "b64:{}",
        base64::engine::general_purpose::STANDARD.encode(plain.as_bytes())
    ))
}

#[cfg(not(target_os = "windows"))]
fn unprotect_secret(encoded: &str) -> Result<String, String> {
    let b64 = encoded
        .strip_prefix("b64:")
        .ok_or_else(|| "Unsupported secret encoding.".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(b64)
        .map_err(|e| format!("Corrupt SSH secret: {e}"))?;
    String::from_utf8(bytes).map_err(|_| "Decoded SSH password is not valid UTF-8.".to_string())
}

fn read_disk_secrets() -> HashMap<String, String> {
    let path = secrets_path();
    let Ok(raw) = fs::read_to_string(&path) else {
        return HashMap::new();
    };
    serde_json::from_str::<HashMap<String, String>>(&raw).unwrap_or_default()
}

fn write_disk_secrets(map: &HashMap<String, String>) -> Result<(), String> {
    let path = secrets_path();
    if map.is_empty() {
        if path.exists() {
            let _ = fs::remove_file(&path);
        }
        return Ok(());
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create secrets dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(map)
        .map_err(|e| format!("Failed to serialize SSH secrets: {e}"))?;

    #[cfg(not(target_os = "windows"))]
    {
        use std::io::Write;
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        let mut file = fs::OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .mode(0o600)
            .open(&path)
            .map_err(|e| format!("Failed to write SSH secrets: {e}"))?;
        file.write_all(json.as_bytes())
            .map_err(|e| format!("Failed to write SSH secrets: {e}"))?;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        fs::write(&path, json).map_err(|e| format!("Failed to write SSH secrets: {e}"))
    }
}

/// Stores an SSH password either in-memory only (`remember = false`) or encrypted on disk (`remember = true`).
pub fn set_password(target_id: &str, password: &str, remember: bool) -> Result<(), String> {
    let id = target_id.trim();
    if id.is_empty() {
        return Err("SSH target ID is empty.".to_string());
    }
    if password.is_empty() {
        return Err("SSH password cannot be empty.".to_string());
    }

    if let Ok(mut guard) = session_map().lock() {
        guard.insert(id.to_string(), password.to_string());
    }

    let _disk_guard = file_lock()
        .lock()
        .map_err(|_| "Secret store lock poisoned.".to_string())?;
    let mut disk = read_disk_secrets();
    if remember {
        let protected = protect_secret(password)?;
        disk.insert(id.to_string(), protected);
    } else {
        disk.remove(id);
    }
    write_disk_secrets(&disk)
}

/// Retrieves a password from the in-memory session cache or secure disk store.
pub fn get_password(target_id: &str) -> Option<String> {
    let id = target_id.trim();
    if id.is_empty() {
        return None;
    }

    if let Ok(guard) = session_map().lock() {
        if let Some(pwd) = guard.get(id) {
            return Some(pwd.clone());
        }
    }

    let _disk_guard = file_lock().lock().ok()?;
    let disk = read_disk_secrets();
    let encoded = disk.get(id)?;
    let plain = unprotect_secret(encoded).ok()?;

    if let Ok(mut guard) = session_map().lock() {
        guard.insert(id.to_string(), plain.clone());
    }
    Some(plain)
}

/// Returns true if a password is available in session memory or persisted on disk.
pub fn has_password(target_id: &str) -> bool {
    let id = target_id.trim();
    if id.is_empty() {
        return false;
    }
    if let Ok(guard) = session_map().lock() {
        if guard.contains_key(id) {
            return true;
        }
    }
    let Ok(_disk_guard) = file_lock().lock() else {
        return false;
    };
    read_disk_secrets().contains_key(id)
}

/// Removes a password from both session memory and disk.
pub fn delete_password(target_id: &str) -> Result<(), String> {
    let id = target_id.trim();
    if id.is_empty() {
        return Ok(());
    }
    if let Ok(mut guard) = session_map().lock() {
        guard.remove(id);
    }
    let _disk_guard = file_lock()
        .lock()
        .map_err(|_| "Secret store lock poisoned.".to_string())?;
    let mut disk = read_disk_secrets();
    if disk.remove(id).is_some() {
        write_disk_secrets(&disk)?;
    }
    Ok(())
}

/// Deletes stored passwords for targets no longer present in `valid_ids`.
pub fn prune_orphaned_passwords(valid_ids: &HashSet<String>) -> Result<(), String> {
    if let Ok(mut guard) = session_map().lock() {
        guard.retain(|id, _| valid_ids.contains(id));
    }
    let _disk_guard = file_lock()
        .lock()
        .map_err(|_| "Secret store lock poisoned.".to_string())?;
    let mut disk = read_disk_secrets();
    let before = disk.len();
    disk.retain(|id, _| valid_ids.contains(id));
    if disk.len() != before {
        write_disk_secrets(&disk)?;
    }
    Ok(())
}

/// Clears only the in-memory session cache (useful for tests or locking).
pub fn clear_session_passwords() {
    if let Ok(mut guard) = session_map().lock() {
        guard.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::paths::{USER_DATA_DIR_TEST_LOCK, clear_user_data_dir, set_user_data_dir};

    #[test]
    fn stores_loads_deletes_and_prunes_ssh_passwords() {
        let _guard = USER_DATA_DIR_TEST_LOCK.lock().unwrap();
        let tmp = tempfile::tempdir().unwrap();
        set_user_data_dir(tmp.path().to_path_buf());
        clear_session_passwords();

        set_password("vps-remembered", "s3cr3t!pass", true).unwrap();
        set_password("vps-session", "temp-only", false).unwrap();

        assert!(has_password("vps-remembered"));
        assert!(has_password("vps-session"));
        assert_eq!(
            get_password("vps-remembered").as_deref(),
            Some("s3cr3t!pass")
        );
        assert_eq!(get_password("vps-session").as_deref(), Some("temp-only"));

        // Verify disk file does not contain plaintext password
        let raw_disk = fs::read_to_string(secrets_path()).unwrap();
        assert!(!raw_disk.contains("s3cr3t!pass"));
        assert!(!raw_disk.contains("vps-session"));

        // Simulate app restart by clearing session memory; remembered password still loads
        clear_session_passwords();
        assert!(has_password("vps-remembered"));
        assert!(!has_password("vps-session"));
        assert_eq!(
            get_password("vps-remembered").as_deref(),
            Some("s3cr3t!pass")
        );

        // Prune orphans
        set_password("vps-orphan", "orphan-pass", true).unwrap();
        let valid: HashSet<String> = ["vps-remembered".to_string()].into_iter().collect();
        prune_orphaned_passwords(&valid).unwrap();
        assert!(has_password("vps-remembered"));
        assert!(!has_password("vps-orphan"));

        // Delete
        delete_password("vps-remembered").unwrap();
        assert!(!has_password("vps-remembered"));

        clear_session_passwords();
        clear_user_data_dir();
    }
}
