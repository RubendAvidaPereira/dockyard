use serde::Serialize;

pub const STARTUP_ARG: &str = "--autostart";
pub const STARTUP_MINIMIZED_ARG: &str = "--minimized";
#[cfg(target_os = "windows")]
const RUN_KEY_PATH: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const RUN_VALUE_NAME: &str = "Dockyard";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplyStartupResult {
    pub applied: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

pub fn build_startup_command(exe_path: &str, start_minimized: bool) -> String {
    if start_minimized {
        format!("\"{exe_path}\" {STARTUP_ARG} {STARTUP_MINIMIZED_ARG}")
    } else {
        format!("\"{exe_path}\" {STARTUP_ARG}")
    }
}

pub fn build_linux_autostart_desktop_entry(exe_path: &str, start_minimized: bool) -> String {
    let exec = build_startup_command(exe_path, start_minimized);
    format!(
        "[Desktop Entry]\n\
         Type=Application\n\
         Version=1.0\n\
         Name=Dockyard\n\
         Comment=Fast, native Docker Engine UI and MCP server\n\
         Exec={exec}\n\
         Icon=dockyard\n\
         StartupWMClass=Dockyard\n\
         Terminal=false\n\
         Categories=Development;System;\n\
         X-GNOME-Autostart-enabled=true\n"
    )
}

#[cfg(target_os = "linux")]
fn linux_autostart_file_path() -> std::path::PathBuf {
    let config_dir = std::env::var("XDG_CONFIG_HOME")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            let home = std::env::var("HOME").unwrap_or_else(|_| ".".to_string());
            std::path::PathBuf::from(home).join(".config")
        });
    config_dir.join("autostart").join("dockyard.desktop")
}

#[cfg(target_os = "linux")]
fn update_linux_autostart(enabled: bool, start_minimized: bool) -> ApplyStartupResult {
    let desktop_path = linux_autostart_file_path();
    let res = if enabled {
        let Some(target_exe) = std::env::current_exe()
            .ok()
            .map(|p| p.to_string_lossy().into_owned())
        else {
            return ApplyStartupResult {
                applied: false,
                reason: Some("error".to_string()),
            };
        };
        let content = build_linux_autostart_desktop_entry(&target_exe, start_minimized);
        desktop_path
            .parent()
            .map(std::fs::create_dir_all)
            .transpose()
            .and_then(|_| std::fs::write(&desktop_path, content))
    } else {
        match std::fs::remove_file(&desktop_path) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    };

    match res {
        Ok(()) => ApplyStartupResult {
            applied: true,
            reason: None,
        },
        Err(e) => {
            eprintln!("[Dockyard] Failed to update Linux autostart entry: {e}");
            ApplyStartupResult {
                applied: false,
                reason: Some("error".to_string()),
            }
        }
    }
}

#[cfg(target_os = "windows")]
fn update_windows_run_key(enabled: bool, start_minimized: bool) -> ApplyStartupResult {
    use winreg::RegKey;
    use winreg::enums::HKEY_CURRENT_USER;

    let Some(target_exe) = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().into_owned())
    else {
        return ApplyStartupResult {
            applied: false,
            reason: Some("error".to_string()),
        };
    };

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let res = if enabled {
        hkcu.create_subkey(RUN_KEY_PATH).and_then(|(key, _)| {
            let cmd = build_startup_command(&target_exe, start_minimized);
            key.set_value(RUN_VALUE_NAME, &cmd)
        })
    } else {
        match hkcu.open_subkey_with_flags(RUN_KEY_PATH, winreg::enums::KEY_SET_VALUE) {
            Ok(key) => match key.delete_value(RUN_VALUE_NAME) {
                Ok(()) => Ok(()),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
                Err(e) => Err(e),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    };

    match res {
        Ok(()) => ApplyStartupResult {
            applied: true,
            reason: None,
        },
        Err(e) => {
            eprintln!("[Dockyard] Failed to update login item settings: {e}");
            ApplyStartupResult {
                applied: false,
                reason: Some("error".to_string()),
            }
        }
    }
}

pub fn apply_launch_at_startup(enabled: bool, start_minimized: bool) -> ApplyStartupResult {
    #[cfg(not(any(target_os = "windows", target_os = "linux")))]
    {
        let _ = (enabled, start_minimized);
        ApplyStartupResult {
            applied: false,
            reason: Some("unsupported-platform".to_string()),
        }
    }

    #[cfg(target_os = "windows")]
    {
        if cfg!(debug_assertions) {
            return ApplyStartupResult {
                applied: false,
                reason: Some("dev-mode".to_string()),
            };
        }
        update_windows_run_key(enabled, start_minimized)
    }

    #[cfg(target_os = "linux")]
    {
        if cfg!(debug_assertions) {
            return ApplyStartupResult {
                applied: false,
                reason: Some("dev-mode".to_string()),
            };
        }
        update_linux_autostart(enabled, start_minimized)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_startup_registry_command() {
        assert_eq!(
            build_startup_command(r"C:\Program Files\Dockyard\Dockyard.exe", false),
            r#""C:\Program Files\Dockyard\Dockyard.exe" --autostart"#
        );
        assert_eq!(
            build_startup_command(r"C:\Program Files\Dockyard\Dockyard.exe", true),
            r#""C:\Program Files\Dockyard\Dockyard.exe" --autostart --minimized"#
        );
    }

    #[test]
    fn formats_linux_autostart_desktop_entry() {
        let entry = build_linux_autostart_desktop_entry("/usr/bin/dockyard", true);
        assert!(entry.contains("[Desktop Entry]"));
        assert!(entry.contains("Exec=\"/usr/bin/dockyard\" --autostart --minimized"));
        assert!(entry.contains("StartupWMClass=Dockyard"));
        assert!(entry.contains("X-GNOME-Autostart-enabled=true"));
    }
}
