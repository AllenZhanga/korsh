use std::sync::Arc;

use bytes::Bytes;
use korsh_core::plugin::PluginInfo;
use korsh_core::session::{SessionConfig, SessionSummary};
use korsh_core::vault::HostEntry;
use korsh_core::KorshCore;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::State;
use tokio::sync::mpsc;

const MAX_COALESCE_BYTES: usize = 32 * 1024;

fn spawn_channel_forwarder(
    mut output_rx: mpsc::Receiver<Bytes>,
    on_output: Channel<InvokeResponseBody>,
) {
    tauri::async_runtime::spawn(async move {
        while let Some(first) = output_rx.recv().await {
            let mut buf = Vec::with_capacity(first.len().min(MAX_COALESCE_BYTES));
            buf.extend_from_slice(&first);

            // Coalesce immediately available chunks to reduce IPC overhead under heavy terminal output.
            while buf.len() < MAX_COALESCE_BYTES {
                match output_rx.try_recv() {
                    Ok(next) => buf.extend_from_slice(&next),
                    Err(_) => break,
                }
            }

            if on_output.send(InvokeResponseBody::Raw(buf)).is_err() {
                break;
            }
        }
    });
}

#[tauri::command]
pub async fn session_connect(
    core: State<'_, Arc<KorshCore>>,
    config: SessionConfig,
    on_output: Channel<InvokeResponseBody>,
) -> Result<SessionSummary, String> {
    let (summary, output_rx) = core
        .sessions()
        .connect_ssh(config)
        .await
        .map_err(|e| e.to_string())?;
    spawn_channel_forwarder(output_rx, on_output);
    Ok(summary)
}

#[tauri::command]
pub async fn session_connect_demo(
    core: State<'_, Arc<KorshCore>>,
    label: Option<String>,
    cols: u32,
    rows: u32,
    on_output: Channel<InvokeResponseBody>,
) -> Result<SessionSummary, String> {
    let (summary, output_rx) = core
        .sessions()
        .connect_loopback(label, cols, rows)
        .map_err(|e| e.to_string())?;
    spawn_channel_forwarder(output_rx, on_output);
    Ok(summary)
}

#[tauri::command]
pub async fn session_write(
    core: State<'_, Arc<KorshCore>>,
    session_id: String,
    data: Vec<u8>,
) -> Result<(), String> {
    core.sessions()
        .write(&session_id, Bytes::from(data))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_resize(
    core: State<'_, Arc<KorshCore>>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    core.sessions()
        .resize(&session_id, cols, rows)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_disconnect(
    core: State<'_, Arc<KorshCore>>,
    session_id: String,
) -> Result<(), String> {
    core.sessions()
        .disconnect(&session_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn session_list(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<SessionSummary>, String> {
    Ok(core.sessions().list())
}

#[tauri::command]
pub async fn vault_list_hosts(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<HostEntry>, String> {
    core.vault().list_hosts().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn plugin_list(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<PluginInfo>, String> {
    Ok(core.plugins().list())
}

#[tauri::command]
pub async fn command_dispatch(
    core: State<'_, Arc<KorshCore>>,
    command: String,
    params: serde_json::Value,
) -> Result<serde_json::Value, String> {
    core.commands()
        .dispatch(&command, params)
        .await
        .map_err(|e| e.to_string())
}
