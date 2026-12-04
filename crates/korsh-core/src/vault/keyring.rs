use std::collections::HashMap;
use std::sync::RwLock;

use crate::error::{KorshError, Result};

/// Platform-agnostic secret storage abstraction (OS keyring vs. in-memory test store).
pub trait SecretStore: Send + Sync {
    fn get_secret(&self, account: &str) -> Result<Option<String>>;
    fn set_secret(&self, account: &str, secret: &str) -> Result<()>;
    fn delete_secret(&self, account: &str) -> Result<()>;
}

/// Native OS keychain/credential store backed by `keyring` v4.
pub struct OsKeyringStore {
    service: String,
}

impl OsKeyringStore {
    pub fn new(service: impl Into<String>) -> Self {
        Self {
            service: service.into(),
        }
    }
}

impl Default for OsKeyringStore {
    fn default() -> Self {
        Self::new("dev.korsh.app")
    }
}

impl SecretStore for OsKeyringStore {
    fn get_secret(&self, account: &str) -> Result<Option<String>> {
        let entry = keyring::Entry::new(&self.service, account)
            .map_err(|e| KorshError::Vault(format!("failed to create keyring entry: {e}")))?;
        match entry.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(KorshError::Vault(format!("keyring read failed: {e}"))),
        }
    }

    fn set_secret(&self, account: &str, secret: &str) -> Result<()> {
        let entry = keyring::Entry::new(&self.service, account)
            .map_err(|e| KorshError::Vault(format!("failed to create keyring entry: {e}")))?;
        entry
            .set_password(secret)
            .map_err(|e| KorshError::Vault(format!("keyring write failed: {e}")))
    }

    fn delete_secret(&self, account: &str) -> Result<()> {
        let entry = keyring::Entry::new(&self.service, account)
            .map_err(|e| KorshError::Vault(format!("failed to create keyring entry: {e}")))?;
        match entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(KorshError::Vault(format!("keyring delete failed: {e}"))),
        }
    }
}

/// Deterministic in-memory secret store for unit tests and isolated environments.
#[derive(Default)]
pub struct MemorySecretStore {
    secrets: RwLock<HashMap<String, String>>,
}

impl MemorySecretStore {
    pub fn new() -> Self {
        Self::default()
    }
}

impl SecretStore for MemorySecretStore {
    fn get_secret(&self, account: &str) -> Result<Option<String>> {
        let guard = self
            .secrets
            .read()
            .map_err(|_| KorshError::Vault("memory secret store lock poisoned".to_string()))?;
        Ok(guard.get(account).cloned())
    }

    fn set_secret(&self, account: &str, secret: &str) -> Result<()> {
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| KorshError::Vault("memory secret store lock poisoned".to_string()))?;
        guard.insert(account.to_string(), secret.to_string());
        Ok(())
    }

    fn delete_secret(&self, account: &str) -> Result<()> {
        let mut guard = self
            .secrets
            .write()
            .map_err(|_| KorshError::Vault("memory secret store lock poisoned".to_string()))?;
        guard.remove(account);
        Ok(())
    }
}
