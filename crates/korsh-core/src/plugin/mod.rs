pub mod builtin;

use std::collections::HashMap;
use std::fmt;
use std::future::Future;
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};

use crate::bus::{CommandDispatcher, CoreEvent, EventBus};
use crate::error::{KorshError, Result};
use crate::session::{SessionManager, SessionSummary};
use crate::vault::{HostEntry, VaultService};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
pub enum Permission {
    #[serde(rename = "ssh.session:read")]
    SshSessionRead,
    #[serde(rename = "ssh.session:open")]
    SshSessionOpen,
    #[serde(rename = "ssh.channel:open")]
    SshChannelOpen,
    #[serde(rename = "vault.hosts:read")]
    VaultHostsRead,
    #[serde(rename = "vault.secrets:read")]
    VaultSecretsRead,
    #[serde(rename = "command:register")]
    CommandRegister,
    #[serde(rename = "ui.slot:*")]
    UiSlot,
    #[serde(rename = "net.listen")]
    NetListen,
}

impl fmt::Display for Permission {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            Self::SshSessionRead => "ssh.session:read",
            Self::SshSessionOpen => "ssh.session:open",
            Self::SshChannelOpen => "ssh.channel:open",
            Self::VaultHostsRead => "vault.hosts:read",
            Self::VaultSecretsRead => "vault.secrets:read",
            Self::CommandRegister => "command:register",
            Self::UiSlot => "ui.slot:*",
            Self::NetListen => "net.listen",
        };
        f.write_str(s)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginManifest {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub api_version: String,
    pub permissions: Vec<Permission>,
    pub builtin: bool,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PluginState {
    Registered,
    Active,
    Disabled,
    Failed,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PluginInfo {
    pub manifest: PluginManifest,
    pub state: PluginState,
    pub error: Option<String>,
}

/// Capability-checked microkernel handle injected into each plugin upon activation.
pub struct PluginContext {
    plugin_id: String,
    permissions: Vec<Permission>,
    bus: Arc<EventBus>,
    commands: Arc<CommandDispatcher>,
    sessions: Arc<SessionManager>,
    vault: Arc<VaultService>,
}

impl PluginContext {
    pub fn plugin_id(&self) -> &str {
        &self.plugin_id
    }

    pub fn has_permission(&self, perm: Permission) -> bool {
        self.permissions.contains(&perm)
    }

    pub fn require(&self, perm: Permission) -> Result<()> {
        if self.has_permission(perm) {
            Ok(())
        } else {
            Err(KorshError::PermissionDenied {
                plugin_id: self.plugin_id.clone(),
                permission: perm.to_string(),
            })
        }
    }

    pub fn register_command<F, Fut>(
        &self,
        id: impl Into<String>,
        description: impl Into<String>,
        handler: F,
    ) -> Result<()>
    where
        F: Fn(serde_json::Value) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<serde_json::Value>> + Send + 'static,
    {
        self.require(Permission::CommandRegister)?;
        self.commands.register(id, description, handler)
    }

    pub fn list_sessions(&self) -> Result<Vec<SessionSummary>> {
        self.require(Permission::SshSessionRead)?;
        Ok(self.sessions.list())
    }

    pub fn list_hosts(&self) -> Result<Vec<HostEntry>> {
        self.require(Permission::VaultHostsRead)?;
        self.vault.list_hosts()
    }

    pub fn bus(&self) -> &Arc<EventBus> {
        &self.bus
    }

    pub fn sessions(&self) -> &Arc<SessionManager> {
        &self.sessions
    }
}

pub trait KorshPlugin: Send + Sync {
    fn manifest(&self) -> PluginManifest;
    fn on_activate(&self, ctx: &PluginContext) -> Result<()>;
    fn on_deactivate(&self) -> Result<()> {
        Ok(())
    }
}

struct RegisteredPlugin {
    plugin: Arc<dyn KorshPlugin>,
    manifest: PluginManifest,
    state: PluginState,
    error: Option<String>,
}

/// Central plugin registry enforcing capability permissions and lifecycle transitions.
pub struct PluginRegistry {
    plugins: RwLock<HashMap<String, RegisteredPlugin>>,
    bus: Arc<EventBus>,
    commands: Arc<CommandDispatcher>,
    sessions: Arc<SessionManager>,
    vault: Arc<VaultService>,
}

impl PluginRegistry {
    pub fn new(
        bus: Arc<EventBus>,
        commands: Arc<CommandDispatcher>,
        sessions: Arc<SessionManager>,
        vault: Arc<VaultService>,
    ) -> Self {
        Self {
            plugins: RwLock::new(HashMap::new()),
            bus,
            commands,
            sessions,
            vault,
        }
    }

    pub fn register(&self, plugin: Arc<dyn KorshPlugin>) -> Result<()> {
        let manifest = plugin.manifest();
        let id = manifest.id.clone();
        if id.trim().is_empty() {
            return Err(KorshError::Plugin("plugin id cannot be empty".to_string()));
        }

        let mut guard = self
            .plugins
            .write()
            .map_err(|_| KorshError::Plugin("plugin registry lock poisoned".to_string()))?;
        guard.insert(
            id.clone(),
            RegisteredPlugin {
                plugin,
                manifest,
                state: PluginState::Registered,
                error: None,
            },
        );
        drop(guard);

        self.bus.publish(CoreEvent::PluginStateChanged {
            plugin_id: id,
            state: PluginState::Registered,
        });
        Ok(())
    }

    pub fn activate(&self, plugin_id: &str) -> Result<()> {
        let (plugin, manifest) = {
            let guard = self
                .plugins
                .read()
                .map_err(|_| KorshError::Plugin("plugin registry lock poisoned".to_string()))?;
            let entry = guard
                .get(plugin_id)
                .ok_or_else(|| KorshError::Plugin(format!("plugin `{plugin_id}` not found")))?;
            (Arc::clone(&entry.plugin), entry.manifest.clone())
        };

        let ctx = PluginContext {
            plugin_id: manifest.id.clone(),
            permissions: manifest.permissions.clone(),
            bus: Arc::clone(&self.bus),
            commands: Arc::clone(&self.commands),
            sessions: Arc::clone(&self.sessions),
            vault: Arc::clone(&self.vault),
        };

        let result = plugin.on_activate(&ctx);
        let mut guard = self
            .plugins
            .write()
            .map_err(|_| KorshError::Plugin("plugin registry lock poisoned".to_string()))?;

        if let Some(entry) = guard.get_mut(plugin_id) {
            match &result {
                Ok(()) => {
                    entry.state = PluginState::Active;
                    entry.error = None;
                }
                Err(err) => {
                    entry.state = PluginState::Failed;
                    entry.error = Some(err.to_string());
                }
            }
        }
        drop(guard);

        let state = if result.is_ok() {
            PluginState::Active
        } else {
            PluginState::Failed
        };
        self.bus.publish(CoreEvent::PluginStateChanged {
            plugin_id: plugin_id.to_string(),
            state,
        });

        result
    }

    pub fn deactivate(&self, plugin_id: &str) -> Result<()> {
        let plugin = {
            let guard = self
                .plugins
                .read()
                .map_err(|_| KorshError::Plugin("plugin registry lock poisoned".to_string()))?;
            let entry = guard
                .get(plugin_id)
                .ok_or_else(|| KorshError::Plugin(format!("plugin `{plugin_id}` not found")))?;
            Arc::clone(&entry.plugin)
        };

        plugin.on_deactivate()?;

        let mut guard = self
            .plugins
            .write()
            .map_err(|_| KorshError::Plugin("plugin registry lock poisoned".to_string()))?;
        if let Some(entry) = guard.get_mut(plugin_id) {
            entry.state = PluginState::Disabled;
            entry.error = None;
        }
        drop(guard);

        self.bus.publish(CoreEvent::PluginStateChanged {
            plugin_id: plugin_id.to_string(),
            state: PluginState::Disabled,
        });
        Ok(())
    }

    pub fn list(&self) -> Vec<PluginInfo> {
        let Ok(guard) = self.plugins.read() else {
            return Vec::new();
        };
        let mut list: Vec<PluginInfo> = guard
            .values()
            .map(|p| PluginInfo {
                manifest: p.manifest.clone(),
                state: p.state,
                error: p.error.clone(),
            })
            .collect();
        list.sort_by(|a, b| a.manifest.id.cmp(&b.manifest.id));
        list
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::MemorySecretStore;

    struct GreedyPlugin;

    impl KorshPlugin for GreedyPlugin {
        fn manifest(&self) -> PluginManifest {
            PluginManifest {
                id: "test.greedy".into(),
                name: "Greedy".into(),
                version: "0.1.0".into(),
                description: "Requests hosts without permission".into(),
                api_version: "0.1".into(),
                permissions: vec![Permission::CommandRegister],
                builtin: false,
            }
        }

        fn on_activate(&self, ctx: &PluginContext) -> Result<()> {
            // Attempting to read vault hosts without Permission::VaultHostsRead must fail.
            ctx.list_hosts().map(|_| ())
        }
    }

    #[test]
    fn enforces_capability_permissions_during_activation() {
        let bus = Arc::new(EventBus::new(32));
        let commands = Arc::new(CommandDispatcher::new());
        let sessions = Arc::new(SessionManager::new(Arc::clone(&bus)));
        let vault = Arc::new(VaultService::new_in_memory(Arc::new(MemorySecretStore::new())));
        let registry = PluginRegistry::new(bus, commands, sessions, vault);

        registry
            .register(Arc::new(GreedyPlugin))
            .expect("register plugin");
        let err = registry
            .activate("test.greedy")
            .expect_err("should fail permission check");
        assert!(matches!(err, KorshError::PermissionDenied { .. }));

        let info = registry.list();
        assert_eq!(info.len(), 1);
        assert_eq!(info[0].state, PluginState::Failed);
    }
}
