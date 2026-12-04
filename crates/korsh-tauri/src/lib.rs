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
            commands::session_connect,
            commands::session_connect_demo,
            commands::session_write,
            commands::session_resize,
            commands::session_disconnect,
            commands::session_list,
            commands::vault_list_hosts,
            commands::plugin_list,
            commands::command_dispatch,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Korsh desktop application");
}
