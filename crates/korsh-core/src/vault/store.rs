use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{KorshError, Result};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum SavedAuthKind {
    #[default]
    Auto,
    Password,
    PrivateKey,
    Agent,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SavedHost {
    pub id: String,
    pub name: String,
    pub group: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub color: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub auth_kind: SavedAuthKind,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
    pub notes: Option<String>,
    #[serde(default)]
    pub has_saved_secret: bool,
    pub last_connected_at: Option<u64>,
    pub created_at: u64,
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SavedHostInput {
    pub id: Option<String>,
    pub name: String,
    pub group: Option<String>,
    #[serde(default)]
    pub tags: Vec<String>,
    pub color: Option<String>,
    #[serde(default)]
    pub pinned: bool,
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub auth_kind: SavedAuthKind,
    pub identity_file: Option<String>,
    pub proxy_jump: Option<String>,
    pub notes: Option<String>,
    pub secret: Option<String>,
    #[serde(default)]
    pub clear_secret: bool,
}

#[derive(Debug, Serialize, Deserialize)]
struct PersistedHostsFile {
    version: u32,
    hosts: Vec<SavedHost>,
}

/// Persistent JSON-backed store for user-managed SSH host profiles.
pub struct HostStore {
    hosts: RwLock<Vec<SavedHost>>,
    path: Option<PathBuf>,
}

impl HostStore {
    pub fn in_memory() -> Self {
        Self {
            hosts: RwLock::new(Vec::new()),
            path: None,
        }
    }

    pub fn open_default() -> Result<Self> {
        let Some(path) = default_hosts_path() else {
            return Ok(Self::in_memory());
        };
        Self::open_path(path)
    }

    pub fn open_path(path: impl Into<PathBuf>) -> Result<Self> {
        let path = path.into();
        let hosts = if path.is_file() {
            let raw = std::fs::read_to_string(&path)?;
            if raw.trim().is_empty() {
                Vec::new()
            } else {
                let parsed: PersistedHostsFile = serde_json::from_str(&raw).map_err(|e| {
                    KorshError::Vault(format!(
                        "failed to parse hosts store {}: {e}",
                        path.display()
                    ))
                })?;
                parsed.hosts
            }
        } else {
            Vec::new()
        };

        Ok(Self {
            hosts: RwLock::new(hosts),
            path: Some(path),
        })
    }

    pub fn list(&self) -> Result<Vec<SavedHost>> {
        let guard = self
            .hosts
            .read()
            .map_err(|_| KorshError::Vault("host store lock poisoned".to_string()))?;
        let mut items = guard.clone();
        items.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.last_connected_at.cmp(&a.last_connected_at))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(items)
    }

    pub fn get(&self, id: &str) -> Result<Option<SavedHost>> {
        let guard = self
            .hosts
            .read()
            .map_err(|_| KorshError::Vault("host store lock poisoned".to_string()))?;
        Ok(guard.iter().find(|h| h.id == id).cloned())
    }

    pub fn upsert(&self, host: SavedHost) -> Result<SavedHost> {
        let mut guard = self
            .hosts
            .write()
            .map_err(|_| KorshError::Vault("host store lock poisoned".to_string()))?;
        if let Some(existing) = guard.iter_mut().find(|h| h.id == host.id) {
            *existing = host.clone();
        } else {
            guard.push(host.clone());
        }
        self.persist_locked(&guard)?;
        Ok(host)
    }

    pub fn delete(&self, id: &str) -> Result<bool> {
        let mut guard = self
            .hosts
            .write()
            .map_err(|_| KorshError::Vault("host store lock poisoned".to_string()))?;
        let before = guard.len();
        guard.retain(|h| h.id != id);
        let removed = guard.len() != before;
        if removed {
            self.persist_locked(&guard)?;
        }
        Ok(removed)
    }

    pub fn touch_connected(&self, id: &str, epoch_secs: u64) -> Result<Option<SavedHost>> {
        let mut guard = self
            .hosts
            .write()
            .map_err(|_| KorshError::Vault("host store lock poisoned".to_string()))?;
        let Some(target) = guard.iter_mut().find(|h| h.id == id) else {
            return Ok(None);
        };
        target.last_connected_at = Some(epoch_secs);
        target.updated_at = epoch_secs;
        let updated = target.clone();
        self.persist_locked(&guard)?;
        Ok(Some(updated))
    }

    pub fn new_id() -> String {
        format!("host-{}", Uuid::new_v4())
    }

    pub fn now_epoch_secs() -> u64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0)
    }

    fn persist_locked(&self, hosts: &[SavedHost]) -> Result<()> {
        let Some(ref path) = self.path else {
            return Ok(());
        };
        atomic_write_hosts(path, hosts)
    }
}

fn default_hosts_path() -> Option<PathBuf> {
    if let Some(cfg) = dirs::config_dir() {
        return Some(cfg.join("korsh").join("hosts.json"));
    }
    dirs::home_dir().map(|home| home.join(".korsh").join("hosts.json"))
}

fn atomic_write_hosts(path: &Path, hosts: &[SavedHost]) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let payload = PersistedHostsFile {
        version: 1,
        hosts: hosts.to_vec(),
    };
    let json = serde_json::to_string_pretty(&payload)
        .map_err(|e| KorshError::Vault(format!("failed to serialize hosts store: {e}")))?;

    let tmp_path = path.with_extension(format!("tmp-{}", Uuid::new_v4()));
    std::fs::write(&tmp_path, json)?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o600));
    }

    std::fs::rename(&tmp_path, path)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_host(id: &str, name: &str, pinned: bool, last_connected_at: Option<u64>) -> SavedHost {
        SavedHost {
            id: id.to_string(),
            name: name.to_string(),
            group: Some("Prod".to_string()),
            tags: vec!["linux".to_string()],
            color: Some("#38bdf8".to_string()),
            pinned,
            host: "10.0.0.10".to_string(),
            port: 22,
            username: "deploy".to_string(),
            auth_kind: SavedAuthKind::Auto,
            identity_file: None,
            proxy_jump: None,
            notes: None,
            has_saved_secret: false,
            last_connected_at,
            created_at: 100,
            updated_at: 100,
        }
    }

    #[test]
    fn persists_sorts_and_deletes_saved_hosts() {
        let temp_dir = std::env::temp_dir().join(format!("korsh-store-{}", Uuid::new_v4()));
        let store_path = temp_dir.join("hosts.json");

        {
            let store = HostStore::open_path(&store_path).expect("open store");
            store
                .upsert(sample_host("h1", "beta", false, Some(200)))
                .expect("upsert h1");
            store
                .upsert(sample_host("h2", "alpha", true, None))
                .expect("upsert h2");
            store
                .upsert(sample_host("h3", "gamma", false, Some(500)))
                .expect("upsert h3");
        }

        let reloaded = HostStore::open_path(&store_path).expect("reload store");
        let list = reloaded.list().expect("list");
        assert_eq!(list.len(), 3);
        // Pinned comes first, then most recently connected
        assert_eq!(list[0].id, "h2");
        assert_eq!(list[1].id, "h3");
        assert_eq!(list[2].id, "h1");

        assert!(reloaded.delete("h1").expect("delete h1"));
        assert!(!reloaded.delete("missing").expect("delete missing"));
        assert_eq!(reloaded.list().expect("list after delete").len(), 2);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}
