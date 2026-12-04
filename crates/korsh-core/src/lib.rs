pub mod bus;
pub mod error;
pub mod plugin;
pub mod session;
pub mod vault;

use std::sync::Arc;

use bus::{CommandDispatcher, EventBus};
use error::Result;
use plugin::builtin::{SftpBuiltinPlugin, TunnelsBuiltinPlugin};
use plugin::PluginRegistry;
use session::SessionManager;
use vault::{MemorySecretStore, OsKeyringStore, SecretStore, VaultService};

/// Top-level headless facade for the Korsh SSH microkernel.
pub struct KorshCore {
    pub bus: Arc<EventBus>,
    pub commands: Arc<CommandDispatcher>,
    pub vault: Arc<VaultService>,
    pub sessions: Arc<SessionManager>,
    pub plugins: Arc<PluginRegistry>,
}

impl KorshCore {
    /// Create a production microkernel instance backed by the OS native credential store.
    pub fn new() -> Result<Self> {
        let vault = VaultService::new(Arc::new(OsKeyringStore::default()))?;
        Self::with_vault(vault)
    }

    /// Create an isolated in-memory microkernel instance suited for tests and headless tooling.
    pub fn new_in_memory() -> Result<Self> {
        let vault = VaultService::new_in_memory(Arc::new(MemorySecretStore::new()));
        Self::with_vault(vault)
    }

    pub fn with_secret_store(secret_store: Arc<dyn SecretStore>) -> Result<Self> {
        let vault = VaultService::new(secret_store)?;
        Self::with_vault(vault)
    }

    fn with_vault(vault: VaultService) -> Result<Self> {
        let bus = Arc::new(EventBus::default());
        let commands = Arc::new(CommandDispatcher::new());
        let vault = Arc::new(vault);
        let sessions = Arc::new(SessionManager::new(Arc::clone(&bus)));
        let plugins = Arc::new(PluginRegistry::new(
            Arc::clone(&bus),
            Arc::clone(&commands),
            Arc::clone(&sessions),
            Arc::clone(&vault),
        ));

        let core = Self {
            bus,
            commands,
            vault,
            sessions,
            plugins,
        };

        core.register_builtin_plugins()?;
        Ok(core)
    }

    fn register_builtin_plugins(&self) -> Result<()> {
        self.plugins.register(Arc::new(SftpBuiltinPlugin))?;
        self.plugins.activate("korsh.sftp")?;

        self.plugins
            .register(Arc::new(TunnelsBuiltinPlugin::new()))?;
        self.plugins.activate("korsh.tunnels")?;
        Ok(())
    }

    pub fn bus(&self) -> &Arc<EventBus> {
        &self.bus
    }

    pub fn commands(&self) -> &Arc<CommandDispatcher> {
        &self.commands
    }

    pub fn vault(&self) -> &Arc<VaultService> {
        &self.vault
    }

    pub fn sessions(&self) -> &Arc<SessionManager> {
        &self.sessions
    }

    pub fn plugins(&self) -> &Arc<PluginRegistry> {
        &self.plugins
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use plugin::PluginState;
    use serde_json::json;

    #[tokio::test]
    async fn boots_core_with_active_builtin_plugins_and_dispatches_commands() {
        let core = KorshCore::new_in_memory().expect("boot korsh-core");
        let plugins = core.plugins().list();
        assert_eq!(plugins.len(), 2);
        assert!(plugins.iter().all(|p| p.state == PluginState::Active));

        let registered_cmds: Vec<String> =
            core.commands().list().into_iter().map(|c| c.id).collect();
        assert!(registered_cmds.contains(&"sftp.list_directory".to_string()));
        assert!(registered_cmds.contains(&"sftp.upload_file".to_string()));
        assert!(registered_cmds.contains(&"sftp.download_file".to_string()));

        // Without an active SSH session, SFTP returns a clean error instead of mock entries.
        let sftp_err = core
            .commands()
            .dispatch("sftp.list_directory", json!({ "path": "/var/log" }))
            .await
            .expect_err("sftp without session should fail");
        assert!(sftp_err.to_string().contains("session_id"));

        let created = core
            .commands()
            .dispatch(
                "tunnels.create",
                json!({
                    "name": "Redis Tunnel",
                    "kind": "local",
                    "bind_addr": "127.0.0.1:16379",
                    "target_addr": "10.0.2.5:6379"
                }),
            )
            .await
            .expect("dispatch tunnels.create");
        assert_eq!(created["tunnel"]["name"], "Redis Tunnel");
        assert_eq!(created["tunnel"]["active"], true);

        let listed = core
            .commands()
            .dispatch("tunnels.list", json!({}))
            .await
            .expect("dispatch tunnels.list");
        assert_eq!(listed["tunnels"].as_array().map(|a| a.len()), Some(2));
    }
}
