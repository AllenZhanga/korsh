use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::{Arc, RwLock};

use russh_sftp::client::SftpSession;
use russh_sftp::protocol::FileType;
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use uuid::Uuid;

use crate::error::{KorshError, Result};
use crate::plugin::{KorshPlugin, Permission, PluginContext, PluginManifest};
use crate::session::SessionManager;

const DEFAULT_MAX_READ_TEXT_BYTES: usize = 262_144;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SftpDirEntry {
    pub name: String,
    pub path: String,
    pub kind: String,
    pub size: u64,
    pub permissions: String,
    pub mtime: Option<u32>,
}

/// Built-in official SFTP capability plugin built on top of the standard Korsh plugin contract.
pub struct SftpBuiltinPlugin;

impl KorshPlugin for SftpBuiltinPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "korsh.sftp".to_string(),
            name: "SFTP File Browser".to_string(),
            version: "0.1.0".to_string(),
            description: "Inspect and transfer remote directories over SSH SFTP subsystem"
                .to_string(),
            api_version: "0.1".to_string(),
            permissions: vec![
                Permission::SshSessionRead,
                Permission::SshChannelOpen,
                Permission::CommandRegister,
                Permission::UiSlot,
            ],
            builtin: true,
        }
    }

    fn on_activate(&self, ctx: &PluginContext) -> Result<()> {
        ctx.require(Permission::SshChannelOpen)?;

        let sessions_list = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.list_directory",
            "List directory entries for an active SSH session",
            move |params| {
                let sessions = Arc::clone(&sessions_list);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let requested = params
                        .get("path")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .unwrap_or(".");

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    let resolved_path = if requested.is_empty() || requested == "." || requested == "~" {
                        match sftp.canonicalize(".").await {
                            Ok(p) => p.to_string(),
                            Err(err) => {
                                sessions.reset_sftp(&session_id).await;
                                return Err(KorshError::Ssh(format!(
                                    "SFTP canonicalize failed: {err}"
                                )));
                            }
                        }
                    } else {
                        match sftp.canonicalize(requested).await {
                            Ok(p) => p.to_string(),
                            Err(_) => requested.to_string(),
                        }
                    };

                    let read_dir = match sftp.read_dir(&resolved_path).await {
                        Ok(rd) => rd,
                        Err(err) => {
                            if matches!(err, russh_sftp::client::error::Error::IO(_)) {
                                sessions.reset_sftp(&session_id).await;
                            }
                            return Err(KorshError::Ssh(format!(
                                "SFTP read_dir `{resolved_path}` failed: {err}"
                            )));
                        }
                    };

                    let mut entries: Vec<SftpDirEntry> = read_dir
                        .map(|entry| {
                            let meta = entry.metadata();
                            let file_type = entry.file_type();
                            let kind = match file_type {
                                FileType::Dir => "dir",
                                FileType::File => "file",
                                FileType::Symlink => "symlink",
                                FileType::Other => "other",
                            }
                            .to_string();
                            let name = entry.file_name().to_string();
                            let full_path = join_remote_path(&resolved_path, &name);
                            let permissions = format_unix_permissions(file_type, meta.permissions);
                            SftpDirEntry {
                                name,
                                path: full_path,
                                kind,
                                size: meta.len(),
                                permissions,
                                mtime: meta.mtime,
                            }
                        })
                        .collect();

                    entries.sort_by(|a, b| {
                        let a_is_dir = a.kind == "dir";
                        let b_is_dir = b.kind == "dir";
                        b_is_dir
                            .cmp(&a_is_dir)
                            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
                    });

                    Ok(json!({
                        "path": resolved_path,
                        "entries": entries,
                        "status": "ready"
                    }))
                }
            },
        )?;

        let sessions_mkdir = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.mkdir",
            "Create a remote directory over SFTP",
            move |params| {
                let sessions = Arc::clone(&sessions_mkdir);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let path = require_str(&params, "path")?;
                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    if let Err(err) = sftp.create_dir(&path).await {
                        reset_if_io(&sessions, &session_id, &err).await;
                        return Err(KorshError::Ssh(format!("SFTP mkdir failed: {err}")));
                    }
                    Ok(json!({ "path": path, "ok": true }))
                }
            },
        )?;

        let sessions_rename = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.rename",
            "Rename or move a remote file/directory over SFTP",
            move |params| {
                let sessions = Arc::clone(&sessions_rename);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let old_path = require_str(&params, "old_path")?;
                    let new_path = require_str(&params, "new_path")?;
                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    if let Err(err) = sftp.rename(&old_path, &new_path).await {
                        reset_if_io(&sessions, &session_id, &err).await;
                        return Err(KorshError::Ssh(format!("SFTP rename failed: {err}")));
                    }
                    Ok(json!({ "old_path": old_path, "new_path": new_path, "ok": true }))
                }
            },
        )?;

        let sessions_delete = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.delete",
            "Delete a remote file or directory over SFTP",
            move |params| {
                let sessions = Arc::clone(&sessions_delete);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let path = require_str(&params, "path")?;
                    let kind = params
                        .get("kind")
                        .and_then(|v| v.as_str())
                        .unwrap_or("file");
                    let recursive = params
                        .get("recursive")
                        .and_then(|v| v.as_bool())
                        .unwrap_or(true);

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    if kind == "dir" {
                        if let Err(err) = sftp.remove_dir(&path).await {
                            if recursive {
                                remove_dir_recursive(&sftp, &path, 0).await?;
                            } else {
                                reset_if_io(&sessions, &session_id, &err).await;
                                return Err(KorshError::Ssh(format!("SFTP rmdir failed: {err}")));
                            }
                        }
                    } else if let Err(err) = sftp.remove_file(&path).await {
                        reset_if_io(&sessions, &session_id, &err).await;
                        return Err(KorshError::Ssh(format!("SFTP remove failed: {err}")));
                    }

                    Ok(json!({ "path": path, "ok": true }))
                }
            },
        )?;

        let sessions_upload = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.upload_file",
            "Upload a local file to a remote SFTP path",
            move |params| {
                let sessions = Arc::clone(&sessions_upload);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let local_path = require_str(&params, "local_path")?;
                    let remote_path = require_str(&params, "remote_path")?;

                    let mut local_file = tokio::fs::File::open(&local_path).await.map_err(|e| {
                        KorshError::Io(std::io::Error::new(
                            e.kind(),
                            format!("failed to open local file `{local_path}`: {e}"),
                        ))
                    })?;

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    let mut remote_file = match sftp.create(&remote_path).await {
                        Ok(f) => f,
                        Err(err) => {
                            reset_if_io(&sessions, &session_id, &err).await;
                            return Err(KorshError::Ssh(format!(
                                "SFTP create `{remote_path}` failed: {err}"
                            )));
                        }
                    };

                    let bytes_transferred = tokio::io::copy(&mut local_file, &mut remote_file)
                        .await
                        .map_err(|e| KorshError::Ssh(format!("SFTP upload stream failed: {e}")))?;

                    remote_file
                        .flush()
                        .await
                        .map_err(|e| KorshError::Ssh(format!("SFTP flush failed: {e}")))?;
                    remote_file
                        .close()
                        .await
                        .map_err(|e| KorshError::Ssh(format!("SFTP close failed: {e}")))?;

                    Ok(json!({
                        "local_path": local_path,
                        "remote_path": remote_path,
                        "bytes_transferred": bytes_transferred
                    }))
                }
            },
        )?;

        let sessions_download = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.download_file",
            "Download a remote SFTP file to a local path",
            move |params| {
                let sessions = Arc::clone(&sessions_download);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let remote_path = require_str(&params, "remote_path")?;
                    let local_path = require_str(&params, "local_path")?;

                    if let Some(parent) = Path::new(&local_path).parent() {
                        if !parent.as_os_str().is_empty() {
                            tokio::fs::create_dir_all(parent).await?;
                        }
                    }

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    let mut remote_file = match sftp.open(&remote_path).await {
                        Ok(f) => f,
                        Err(err) => {
                            reset_if_io(&sessions, &session_id, &err).await;
                            return Err(KorshError::Ssh(format!(
                                "SFTP open `{remote_path}` failed: {err}"
                            )));
                        }
                    };

                    let mut local_file = tokio::fs::File::create(&local_path).await?;
                    let bytes_transferred = tokio::io::copy(&mut remote_file, &mut local_file)
                        .await
                        .map_err(|e| KorshError::Ssh(format!("SFTP download stream failed: {e}")))?;

                    local_file.flush().await?;
                    let _ = remote_file.close().await;

                    Ok(json!({
                        "remote_path": remote_path,
                        "local_path": local_path,
                        "bytes_transferred": bytes_transferred
                    }))
                }
            },
        )?;

        let sessions_read = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.read_text",
            "Read UTF-8 text content of a remote file over SFTP",
            move |params| {
                let sessions = Arc::clone(&sessions_read);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let path = require_str(&params, "path")?;
                    let max_bytes = params
                        .get("max_bytes")
                        .and_then(|v| v.as_u64())
                        .map(|n| (n as usize).clamp(1024, 2 * 1024 * 1024))
                        .unwrap_or(DEFAULT_MAX_READ_TEXT_BYTES);

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    let file = match sftp.open(&path).await {
                        Ok(f) => f,
                        Err(err) => {
                            reset_if_io(&sessions, &session_id, &err).await;
                            return Err(KorshError::Ssh(format!("SFTP open `{path}` failed: {err}")));
                        }
                    };

                    let mut buf = Vec::new();
                    let mut limited = file.take((max_bytes + 1) as u64);
                    limited
                        .read_to_end(&mut buf)
                        .await
                        .map_err(|e| KorshError::Ssh(format!("SFTP read failed: {e}")))?;

                    let truncated = buf.len() > max_bytes;
                    if truncated {
                        buf.truncate(max_bytes);
                    }

                    let content = String::from_utf8(buf).map_err(|_| {
                        KorshError::InvalidParams(
                            "File appears to be binary (not valid UTF-8 text)".to_string(),
                        )
                    })?;
                    let size = content.len();

                    Ok(json!({
                        "path": path,
                        "content": content,
                        "size": size,
                        "truncated": truncated
                    }))
                }
            },
        )?;

        let sessions_write = Arc::clone(ctx.sessions());
        ctx.register_command(
            "sftp.write_text",
            "Write UTF-8 text content to a remote file over SFTP",
            move |params| {
                let sessions = Arc::clone(&sessions_write);
                async move {
                    let session_id = resolve_session_id(&params)?;
                    let path = require_str(&params, "path")?;
                    let content = params
                        .get("content")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| KorshError::InvalidParams("missing `content`".to_string()))?;

                    let sftp = sessions.get_or_open_sftp(&session_id).await?;
                    if let Err(err) = sftp.write(&path, content.as_bytes()).await {
                        reset_if_io(&sessions, &session_id, &err).await;
                        return Err(KorshError::Ssh(format!("SFTP write `{path}` failed: {err}")));
                    }

                    Ok(json!({
                        "path": path,
                        "bytes_written": content.len()
                    }))
                }
            },
        )
    }
}

