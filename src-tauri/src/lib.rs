pub mod commands;
pub mod events;
pub mod lifecycle;
pub mod platform;
pub mod state;

use platform::startup::{STARTUP_ARG, STARTUP_MINIMIZED_ARG};
use platform::window::{set_windows_app_user_model_id, show_main_window};
use state::AppState;

pub fn run() {
    set_windows_app_user_model_id();

    let args: Vec<String> = std::env::args().collect();
    let has_autostart = args.iter().any(|a| a == STARTUP_ARG);
    let has_minimized = args.iter().any(|a| a == STARTUP_MINIMIZED_ARG);

    let (app_state, stack_out_rx, stack_status_rx) = AppState::new();

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_notification::init())
        .manage(app_state.clone())
        .invoke_handler(tauri::generate_handler![
            commands::engine::engine_status,
            commands::engine::engine_info,
            commands::engine::engine_df,
            commands::engine::engine_stats_snapshot,
            commands::engine::engine_switch,
            commands::engine::engine_wsl_distros,
            commands::engine::engine_ssh_config_hosts,
            commands::engine::engine_ssh_test,
            commands::engine::engine_ssh_set_password,
            commands::engine::engine_ssh_clear_password,
            commands::engine::engine_ssh_set_passphrase,
            commands::engine::engine_ssh_clear_passphrase,
            commands::engine::engine_daemon_config_get,
            commands::engine::engine_daemon_config_save,
            commands::engine::engine_daemon_restart,
            commands::engine::engine_update_check,
            commands::engine::engine_update_start,
            commands::engine::engine_update_state,
            commands::engine::engine_update_dismiss_version,
            commands::containers::containers_list,
            commands::containers::containers_inspect,
            commands::containers::containers_start,
            commands::containers::containers_stop,
            commands::containers::containers_restart,
            commands::containers::containers_pause,
            commands::containers::containers_unpause,
            commands::containers::containers_remove,
            commands::containers::containers_create_and_start,
            commands::containers::containers_files_list,
            commands::containers::containers_file_read,
            commands::containers::containers_file_write,
            commands::containers::containers_file_delete,
            commands::containers::containers_file_mkdir,
            commands::containers::containers_file_rename,
            commands::containers::containers_file_export,
            commands::containers::containers_file_import,
            commands::containers::containers_changes,
            commands::containers::containers_top,
            commands::containers::containers_mounts,
            commands::containers::containers_health,
            commands::containers::containers_rename,
            commands::containers::containers_prune,
            commands::streams::logs_start,
            commands::streams::logs_stop,
            commands::streams::logs_multi_start,
            commands::streams::logs_multi_update,
            commands::streams::logs_multi_stop,
            commands::streams::logs_search,
            commands::streams::logs_summary,
            commands::streams::stats_start,
            commands::streams::stats_stop,
            commands::streams::exec_start,
            commands::streams::exec_input,
            commands::streams::exec_resize,
            commands::streams::exec_stop,
            commands::images::images_list,
            commands::images::images_inspect,
            commands::images::images_history,
            commands::images::images_tag,
            commands::images::images_pull,
            commands::images::images_remove,
            commands::images::images_prune,
            commands::volumes::volumes_list,
            commands::volumes::volumes_create,
            commands::volumes::volumes_inspect,
            commands::volumes::volumes_detail,
            commands::volumes::volumes_containers,
            commands::volumes::volumes_files_list,
            commands::volumes::volumes_file_read,
            commands::volumes::volumes_file_write,
            commands::volumes::volumes_file_delete,
            commands::volumes::volumes_file_mkdir,
            commands::volumes::volumes_file_rename,
            commands::volumes::volumes_file_export,
            commands::volumes::volumes_file_import,
            commands::volumes::volumes_exec_run,
            commands::volumes::volumes_exec_start,
            commands::volumes::volumes_export_archive,
            commands::volumes::volumes_import_archive,
            commands::volumes::volumes_clone,
            commands::volumes::volumes_remove,
            commands::volumes::volumes_prune,
            commands::networks::networks_list,
            commands::networks::networks_create,
            commands::networks::networks_inspect,
            commands::networks::networks_connect,
            commands::networks::networks_disconnect,
            commands::networks::networks_remove,
            commands::networks::networks_prune,
            commands::stacks::stacks_list,
            commands::stacks::stacks_get_files,
            commands::stacks::stacks_create,
            commands::stacks::stacks_update,
            commands::stacks::stacks_delete,
            commands::stacks::stacks_up,
            commands::stacks::stacks_down,
            commands::stacks::stacks_start,
            commands::stacks::stacks_stop,
            commands::stacks::stacks_restart,
            commands::stacks::stacks_pull,
            commands::stacks::stacks_cancel_op,
            commands::stacks::stacks_get_output,
            commands::stacks::stacks_pick_file,
            commands::tasks::tasks_cancel,
            commands::system::settings_get,
            commands::system::settings_update,
            commands::system::system_platform_info,
            commands::system::mcp_status,
            commands::system::mcp_generate_token,
            commands::system::mcp_approvals_list,
            commands::system::mcp_approval_respond,
            commands::system::window_theme_changed,
            commands::system::window_open_external,
            commands::system::cli_open_external_terminal,
            commands::system::cli_get_command,
            commands::system::host_reveal_path,
            commands::system::host_pick_upload_file,
            commands::system::host_pick_save_path,
            commands::system::host_save_text_file,
            commands::system::host_pick_ssh_key_file,
            commands::host_terminal::host_terminal_profiles,
            commands::host_terminal::host_terminal_start,
            commands::host_terminal::host_terminal_input,
            commands::host_terminal::host_terminal_resize,
            commands::host_terminal::host_terminal_stop,
            commands::host_terminal::host_terminal_open_external,
            commands::updater::updater_check,
            commands::updater::updater_install,
        ])
        .setup(move |app| {
            if commands::updater::has_updater_pubkey(app.config()) {
                app.handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())?;
            }
            lifecycle::setup_app(
                app,
                app_state,
                stack_out_rx,
                stack_status_rx,
                has_autostart,
                has_minimized,
            )
        })
        .on_window_event(lifecycle::handle_window_event)
        .run(tauri::generate_context!())
        .expect("error while running Dockyard");
}
