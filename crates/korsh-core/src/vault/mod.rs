pub mod keyring;
pub mod ssh_config;

use std::sync::Arc;

use crate::error::Result;
pub use keyring::{MemorySecretStore, OsKeyringStore, SecretStore};
pub use ssh_config::{expand_tilde, HostEntry, SshConfig};

/// Unified vault service combining SSH host configuration and OS secret storage.
pub struct VaultService {
    secrets: Arc<dyn SecretStore>,
}

impl VaultService {
    pub fn new(secrets: Arc<dyn SecretStore>) -> Self {
        Self { secrets }
    }

    pub fn list_hosts(&self) -> Result<Vec<HostEntry>> {
        let cfg = SshConfig::load_default()?;
        Ok(cfg.list_concrete_hosts())
    }

    pub fn parse_hosts_from_str(&self, raw: &str) -> Result<Vec<HostEntry>> {
        let cfg = SshConfig::parse(raw)?;
        Ok(cfg.list_concrete_hosts())
    }

    pub fn get_secret(&self, account: &str) -> Result<Option<String>> {
        self.secrets.get_secret(account)
    }

    pub fn set_secret(&self, account: &str, secret: &str) -> Result<()> {
        self.secrets.set_secret(account, secret)
    }

    pub fn delete_secret(&self, account: &str) -> Result<()> {
        self.secrets.delete_secret(account)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_service_crud_with_memory_secret_store() {
        let store = Arc::new(MemorySecretStore::new());
        let vault = VaultService::new(store);

        assert_eq!(vault.get_secret("prod-db").expect("get"), None);
        vault
            .set_secret("prod-db", "s3cr3t-pass")
            .expect("set secret");
        assert_eq!(
            vault.get_secret("prod-db").expect("get after set").as_deref(),
            Some("s3cr3t-pass")
        );
        vault.delete_secret("prod-db").expect("delete secret");
        assert_eq!(vault.get_secret("prod-db").expect("get after delete"), None);
    }
}
