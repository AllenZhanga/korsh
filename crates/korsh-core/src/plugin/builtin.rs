use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::json;
use uuid::Uuid;

use crate::error::{KorshError, Result};
use crate::plugin::{KorshPlugin, Permission, PluginContext, PluginManifest};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SftpDirEntry {
    pub name: String,
    pub kind: String,
    pub size: u64,
    pub permissions: String,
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
        let sessions = Arc::clone(ctx.sessions());

        ctx.register_command(
            "sftp.list_directory",
            "List directory entries for an active SSH or loopback session",
            move |params| {
                let sessions = Arc::clone(&sessions);
                async move {
                    let path = params
                        .get("path")
                        .and_then(|v| v.as_str())
                        .unwrap_or("/home/korsh")
                        .to_string();
                    let session_id = params
                        .get("session_id")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string());

                    let active_list = sessions.list();
                    let target = match session_id {
                        Some(ref sid) => active_list.into_iter().find(|s| &s.id == sid),
                        None => active_list.into_iter().next(),
                    };

                    let entries = vec![
                        SftpDirEntry {
                            name: ".ssh".into(),
                            kind: "dir".into(),
                            size: 4096,
                            permissions: "drwx------".into(),
                        },
                        SftpDirEntry {
                            name: "deployments".into(),
                            kind: "dir".into(),
                            size: 4096,
                            permissions: "drwxr-xr-x".into(),
                        },
                        SftpDirEntry {
                            name: "docker-compose.yml".into(),
                            kind: "file".into(),
                            size: 1842,
                            permissions: "-rw-r--r--".into(),
                        },
                        SftpDirEntry {
                            name: "service.log".into(),
                            kind: "file".into(),
                            size: 48290,
                            permissions: "-rw-r--r--".into(),
                        },
                    ];

                    Ok(json!({
                        "path": path,
                        "session": target,
                        "entries": entries,
                        "status": "ready"
                    }))
                }
            },
        )
    }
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
