#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if std::env::var_os("DOCKYARD_SSH_ASKPASS").is_some() {
        dockyard_core::infrastructure::ssh::run_askpass_helper();
    }
    dockyard_core::infrastructure::ssh::enable_self_askpass();
    dockyard_lib::run();
}