fn resolve_session_id(params: &serde_json::Value) -> Result<String> {
    params
        .get("session_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .ok_or_else(|| KorshError::InvalidParams("missing `session_id`".to_string()))
}

fn require_str(params: &serde_json::Value, key: &str) -> Result<String> {
    params
        .get(key)
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .ok_or_else(|| KorshError::InvalidParams(format!("missing `{key}`")))
}

fn join_remote_path(parent: &str, name: &str) -> String {
    if parent == "/" {
        format!("/{name}")
    } else if parent.ends_with('/') {
        format!("{parent}{name}")
    } else {
        format!("{parent}/{name}")
    }
}

fn format_unix_permissions(file_type: FileType, mode: Option<u32>) -> String {
    let type_char = match file_type {
        FileType::Dir => 'd',
        FileType::Symlink => 'l',
        _ => '-',
    };
    let Some(bits) = mode else {
        return format!("{type_char}---------");
    };
    let mut out = String::with_capacity(10);
    out.push(type_char);
    let flags = [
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
    for (mask, ch) in flags {
        out.push(if bits & mask != 0 { ch } else { '-' });
    }
    out
}

async fn reset_if_io(
    sessions: &SessionManager,
    session_id: &str,
    err: &russh_sftp::client::error::Error,
) {
    if matches!(err, russh_sftp::client::error::Error::IO(_)) {
        sessions.reset_sftp(session_id).await;
    }
}

fn remove_dir_recursive<'a>(
    sftp: &'a Arc<SftpSession>,
    path: &'a str,
    depth: usize,
) -> Pin<Box<dyn Future<Output = Result<()>> + Send + 'a>> {
    Box::pin(async move {
        if depth > 16 {
            return Err(KorshError::Ssh(
                "Recursive delete exceeded maximum depth (16)".to_string(),
            ));
        }

        let entries: Vec<(String, bool)> = sftp
            .read_dir(path)
            .await
            .map_err(|e| KorshError::Ssh(format!("SFTP read_dir `{path}` failed: {e}")))?
            .map(|entry| {
                let child = join_remote_path(path, entry.file_name().as_ref());
                (child, entry.file_type() == FileType::Dir)
            })
            .collect();

        for (child, is_dir) in entries {
            if is_dir {
                remove_dir_recursive(sftp, &child, depth + 1).await?;
            } else {
                sftp.remove_file(&child)
                    .await
                    .map_err(|e| KorshError::Ssh(format!("SFTP remove `{child}` failed: {e}")))?;
            }
        }

        sftp.remove_dir(path)
            .await
            .map_err(|e| KorshError::Ssh(format!("SFTP rmdir `{path}` failed: {e}")))?;
        Ok(())
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TunnelKind {
    Local,
    Remote,
    Dynamic,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TunnelDescriptor {
    pub id: String,
    pub name: String,
    pub kind: TunnelKind,
    pub bind_addr: String,
    pub target_addr: String,
    pub session_id: Option<String>,
    pub active: bool,
}

/// Built-in official port-forwarding plugin implementing Korsh's plugin protocol.
pub struct TunnelsBuiltinPlugin {
    rules: Arc<RwLock<Vec<TunnelDescriptor>>>,
}

impl TunnelsBuiltinPlugin {
    pub fn new() -> Self {
        Self {
            rules: Arc::new(RwLock::new(vec![TunnelDescriptor {
                id: "tunnel-default-pg".to_string(),
                name: "Postgres Staging".to_string(),
                kind: TunnelKind::Local,
                bind_addr: "127.0.0.1:15432".to_string(),
                target_addr: "10.0.4.18:5432".to_string(),
                session_id: None,
                active: false,
            }])),
        }
    }
}

impl Default for TunnelsBuiltinPlugin {
    fn default() -> Self {
        Self::new()
    }
}

impl KorshPlugin for TunnelsBuiltinPlugin {
    fn manifest(&self) -> PluginManifest {
        PluginManifest {
            id: "korsh.tunnels".to_string(),
            name: "Port Forwarding".to_string(),
            version: "0.1.0".to_string(),
            description: "Manage local, remote, and dynamic SOCKS5 SSH tunnels".to_string(),
            api_version: "0.1".to_string(),
            permissions: vec![
                Permission::SshSessionRead,
                Permission::CommandRegister,
                Permission::UiSlot,
                Permission::NetListen,
            ],
            builtin: true,
        }
    }

    fn on_activate(&self, ctx: &PluginContext) -> Result<()> {
        ctx.require(Permission::NetListen)?;

        let rules_list = Arc::clone(&self.rules);
        ctx.register_command("tunnels.list", "List configured SSH tunnel rules", move |_| {
            let rules_list = Arc::clone(&rules_list);
            async move {
                let guard = rules_list
                    .read()
                    .map_err(|_| KorshError::Plugin("tunnels lock poisoned".to_string()))?;
                Ok(json!({ "tunnels": *guard }))
            }
        })?;

        let rules_create = Arc::clone(&self.rules);
        ctx.register_command(
            "tunnels.create",
            "Create a new SSH port-forwarding rule",
            move |params| {
                let rules_create = Arc::clone(&rules_create);
                async move {
                    let name = params
                        .get("name")
                        .and_then(|v| v.as_str())
                        .filter(|s| !s.trim().is_empty())
                        .unwrap_or("Custom Tunnel")
                        .to_string();
                    let kind = params
                        .get("kind")
                        .and_then(|v| serde_json::from_value::<TunnelKind>(v.clone()).ok())
                        .unwrap_or(TunnelKind::Local);
                    let bind_addr = params
                        .get("bind_addr")
                        .and_then(|v| v.as_str())
                        .ok_or_else(|| {
                            KorshError::InvalidParams("missing `bind_addr`".to_string())
                        })?
                        .to_string();
                    let target_addr = params
                        .get("target_addr")
                        .and_then(|v| v.as_str())
                        .unwrap_or("127.0.0.1:80")
                        .to_string();
                    let session_id = params
                        .get("session_id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());

                    let created = TunnelDescriptor {
                        id: format!("tunnel-{}", &Uuid::new_v4().to_string()[..8]),
                        name,
                        kind,
                        bind_addr,
                        target_addr,
                        session_id,
                        active: true,
                    };

                    let mut guard = rules_create
                        .write()
                        .map_err(|_| KorshError::Plugin("tunnels lock poisoned".to_string()))?;
                    guard.push(created.clone());
                    Ok(json!({ "tunnel": created, "tunnels": *guard }))
                }
            },
        )
    }
}
