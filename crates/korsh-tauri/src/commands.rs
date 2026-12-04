use std::sync::Arc;

use bytes::Bytes;
use korsh_core::error::{HostKeyChallenge, KorshError};
use korsh_core::plugin::PluginInfo;
use korsh_core::session::{HostKeyPolicy, SessionConfig, SessionSummary};
use korsh_core::vault::{HostEntry, SavedHost, SavedHostInput, VaultStatus};
use korsh_core::KorshCore;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeBody, InvokeResponseBody, Request};
use tauri::State;
use tokio::sync::mpsc;

const MAX_COALESCE_BYTES: usize = 32 * 1024;

#[derive(Debug, Serialize)]
pub struct CommandError {
    pub code: String,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host_key: Option<HostKeyChallenge>,
}

impl CommandError {
    fn invalid(message: impl Into<String>) -> Self {
        Self {
            code: "invalid_params".to_string(),
            message: message.into(),
            host_key: None,
        }
    }
}

impl From<KorshError> for CommandError {
    fn from(err: KorshError) -> Self {
        match err {
            KorshError::HostKeyVerificationRequired(challenge) => Self {
                code: "host_key_verification_required".to_string(),
                message: format!(
                    "Host key verification required for {}:{} ({})",
                    challenge.host, challenge.port, challenge.fingerprint
                ),
                host_key: Some(challenge),
            },
            KorshError::AuthFailed(message) => Self {
                code: "auth_failed".to_string(),
                message,
                host_key: None,
            },
            KorshError::Vault(message) => Self {
                code: "vault_error".to_string(),
                message,
                host_key: None,
            },
            KorshError::SessionNotFound(message) => Self {
                code: "session_not_found".to_string(),
                message,
                host_key: None,
            },
            KorshError::ConfigParse(message) => Self {
                code: "config_parse".to_string(),
                message,
                host_key: None,
            },
            KorshError::InvalidParams(message) => Self {
                code: "invalid_params".to_string(),
                message,
                host_key: None,
            },
            other => Self {
                code: "ssh_error".to_string(),
                message: other.to_string(),
                host_key: None,
            },
        }
    }
}

#[derive(Debug, Serialize)]
pub struct AppRuntimeInfo {
    pub platform: &'static str,
    pub webkit_dmabuf_disabled: bool,
    pub default_renderer: &'static str,
}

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
pub fn app_runtime_info() -> AppRuntimeInfo {
    let webkit_dmabuf_disabled =
        std::env::var("WEBKIT_DISABLE_DMABUF_RENDERER").ok().as_deref() == Some("1");
    AppRuntimeInfo {
        platform: std::env::consts::OS,
        webkit_dmabuf_disabled,
        default_renderer: if cfg!(target_os = "linux") {
            "dom"
        } else {
            "webgl"
        },
    }
}

#[tauri::command]
pub async fn session_connect(
    core: State<'_, Arc<KorshCore>>,
    config: SessionConfig,
    on_output: Channel<InvokeResponseBody>,
) -> Result<SessionSummary, CommandError> {
    let (summary, output_rx) = core
        .sessions()
        .connect_ssh(config)
        .await
        .map_err(CommandError::from)?;
    spawn_channel_forwarder(output_rx, on_output);
    Ok(summary)
}

#[tauri::command]
pub async fn session_connect_saved_host(
    core: State<'_, Arc<KorshCore>>,
    host_id: String,
    override_secret: Option<String>,
    host_key_policy: Option<HostKeyPolicy>,
    cols: Option<u32>,
    rows: Option<u32>,
    on_output: Channel<InvokeResponseBody>,
) -> Result<SessionSummary, CommandError> {
    let (saved_host, config) = core
        .vault()
        .build_session_config_for_saved_host(
            &host_id,
            override_secret,
            host_key_policy.unwrap_or_default(),
            cols.unwrap_or(80),
            rows.unwrap_or(24),
        )
        .map_err(CommandError::from)?;

    let (mut summary, output_rx) = core
        .sessions()
        .connect_ssh(config)
        .await
        .map_err(CommandError::from)?;

    let _ = core.vault().mark_host_connected(&host_id);
    summary.label = saved_host.name;
    spawn_channel_forwarder(output_rx, on_output);
    Ok(summary)
}

