pub mod encrypted;
pub mod keyring;
pub mod ssh_config;
pub mod store;

use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;

use crate::error::{KorshError, Result};
use crate::session::{AuthMethod, HostKeyPolicy, SessionConfig};
pub use encrypted::{EncryptedVault, VaultKdfParams, VaultLockState, VaultStatus};
pub use keyring::{MemorySecretStore, OsKeyringStore, SecretStore};
pub use ssh_config::{expand_tilde, HostEntry, SshConfig};
pub use store::{HostStore, SavedAuthKind, SavedHost, SavedHostInput};

/// Unified vault service combining SSH host configuration, encrypted portable vault (`vault.korsh`),
/// and trait-based secret storage.
pub struct VaultService {
    secrets: Arc<dyn SecretStore>,
    encrypted: EncryptedVault,
}

impl VaultService {
    pub fn new(secrets: Arc<dyn SecretStore>) -> Result<Self> {
        let encrypted = EncryptedVault::open_default()?;
        Ok(Self { secrets, encrypted })
    }

    pub fn new_in_memory(secrets: Arc<dyn SecretStore>) -> Self {
        Self {
            secrets,
            encrypted: EncryptedVault::new_in_memory_unlocked(),
        }
    }

    pub fn with_vault_path(
        secrets: Arc<dyn SecretStore>,
        vault_path: impl Into<PathBuf>,
        settings_path: Option<PathBuf>,
    ) -> Result<Self> {
        let encrypted = EncryptedVault::open_at(vault_path, settings_path)?;
        Ok(Self { secrets, encrypted })
    }

    pub fn vault_status(&self) -> Result<VaultStatus> {
        self.encrypted.status()
    }

    pub fn vault_initialize(
        &self,
        master_password: &str,
        custom_path: Option<&str>,
    ) -> Result<VaultStatus> {
        self.encrypted.initialize(master_password, custom_path)
    }

    pub fn vault_unlock(&self, master_password: &str) -> Result<VaultStatus> {
        self.encrypted.unlock(master_password)
    }

    pub fn vault_lock(&self) -> Result<VaultStatus> {
        self.encrypted.lock()
    }

    pub fn vault_reload(&self) -> Result<VaultStatus> {
        self.encrypted.reload()
    }

    pub fn vault_change_master_password(
        &self,
        current_password: &str,
        new_password: &str,
    ) -> Result<VaultStatus> {
        self.encrypted
            .change_master_password(current_password, new_password)
    }

    pub fn vault_set_path(
        &self,
        new_path: &str,
        migrate_existing: bool,
    ) -> Result<VaultStatus> {
        self.encrypted.set_vault_path(new_path, migrate_existing)
    }

    pub fn list_hosts(&self) -> Result<Vec<HostEntry>> {
        let cfg = SshConfig::load_default()?;
        Ok(cfg.list_concrete_hosts())
    }

    pub fn parse_hosts_from_str(&self, raw: &str) -> Result<Vec<HostEntry>> {
        let cfg = SshConfig::parse(raw)?;
        Ok(cfg.list_concrete_hosts())
    }

    pub fn list_saved_hosts(&self) -> Result<Vec<SavedHost>> {
        self.encrypted.list_hosts()
    }

    pub fn get_saved_host(&self, id: &str) -> Result<Option<SavedHost>> {
        self.encrypted.get_host(id)
    }

