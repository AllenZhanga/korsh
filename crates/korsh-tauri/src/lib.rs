mod commands;

use std::sync::Arc;

use korsh_core::KorshCore;
use tauri::Emitter;
use tracing_subscriber::EnvFilter;

pub fn run() {
    let filter = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    let _ = tracing_subscriber::fmt().with_env_filter(filter).try_init();

    let core = Arc::new(KorshCore::new().expect("failed to initialize korsh-core microkernel"));
    let setup_core = Arc::clone(&core);

    tauri::Builder::default()
        .manage(core)
        .setup(move |app| {
            let app_handle = app.handle().clone();
            let mut rx = setup_core.bus().subscribe();

            tauri::async_runtime::spawn(async move {
                loop {
                    match rx.recv().await {
                        Ok(event) => {
                            let _ = app_handle.emit("korsh://bus", &event);
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(skipped)) => {
                            tracing::warn!(skipped, "korsh event bus bridge lagged");
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_runtime_info,
            commands::session_connect,
            commands::session_connect_saved_host,
            commands::session_write,
            commands::session_resize,
            commands::session_disconnect,
            commands::session_list,
            commands::vault_status,
            commands::vault_initialize,
            commands::vault_unlock,
            commands::vault_lock,
            commands::vault_reload,
            commands::vault_change_master_password,
            commands::vault_set_path,
            commands::vault_list_hosts,
            commands::vault_list_saved_hosts,
            commands::vault_upsert_saved_host,
            commands::vault_delete_saved_host,
            commands::vault_import_ssh_config_host,
            commands::vault_discover_ssh_keys,
            commands::plugin_list,
            commands::command_dispatch,
            commands::dialog_pick_upload_files,
            commands::dialog_pick_save_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Korsh desktop application");
}