#[tauri::command]
pub async fn session_write(
    core: State<'_, Arc<KorshCore>>,
    request: Request<'_>,
) -> Result<(), CommandError> {
    match request.body() {
        InvokeBody::Raw(bytes) => {
            let session_id = request
                .headers()
                .get("x-korsh-session-id")
                .and_then(|v| v.to_str().ok())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| CommandError::invalid("missing x-korsh-session-id header"))?;

            core.sessions()
                .write(session_id, Bytes::copy_from_slice(bytes))
                .map_err(CommandError::from)
        }
        InvokeBody::Json(val) => {
            let session_id = val
                .get("sessionId")
                .or_else(|| val.get("session_id"))
                .and_then(|v| v.as_str())
                .ok_or_else(|| CommandError::invalid("missing sessionId in JSON body"))?;
            let data = val
                .get("data")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|x| x.as_u64().map(|n| n as u8))
                        .collect::<Vec<u8>>()
                })
                .ok_or_else(|| CommandError::invalid("missing data byte array"))?;

            core.sessions()
                .write(session_id, Bytes::from(data))
                .map_err(CommandError::from)
        }
    }
}

#[tauri::command]
pub async fn session_resize(
    core: State<'_, Arc<KorshCore>>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), CommandError> {
    core.sessions()
        .resize(&session_id, cols, rows)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn session_disconnect(
    core: State<'_, Arc<KorshCore>>,
    session_id: String,
) -> Result<(), CommandError> {
    core.sessions()
        .disconnect(&session_id)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn session_list(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<SessionSummary>, CommandError> {
    Ok(core.sessions().list())
}

#[tauri::command]
pub async fn vault_status(core: State<'_, Arc<KorshCore>>) -> Result<VaultStatus, CommandError> {
    core.vault().vault_status().map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_initialize(
    core: State<'_, Arc<KorshCore>>,
    master_password: String,
    custom_path: Option<String>,
) -> Result<VaultStatus, CommandError> {
    core.vault()
        .vault_initialize(&master_password, custom_path.as_deref())
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_unlock(
    core: State<'_, Arc<KorshCore>>,
    master_password: String,
) -> Result<VaultStatus, CommandError> {
    core.vault()
        .vault_unlock(&master_password)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_lock(core: State<'_, Arc<KorshCore>>) -> Result<VaultStatus, CommandError> {
    core.vault().vault_lock().map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_reload(core: State<'_, Arc<KorshCore>>) -> Result<VaultStatus, CommandError> {
    core.vault().vault_reload().map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_change_master_password(
    core: State<'_, Arc<KorshCore>>,
    current_password: String,
    new_password: String,
) -> Result<VaultStatus, CommandError> {
    core.vault()
        .vault_change_master_password(&current_password, &new_password)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_set_path(
    core: State<'_, Arc<KorshCore>>,
    new_path: String,
    migrate_existing: bool,
) -> Result<VaultStatus, CommandError> {
    core.vault()
        .vault_set_path(&new_path, migrate_existing)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_list_hosts(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<HostEntry>, CommandError> {
    core.vault().list_hosts().map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_list_saved_hosts(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<SavedHost>, CommandError> {
    core.vault().list_saved_hosts().map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_upsert_saved_host(
    core: State<'_, Arc<KorshCore>>,
    input: SavedHostInput,
) -> Result<SavedHost, CommandError> {
    core.vault()
        .upsert_saved_host(input)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_delete_saved_host(
    core: State<'_, Arc<KorshCore>>,
    id: String,
) -> Result<bool, CommandError> {
    core.vault()
        .delete_saved_host(&id)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_import_ssh_config_host(
    core: State<'_, Arc<KorshCore>>,
    alias: String,
) -> Result<SavedHost, CommandError> {
    core.vault()
        .import_ssh_config_host(&alias)
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn vault_discover_ssh_keys(core: State<'_, Arc<KorshCore>>) -> Result<Vec<String>, CommandError> {
    Ok(core.vault().discover_local_ssh_keys())
}

#[tauri::command]
pub async fn plugin_list(
    core: State<'_, Arc<KorshCore>>,
) -> Result<Vec<PluginInfo>, CommandError> {
    Ok(core.plugins().list())
}

#[tauri::command]
pub async fn command_dispatch(
    core: State<'_, Arc<KorshCore>>,
    command: String,
    params: serde_json::Value,
) -> Result<serde_json::Value, CommandError> {
    core.commands()
        .dispatch(&command, params)
        .await
        .map_err(CommandError::from)
}

#[tauri::command]
pub async fn dialog_pick_upload_files() -> Result<Vec<String>, CommandError> {
    let files = rfd::AsyncFileDialog::new()
        .set_title("Upload file(s) via SFTP")
        .pick_files()
        .await;
    Ok(files
        .unwrap_or_default()
        .into_iter()
        .map(|f| f.path().to_string_lossy().to_string())
        .collect())
}

#[tauri::command]
pub async fn dialog_pick_save_path(default_name: String) -> Result<Option<String>, CommandError> {
    let file = rfd::AsyncFileDialog::new()
        .set_title("Download file as...")
        .set_file_name(&default_name)
        .save_file()
        .await;
    Ok(file.map(|f| f.path().to_string_lossy().to_string()))
}