    pub fn upsert_saved_host(&self, input: SavedHostInput) -> Result<SavedHost> {
        let name = input.name.trim().to_string();
        let host = input.host.trim().to_string();
        let username = input.username.trim().to_string();

        if name.is_empty() {
            return Err(KorshError::InvalidParams(
                "Host name cannot be empty".to_string(),
            ));
        }
        if host.is_empty() {
            return Err(KorshError::InvalidParams(
                "Host address / IP cannot be empty".to_string(),
            ));
        }
        if username.is_empty() {
            return Err(KorshError::InvalidParams(
                "Username cannot be empty".to_string(),
            ));
        }
        if input.port == 0 {
            return Err(KorshError::InvalidParams(
                "Port must be between 1 and 65535".to_string(),
            ));
        }

        let now = HostStore::now_epoch_secs();
        let id = input
            .id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(HostStore::new_id);

        let existing = self.encrypted.get_host(&id)?;

        let (has_saved_secret, secret_update) = if input.clear_secret {
            (false, Some(None))
        } else if let Some(secret) = input.secret.filter(|s| !s.is_empty()) {
            (true, Some(Some(secret)))
        } else {
            (
                existing
                    .as_ref()
                    .map(|h| h.has_saved_secret)
                    .unwrap_or(false),
                None,
            )
        };

        let mut tags = Vec::new();
        for raw_tag in input.tags {
            let cleaned = raw_tag.trim().to_string();
            if !cleaned.is_empty() && !tags.contains(&cleaned) {
                tags.push(cleaned);
            }
        }

        let saved = SavedHost {
            id,
            name,
            group: normalize_opt(input.group),
            tags,
            color: normalize_opt(input.color),
            pinned: input.pinned,
            host,
            port: input.port,
            username,
            auth_kind: input.auth_kind,
            identity_file: normalize_opt(input.identity_file),
            proxy_jump: normalize_opt(input.proxy_jump),
            notes: normalize_opt(input.notes),
            has_saved_secret,
            last_connected_at: existing.as_ref().and_then(|h| h.last_connected_at),
            created_at: existing.as_ref().map(|h| h.created_at).unwrap_or(now),
            updated_at: now,
        };

        self.encrypted.upsert_host_with_secret(saved, secret_update)
    }

    pub fn delete_saved_host(&self, id: &str) -> Result<bool> {
        self.encrypted.delete_host(id)
    }

    pub fn mark_host_connected(&self, id: &str) -> Result<Option<SavedHost>> {
        self.encrypted
            .touch_connected(id, HostStore::now_epoch_secs())
    }

    pub fn import_ssh_config_host(&self, alias: &str) -> Result<SavedHost> {
        let cfg = SshConfig::load_default()?;
        let entries = cfg.list_concrete_hosts();
        let entry = entries
            .into_iter()
            .find(|e| e.alias == alias)
            .ok_or_else(|| KorshError::Vault(format!("SSH config host `{alias}` not found")))?;

        let default_user = entry
            .user
            .filter(|u| !u.trim().is_empty())
            .or_else(|| std::env::var("USER").ok())
            .unwrap_or_else(|| "root".to_string());

        let identity_file = entry.identity_files.into_iter().next();
        let auth_kind = if identity_file.is_some() {
            SavedAuthKind::PrivateKey
        } else {
            SavedAuthKind::Auto
        };

        self.upsert_saved_host(SavedHostInput {
            id: None,
            name: entry.alias,
            group: Some("SSH Config".to_string()),
            tags: Vec::new(),
            color: None,
            pinned: false,
            host: entry.hostname,
            port: entry.port,
            username: default_user,
            auth_kind,
            identity_file,
            proxy_jump: entry.proxy_jump,
            notes: Some(format!("Imported from {}", entry.source)),
            secret: None,
            clear_secret: false,
        })
    }

