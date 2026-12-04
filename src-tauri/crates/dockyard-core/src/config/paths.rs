use std::path::PathBuf;
use std::sync::RwLock;

static OVERRIDE_USER_DATA_DIR: RwLock<Option<PathBuf>> = RwLock::new(None);

#[cfg(test)]
pub static USER_DATA_DIR_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn set_user_data_dir(dir: PathBuf) {
    if let Ok(mut guard) = OVERRIDE_USER_DATA_DIR.write() {
        *guard = Some(dir);
    }
}

pub fn clear_user_data_dir() {
    if let Ok(mut guard) = OVERRIDE_USER_DATA_DIR.write() {
        *guard = None;
    }
}

pub fn get_user_data_dir() -> PathBuf {
    if let Ok(guard) = OVERRIDE_USER_DATA_DIR.read() {
        if let Some(ref dir) = *guard {
            return dir.clone();
        }
    }

    if let Ok(dir) = std::env::var("DOCKYARD_USER_DATA") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if let Ok(dir) = std::env::var("HARBORMASTER_USER_DATA") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }

    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            if exe_dir.join("portable.flag").exists() {
                return exe_dir.join("data");
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        if let Ok(app_data) = std::env::var("APPDATA") {
            if !app_data.trim().is_empty() {
                return PathBuf::from(app_data).join("dockyard");
            }
        }
        if let Ok(profile) = std::env::var("USERPROFILE") {
            return PathBuf::from(profile)
                .join("AppData")
                .join("Roaming")
                .join("dockyard");
        }
        PathBuf::from("dockyard")
    }

    #[cfg(target_os = "macos")]
    {
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home)
            .join("Library")
            .join("Application Support")
            .join("dockyard")
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        if let Ok(xdg) = std::env::var("XDG_CONFIG_HOME") {
            if !xdg.trim().is_empty() {
                return PathBuf::from(xdg).join("dockyard");
            }
        }
        let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
        PathBuf::from(home).join(".config").join("dockyard")
    }
}