    pub fn discover_local_ssh_keys(&self) -> Vec<String> {
        let Some(home) = dirs::home_dir() else {
            return Vec::new();
        };
        let ssh_dir = home.join(".ssh");
        let Ok(entries) = std::fs::read_dir(&ssh_dir) else {
            return Vec::new();
        };

        let mut keys = Vec::new();
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if name.ends_with(".pub")
                || name.starts_with("config")
                || name.starts_with("known_hosts")
                || name.starts_with("authorized_keys")
                || name == "environment"
                || name == "rc"
            {
                continue;
            }

            if is_private_key_file(&path) {
                keys.push(format!("~/.ssh/{name}"));
            }
        }
        keys.sort();
        keys
    }

    pub fn build_session_config_for_saved_host(
        &self,
        id: &str,
        override_secret: Option<String>,
        host_key_policy: HostKeyPolicy,
        cols: u32,
        rows: u32,
    ) -> Result<(SavedHost, SessionConfig)> {
        let saved = self
            .encrypted
            .get_host(id)?
            .ok_or_else(|| KorshError::Vault(format!("Saved host `{id}` not found")))?;

        let secret = match override_secret.filter(|s| !s.is_empty()) {
            Some(s) => Some(s),
            None if saved.has_saved_secret => self.encrypted.get_secret(id)?,
            None => None,
        };

        let auth = match saved.auth_kind {
            SavedAuthKind::Password => {
                let password = secret.ok_or_else(|| {
                    KorshError::AuthFailed(
                        "Password is required for this host (none saved in vault)".to_string(),
                    )
                })?;
                AuthMethod::Password { password }
            }
            SavedAuthKind::PrivateKey => AuthMethod::PrivateKey {
                path: saved
                    .identity_file
                    .clone()
                    .unwrap_or_else(|| "~/.ssh/id_ed25519".to_string()),
                passphrase: secret,
            },
            SavedAuthKind::Agent => AuthMethod::Agent,
            SavedAuthKind::Auto => AuthMethod::Auto,
        };

        let config = SessionConfig {
            host: saved.host.clone(),
            port: saved.port,
            username: saved.username.clone(),
            auth,
            proxy_jump: saved.proxy_jump.clone(),
            cols: cols.max(20),
            rows: rows.max(5),
            term: "xterm-256color".to_string(),
            host_key_policy,
        };

        Ok((saved, config))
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

fn normalize_opt(val: Option<String>) -> Option<String> {
    val.and_then(|s| {
        let trimmed = s.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    })
}

fn is_private_key_file(path: &std::path::Path) -> bool {
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    let mut header = [0u8; 64];
    let Ok(n) = file.read(&mut header) else {
        return false;
    };
    let snippet = String::from_utf8_lossy(&header[..n]);
    snippet.contains("BEGIN ")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_service_crud_with_memory_secret_store() {
        let store = Arc::new(MemorySecretStore::new());
        let vault = VaultService::new_in_memory(store);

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

    #[test]
    fn saved_host_lifecycle_stores_and_clears_secret_in_encrypted_vault() {
        let secrets = Arc::new(MemorySecretStore::new());
        let vault = VaultService::new_in_memory(secrets);

        let created = vault
            .upsert_saved_host(SavedHostInput {
                id: None,
                name: "Prod Bastion".to_string(),
                group: Some("Production".to_string()),
                tags: vec!["bastion".to_string(), "linux".to_string()],
                color: Some("#38bdf8".to_string()),
                pinned: true,
                host: "198.51.100.10".to_string(),
                port: 2222,
                username: "ops".to_string(),
                auth_kind: SavedAuthKind::Password,
                identity_file: None,
                proxy_jump: None,
                notes: Some("Primary jump host".to_string()),
                secret: Some("top-secret-pw".to_string()),
                clear_secret: false,
            })
            .expect("upsert saved host");

        assert!(created.has_saved_secret);

        let (_host, cfg) = vault
            .build_session_config_for_saved_host(
                &created.id,
                None,
                HostKeyPolicy::KnownHosts,
                120,
                36,
            )
            .expect("build session config");

        match cfg.auth {
            AuthMethod::Password { password } => assert_eq!(password, "top-secret-pw"),
            other => panic!("unexpected auth method: {other:?}"),
        }

        // Updating without passing a new secret preserves existing encrypted vault secret
        let updated = vault
            .upsert_saved_host(SavedHostInput {
                id: Some(created.id.clone()),
                name: "Prod Bastion Renamed".to_string(),
                group: Some("Production".to_string()),
                tags: vec!["bastion".to_string()],
                color: None,
                pinned: false,
                host: "198.51.100.10".to_string(),
                port: 2222,
                username: "ops".to_string(),
                auth_kind: SavedAuthKind::Password,
                identity_file: None,
                proxy_jump: None,
                notes: None,
                secret: None,
                clear_secret: false,
            })
            .expect("update saved host");
        assert!(updated.has_saved_secret);

        assert!(vault.delete_saved_host(&created.id).expect("delete host"));
    }
}
