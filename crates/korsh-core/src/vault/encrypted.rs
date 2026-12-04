use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

use aes_gcm::aead::{Aead, KeyInit, Payload};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::{Deserialize, Serialize};
use uuid::Uuid;
use zeroize::{Zeroize, Zeroizing};

use crate::error::{KorshError, Result};
use crate::vault::ssh_config::expand_tilde;
use crate::vault::store::{HostStore, SavedHost};

const VAULT_FORMAT: &str = "korsh-vault";
const VAULT_VERSION: u32 = 1;
const DEFAULT_M_COST: u32 = 65_536; // 64 MiB
const DEFAULT_T_COST: u32 = 3;
const DEFAULT_P_COST: u32 = 1;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultKdfParams {
    pub algorithm: String,
    pub version: u32,
    pub m_cost: u32,
    pub t_cost: u32,
    pub p_cost: u32,
    pub salt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VaultFileEnvelope {
    pub format: String,
    pub version: u32,
    pub kdf: VaultKdfParams,
    pub cipher: String,
    pub nonce: String,
    pub updated_at: u64,
    pub ciphertext: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct VaultPlaintext {
    pub hosts: Vec<SavedHost>,
    pub secrets: HashMap<String, String>,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum VaultLockState {
    Uninitialized,
    Locked,
    Unlocked,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultStatus {
    pub state: VaultLockState,
    pub vault_path: String,
    pub host_count: usize,
    pub updated_at: Option<u64>,
    pub cipher: String,
    pub kdf: String,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct VaultSettingsFile {
    vault_path: Option<String>,
}

struct UnlockedState {
    master_key: Zeroizing<[u8; 32]>,
    kdf: VaultKdfParams,
    plaintext: VaultPlaintext,
    updated_at: u64,
}

struct VaultInner {
    vault_path: Option<PathBuf>,
    settings_path: Option<PathBuf>,
    kdf_m_cost: u32,
    kdf_t_cost: u32,
    kdf_p_cost: u32,
    unlocked: Option<UnlockedState>,
}

/// Standalone Argon2id + AES-256-GCM encrypted vault file (`vault.korsh`) suitable for cloud sync.
pub struct EncryptedVault {
    inner: RwLock<VaultInner>,
}

impl EncryptedVault {
    pub fn open_default() -> Result<Self> {
        let settings_path = default_settings_path();
        let configured_path = settings_path
            .as_deref()
            .and_then(|p| read_settings_vault_path(p).ok().flatten());
        let vault_path = configured_path.or_else(default_vault_path);

        if let Some(path) = vault_path {
            return Self::open_auto_at(path, settings_path);
        }

        Ok(Self::new_in_memory_unlocked())
    }

    pub fn open_auto_at(
        vault_path: impl Into<PathBuf>,
        settings_path: Option<PathBuf>,
    ) -> Result<Self> {
        let vault_path = vault_path.into();
        let mut unlocked: Option<UnlockedState> = None;

        if vault_path.is_file() {
            let envelope = read_envelope(&vault_path)?;
            if envelope.kdf.algorithm == "local-key" {
                let key_path = local_key_path_for(&vault_path);
                let master_key = load_local_key(&key_path)?;
                let plaintext = decrypt_envelope(&master_key, &envelope)?;
                unlocked = Some(UnlockedState {
                    master_key,
                    kdf: envelope.kdf,
                    plaintext,
                    updated_at: envelope.updated_at,
                });
            }
        } else {
            let key_path = local_key_path_for(&vault_path);
            let master_key = load_or_create_local_key(&key_path)?;
            let kdf = VaultKdfParams {
                algorithm: "local-key".to_string(),
                version: 1,
                m_cost: 0,
                t_cost: 0,
                p_cost: 0,
                salt: BASE64.encode([0u8; 16]),
            };

            let mut plaintext = VaultPlaintext::default();
            if default_vault_path().as_ref() == Some(&vault_path) {
                if let Some(legacy_hosts) = load_legacy_hosts_if_present() {
                    plaintext.hosts = legacy_hosts;
                }
            }

            let now = now_epoch_secs();
            let envelope = encrypt_payload(&master_key, &kdf, &plaintext, now)?;
            atomic_write_envelope(&vault_path, &envelope)?;
            unlocked = Some(UnlockedState {
                master_key,
                kdf,
                plaintext,
                updated_at: now,
            });
        }

        Ok(Self {
            inner: RwLock::new(VaultInner {
                vault_path: Some(vault_path),
                settings_path,
                kdf_m_cost: DEFAULT_M_COST,
                kdf_t_cost: DEFAULT_T_COST,
                kdf_p_cost: DEFAULT_P_COST,
                unlocked,
            }),
        })
    }

    pub fn open_at(
        vault_path: impl Into<PathBuf>,
        settings_path: Option<PathBuf>,
    ) -> Result<Self> {
        Ok(Self {
            inner: RwLock::new(VaultInner {
                vault_path: Some(vault_path.into()),
                settings_path,
                kdf_m_cost: DEFAULT_M_COST,
                kdf_t_cost: DEFAULT_T_COST,
                kdf_p_cost: DEFAULT_P_COST,
                unlocked: None,
            }),
        })
    }

    #[cfg(test)]
    pub fn open_at_fast_kdf(
        vault_path: impl Into<PathBuf>,
        settings_path: Option<PathBuf>,
    ) -> Self {
        Self {
            inner: RwLock::new(VaultInner {
                vault_path: Some(vault_path.into()),
                settings_path,
                kdf_m_cost: 4096,
                kdf_t_cost: 1,
                kdf_p_cost: 1,
                unlocked: None,
            }),
        }
    }

    pub fn new_in_memory_unlocked() -> Self {
        let kdf = VaultKdfParams {
            algorithm: "argon2id".to_string(),
            version: 19,
            m_cost: 4096,
            t_cost: 1,
            p_cost: 1,
            salt: BASE64.encode([0u8; 16]),
        };
        Self {
            inner: RwLock::new(VaultInner {
                vault_path: None,
                settings_path: None,
                kdf_m_cost: 4096,
                kdf_t_cost: 1,
                kdf_p_cost: 1,
                unlocked: Some(UnlockedState {
                    master_key: Zeroizing::new([0u8; 32]),
                    kdf,
                    plaintext: VaultPlaintext::default(),
                    updated_at: now_epoch_secs(),
                }),
            }),
        }
    }

    pub fn status(&self) -> Result<VaultStatus> {
        let guard = self
            .inner
            .read()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        Ok(build_status(&guard))
    }

    pub fn is_unlocked(&self) -> bool {
        self.inner
            .read()
            .map(|g| g.unlocked.is_some())
            .unwrap_or(false)
    }

    pub fn initialize(&self, master_password: &str, custom_path: Option<&str>) -> Result<VaultStatus> {
        if master_password.chars().count() < 4 {
            return Err(KorshError::InvalidParams(
                "Master password must be at least 4 characters".to_string(),
            ));
        }

        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;

        if let Some(raw_path) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
            let resolved = resolve_vault_file_path(raw_path)?;
            if let Some(ref settings_path) = guard.settings_path {
                write_settings_vault_path(settings_path, Some(&resolved))?;
            }
            guard.vault_path = Some(resolved);
        }

        let vault_path = guard
            .vault_path
            .clone()
            .ok_or_else(|| KorshError::Vault("No vault file path configured".to_string()))?;

        if vault_path.exists() {
            return Err(KorshError::Vault(format!(
                "Vault file already exists at {}. Unlock it instead.",
                vault_path.display()
            )));
        }

        let kdf = new_kdf_params(guard.kdf_m_cost, guard.kdf_t_cost, guard.kdf_p_cost)?;
        let master_key = derive_key(master_password, &kdf)?;

        let mut plaintext = VaultPlaintext::default();
        if default_vault_path().as_ref() == Some(&vault_path) {
            if let Some(legacy_hosts) = load_legacy_hosts_if_present() {
                plaintext.hosts = legacy_hosts;
            }
        }

        let now = now_epoch_secs();
        let envelope = encrypt_payload(&master_key, &kdf, &plaintext, now)?;
        atomic_write_envelope(&vault_path, &envelope)?;

        guard.unlocked = Some(UnlockedState {
            master_key,
            kdf,
            plaintext,
            updated_at: now,
        });

        Ok(build_status(&guard))
    }

    pub fn unlock(&self, master_password: &str) -> Result<VaultStatus> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;

        let vault_path = guard
            .vault_path
            .clone()
            .ok_or_else(|| KorshError::Vault("No vault file path configured".to_string()))?;

        if !vault_path.is_file() {
            return Err(KorshError::Vault(format!(
                "Vault file not found at {}. Initialize a new vault first.",
                vault_path.display()
            )));
        }

        let envelope = read_envelope(&vault_path)?;
        let master_key = derive_key(master_password, &envelope.kdf)?;
        let plaintext = decrypt_envelope(&master_key, &envelope)?;

        guard.unlocked = Some(UnlockedState {
            master_key,
            kdf: envelope.kdf,
            plaintext,
            updated_at: envelope.updated_at,
        });

        Ok(build_status(&guard))
    }

    pub fn lock(&self) -> Result<VaultStatus> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        if let Some(mut state) = guard.unlocked.take() {
            zeroize_plaintext(&mut state.plaintext);
        }
        Ok(build_status(&guard))
    }

    /// Re-reads `vault.korsh` from disk (e.g. after cloud sync updates the file from another device).
    pub fn reload(&self) -> Result<VaultStatus> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;

        let Some(vault_path) = guard.vault_path.clone() else {
            return Ok(build_status(&guard));
        };

        if !vault_path.is_file() {
            if let Some(mut old) = guard.unlocked.take() {
                zeroize_plaintext(&mut old.plaintext);
            }
            return Ok(build_status(&guard));
        }

        let Some(ref mut state) = guard.unlocked else {
            return Ok(build_status(&guard));
        };

        let envelope = read_envelope(&vault_path)?;
        if envelope.kdf != state.kdf {
            // Master password or KDF salt changed on another device — require re-unlocking.
            if let Some(mut old) = guard.unlocked.take() {
                zeroize_plaintext(&mut old.plaintext);
            }
            return Ok(build_status(&guard));
        }

        match decrypt_envelope(&state.master_key, &envelope) {
            Ok(next_plaintext) => {
                zeroize_plaintext(&mut state.plaintext);
                state.plaintext = next_plaintext;
                state.updated_at = envelope.updated_at;
                Ok(build_status(&guard))
            }
            Err(_) => {
                if let Some(mut old) = guard.unlocked.take() {
                    zeroize_plaintext(&mut old.plaintext);
                }
                Ok(build_status(&guard))
            }
        }
    }

    pub fn change_master_password(
        &self,
        current_password: &str,
        new_password: &str,
    ) -> Result<VaultStatus> {
        if new_password.chars().count() < 4 {
            return Err(KorshError::InvalidParams(
                "New master password must be at least 4 characters".to_string(),
            ));
        }

        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;

        let vault_path = guard.vault_path.clone();
        let m_cost = guard.kdf_m_cost;
        let t_cost = guard.kdf_t_cost;
        let p_cost = guard.kdf_p_cost;

        let state = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock it first.".to_string()))?;

        let candidate_key = derive_key(current_password, &state.kdf)?;
        if !constant_time_eq(&candidate_key[..], &state.master_key[..]) {
            return Err(KorshError::Vault(
                "Current master password is incorrect".to_string(),
            ));
        }

        let new_kdf = new_kdf_params(m_cost, t_cost, p_cost)?;
        let new_key = derive_key(new_password, &new_kdf)?;
        let now = now_epoch_secs();

        if let Some(ref path) = vault_path {
            let envelope = encrypt_payload(&new_key, &new_kdf, &state.plaintext, now)?;
            atomic_write_envelope(path, &envelope)?;
        }

        state.master_key = new_key;
        state.kdf = new_kdf;
        state.updated_at = now;

        Ok(build_status(&guard))
    }

    pub fn set_vault_path(&self, raw_new_path: &str, migrate_existing: bool) -> Result<VaultStatus> {
        let resolved = resolve_vault_file_path(raw_new_path)?;

        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;

        if migrate_existing {
            let state = guard.unlocked.as_mut().ok_or_else(|| {
                KorshError::Vault("Unlock the vault before migrating it to a new path".to_string())
            })?;
            let now = now_epoch_secs();
            let envelope =
                encrypt_payload(&state.master_key, &state.kdf, &state.plaintext, now)?;
            atomic_write_envelope(&resolved, &envelope)?;
            state.updated_at = now;
        } else if let Some(mut old) = guard.unlocked.take() {
            zeroize_plaintext(&mut old.plaintext);
        }

        if let Some(ref settings_path) = guard.settings_path {
            write_settings_vault_path(settings_path, Some(&resolved))?;
        }
        guard.vault_path = Some(resolved);

        Ok(build_status(&guard))
    }

    pub fn list_hosts(&self) -> Result<Vec<SavedHost>> {
        let guard = self
            .inner
            .read()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let Some(ref state) = guard.unlocked else {
            return Ok(Vec::new());
        };
        let mut items = state.plaintext.hosts.clone();
        items.sort_by(|a, b| {
            b.pinned
                .cmp(&a.pinned)
                .then_with(|| b.last_connected_at.cmp(&a.last_connected_at))
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(items)
    }

    pub fn get_host(&self, id: &str) -> Result<Option<SavedHost>> {
        let guard = self
            .inner
            .read()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let state = guard
            .unlocked
            .as_ref()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock your vault first.".to_string()))?;
        Ok(state.plaintext.hosts.iter().find(|h| h.id == id).cloned())
    }

    pub fn upsert_host_with_secret(
        &self,
        host: SavedHost,
        secret_update: Option<Option<String>>,
    ) -> Result<SavedHost> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let vault_path = guard.vault_path.clone();
        let state = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock your vault first.".to_string()))?;

        if let Some(existing) = state.plaintext.hosts.iter_mut().find(|h| h.id == host.id) {
            *existing = host.clone();
        } else {
            state.plaintext.hosts.push(host.clone());
        }

        if let Some(secret_opt) = secret_update {
            match secret_opt {
                Some(secret) => {
                    if let Some(mut old) = state.plaintext.secrets.insert(host.id.clone(), secret) {
                        old.zeroize();
                    }
                }
                None => {
                    if let Some(mut old) = state.plaintext.secrets.remove(&host.id) {
                        old.zeroize();
                    }
                }
            }
        }

        let now = now_epoch_secs();
        if let Some(ref path) = vault_path {
            let envelope =
                encrypt_payload(&state.master_key, &state.kdf, &state.plaintext, now)?;
            atomic_write_envelope(path, &envelope)?;
        }
        state.updated_at = now;

        Ok(host)
    }

    pub fn delete_host(&self, id: &str) -> Result<bool> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let vault_path = guard.vault_path.clone();
        let state = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock your vault first.".to_string()))?;

        let before = state.plaintext.hosts.len();
        state.plaintext.hosts.retain(|h| h.id != id);
        let removed = state.plaintext.hosts.len() != before;
        if let Some(mut old_secret) = state.plaintext.secrets.remove(id) {
            old_secret.zeroize();
        }

        if removed {
            let now = now_epoch_secs();
            if let Some(ref path) = vault_path {
                let envelope =
                    encrypt_payload(&state.master_key, &state.kdf, &state.plaintext, now)?;
                atomic_write_envelope(path, &envelope)?;
            }
            state.updated_at = now;
        }

        Ok(removed)
    }

    pub fn touch_connected(&self, id: &str, epoch_secs: u64) -> Result<Option<SavedHost>> {
        let mut guard = self
            .inner
            .write()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let vault_path = guard.vault_path.clone();
        let state = guard
            .unlocked
            .as_mut()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock your vault first.".to_string()))?;

        let Some(target) = state.plaintext.hosts.iter_mut().find(|h| h.id == id) else {
            return Ok(None);
        };
        target.last_connected_at = Some(epoch_secs);
        target.updated_at = epoch_secs;
        let updated = target.clone();

        if let Some(ref path) = vault_path {
            let envelope =
                encrypt_payload(&state.master_key, &state.kdf, &state.plaintext, epoch_secs)?;
            atomic_write_envelope(path, &envelope)?;
        }
        state.updated_at = epoch_secs;

        Ok(Some(updated))
    }

    pub fn get_secret(&self, host_id: &str) -> Result<Option<String>> {
        let guard = self
            .inner
            .read()
            .map_err(|_| KorshError::Vault("encrypted vault lock poisoned".to_string()))?;
        let state = guard
            .unlocked
            .as_ref()
            .ok_or_else(|| KorshError::Vault("Vault is locked. Unlock your vault first.".to_string()))?;
        Ok(state.plaintext.secrets.get(host_id).cloned())
    }
}

fn build_status(inner: &VaultInner) -> VaultStatus {
    let vault_path_str = inner
        .vault_path
        .as_ref()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|| "in-memory".to_string());

    if let Some(ref state) = inner.unlocked {
        return VaultStatus {
            state: VaultLockState::Unlocked,
            vault_path: vault_path_str,
            host_count: state.plaintext.hosts.len(),
            updated_at: Some(state.updated_at),
            cipher: "AES-256-GCM".to_string(),
            kdf: format!("Argon2id ({} MiB)", state.kdf.m_cost / 1024),
        };
    }

    let file_exists = inner.vault_path.as_ref().is_some_and(|p| p.is_file());
    let updated_at = inner
        .vault_path
        .as_ref()
        .filter(|p| p.is_file())
        .and_then(|p| read_envelope(p).ok().map(|env| env.updated_at));

    VaultStatus {
        state: if file_exists {
            VaultLockState::Locked
        } else {
            VaultLockState::Uninitialized
        },
        vault_path: vault_path_str,
        host_count: 0,
        updated_at,
        cipher: "AES-256-GCM".to_string(),
        kdf: format!("Argon2id ({} MiB)", inner.kdf_m_cost / 1024),
    }
}

fn zeroize_plaintext(plaintext: &mut VaultPlaintext) {
    for (_, mut val) in plaintext.secrets.drain() {
        val.zeroize();
    }
    plaintext.hosts.clear();
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn local_key_path_for(vault_path: &Path) -> PathBuf {
    vault_path.with_extension("key")
}

fn load_local_key(key_path: &Path) -> Result<Zeroizing<[u8; 32]>> {
    let raw = std::fs::read_to_string(key_path).map_err(|e| {
        KorshError::Vault(format!(
            "Failed to read local vault key {}: {e}",
            key_path.display()
        ))
    })?;
    let bytes = BASE64
        .decode(raw.trim())
        .map_err(|e| KorshError::Vault(format!("Invalid local vault key encoding: {e}")))?;
    if bytes.len() != 32 {
        return Err(KorshError::Vault(
            "Invalid local vault key length".to_string(),
        ));
    }
    let mut key = Zeroizing::new([0u8; 32]);
    key.copy_from_slice(&bytes);
    Ok(key)
}

fn load_or_create_local_key(key_path: &Path) -> Result<Zeroizing<[u8; 32]>> {
    if key_path.is_file() {
        return load_local_key(key_path);
    }
    if let Some(parent) = key_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(&mut key[..])
        .map_err(|e| KorshError::Vault(format!("RNG failed generating local vault key: {e}")))?;

    let encoded = BASE64.encode(&key[..]);
    let tmp_path = key_path.with_extension(format!("key.tmp-{}", Uuid::new_v4()));
    std::fs::write(&tmp_path, encoded)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = std::fs::set_permissions(&tmp_path, std::fs::Permissions::from_mode(0o600));
    }
    std::fs::rename(&tmp_path, key_path)?;
    Ok(key)
}

fn new_kdf_params(m_cost: u32, t_cost: u32, p_cost: u32) -> Result<VaultKdfParams> {
    let mut salt = [0u8; 16];
    getrandom::fill(&mut salt)
        .map_err(|e| KorshError::Vault(format!("RNG failed generating salt: {e}")))?;
    Ok(VaultKdfParams {
        algorithm: "argon2id".to_string(),
        version: 19,
        m_cost,
        t_cost,
        p_cost,
        salt: BASE64.encode(salt),
    })
}

fn derive_key(master_password: &str, kdf: &VaultKdfParams) -> Result<Zeroizing<[u8; 32]>> {
    if kdf.algorithm != "argon2id" {
        return Err(KorshError::Vault(format!(
            "Unsupported vault KDF algorithm `{}`",
            kdf.algorithm
        )));
    }
    let salt = BASE64
        .decode(&kdf.salt)
        .map_err(|e| KorshError::Vault(format!("Invalid vault KDF salt: {e}")))?;

    let params = Params::new(kdf.m_cost, kdf.t_cost, kdf.p_cost, Some(32))
        .map_err(|e| KorshError::Vault(format!("Invalid Argon2 parameters: {e}")))?;
    let argon2 = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);

    let mut key = Zeroizing::new([0u8; 32]);
    argon2
        .hash_password_into(master_password.as_bytes(), &salt, &mut key[..])
        .map_err(|e| KorshError::Vault(format!("Argon2id key derivation failed: {e}")))?;

    Ok(key)
}

fn build_aad(kdf: &VaultKdfParams) -> String {
    format!(
        "korsh-vault:v{}:{}:{}:{}:{}",
        VAULT_VERSION, kdf.m_cost, kdf.t_cost, kdf.p_cost, kdf.salt
    )
}

fn encrypt_payload(
    key: &[u8; 32],
    kdf: &VaultKdfParams,
    plaintext: &VaultPlaintext,
    updated_at: u64,
) -> Result<VaultFileEnvelope> {
    let json = serde_json::to_vec(plaintext)
        .map_err(|e| KorshError::Vault(format!("Failed to serialize vault payload: {e}")))?;

    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| KorshError::Vault(format!("Invalid AES-256-GCM key: {e}")))?;

    let mut nonce_bytes = [0u8; 12];
    getrandom::fill(&mut nonce_bytes)
        .map_err(|e| KorshError::Vault(format!("RNG failed generating nonce: {e}")))?;

    let aad = build_aad(kdf);
    let nonce = Nonce::from(nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            &nonce,
            Payload {
                msg: &json,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|e| KorshError::Vault(format!("Vault encryption failed: {e}")))?;

    Ok(VaultFileEnvelope {
        format: VAULT_FORMAT.to_string(),
        version: VAULT_VERSION,
        kdf: kdf.clone(),
        cipher: "aes-256-gcm".to_string(),
        nonce: BASE64.encode(nonce_bytes),
        updated_at,
        ciphertext: BASE64.encode(ciphertext),
    })
}

fn decrypt_envelope(key: &[u8; 32], envelope: &VaultFileEnvelope) -> Result<VaultPlaintext> {
    if envelope.format != VAULT_FORMAT || envelope.version != VAULT_VERSION {
        return Err(KorshError::Vault(
            "Unsupported or corrupted Korsh vault format".to_string(),
        ));
    }

    let nonce_vec = BASE64
        .decode(&envelope.nonce)
        .map_err(|e| KorshError::Vault(format!("Invalid vault nonce: {e}")))?;
    if nonce_vec.len() != 12 {
        return Err(KorshError::Vault("Invalid vault nonce length".to_string()));
    }
    let mut nonce_arr = [0u8; 12];
    nonce_arr.copy_from_slice(&nonce_vec);

    let ciphertext = BASE64
        .decode(&envelope.ciphertext)
        .map_err(|e| KorshError::Vault(format!("Invalid vault ciphertext: {e}")))?;

    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| KorshError::Vault(format!("Invalid AES-256-GCM key: {e}")))?;

    let aad = build_aad(&envelope.kdf);
    let mut plaintext_bytes = cipher
        .decrypt(
            &Nonce::from(nonce_arr),
            Payload {
                msg: &ciphertext,
                aad: aad.as_bytes(),
            },
        )
        .map_err(|_| {
            KorshError::Vault("Invalid master password or corrupted vault file".to_string())
        })?;

    let parsed: VaultPlaintext = serde_json::from_slice(&plaintext_bytes).map_err(|e| {
        plaintext_bytes.zeroize();
        KorshError::Vault(format!("Corrupted vault JSON payload: {e}"))
    })?;
    plaintext_bytes.zeroize();
    Ok(parsed)
}

fn read_envelope(path: &Path) -> Result<VaultFileEnvelope> {
    let raw = std::fs::read_to_string(path)?;
    serde_json::from_str(&raw).map_err(|e| {
        KorshError::Vault(format!(
            "Failed to parse vault file {}: {e}",
            path.display()
        ))
    })
}

fn atomic_write_envelope(path: &Path, envelope: &VaultFileEnvelope) -> Result<()> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }

    let json = serde_json::to_string_pretty(envelope)
        .map_err(|e| KorshError::Vault(format!("Failed to serialize vault envelope: {e}")))?;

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

fn resolve_vault_file_path(raw: &str) -> Result<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(KorshError::InvalidParams(
            "Vault file path cannot be empty".to_string(),
        ));
    }
    let expanded = expand_tilde(trimmed);
    let path = PathBuf::from(&expanded);
    if path.is_dir() || trimmed.ends_with('/') || trimmed.ends_with('\\') {
        Ok(path.join("vault.korsh"))
    } else {
        Ok(path)
    }
}

fn default_config_root() -> Option<PathBuf> {
    if let Some(cfg) = dirs::config_dir() {
        return Some(cfg.join("korsh"));
    }
    dirs::home_dir().map(|home| home.join(".korsh"))
}

fn default_vault_path() -> Option<PathBuf> {
    default_config_root().map(|root| root.join("vault.korsh"))
}

fn default_settings_path() -> Option<PathBuf> {
    default_config_root().map(|root| root.join("settings.json"))
}

fn read_settings_vault_path(settings_path: &Path) -> Result<Option<PathBuf>> {
    if !settings_path.is_file() {
        return Ok(None);
    }
    let raw = std::fs::read_to_string(settings_path)?;
    let parsed: VaultSettingsFile = serde_json::from_str(&raw).unwrap_or_default();
    Ok(parsed
        .vault_path
        .map(|s| expand_tilde(&s))
        .map(PathBuf::from))
}

fn write_settings_vault_path(settings_path: &Path, vault_path: Option<&Path>) -> Result<()> {
    if let Some(parent) = settings_path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let payload = VaultSettingsFile {
        vault_path: vault_path.map(|p| p.to_string_lossy().to_string()),
    };
    let json = serde_json::to_string_pretty(&payload)
        .map_err(|e| KorshError::Vault(format!("Failed to serialize vault settings: {e}")))?;
    std::fs::write(settings_path, json)?;
    Ok(())
}

fn load_legacy_hosts_if_present() -> Option<Vec<SavedHost>> {
    let legacy_path = default_config_root()?.join("hosts.json");
    if !legacy_path.is_file() {
        return None;
    }
    let store = HostStore::open_path(&legacy_path).ok()?;
    let mut hosts = store.list().ok()?;
    for h in &mut hosts {
        h.has_saved_secret = false;
    }
    Some(hosts)
}

fn now_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::store::SavedAuthKind;

    fn sample_host(id: &str, name: &str) -> SavedHost {
        SavedHost {
            id: id.to_string(),
            name: name.to_string(),
            group: Some("Prod".to_string()),
            tags: vec!["k8s".to_string()],
            color: Some("#38bdf8".to_string()),
            pinned: true,
            host: "10.0.1.5".to_string(),
            port: 22,
            username: "deploy".to_string(),
            auth_kind: SavedAuthKind::Password,
            identity_file: None,
            proxy_jump: None,
            notes: Some("Synced host".to_string()),
            has_saved_secret: true,
            last_connected_at: None,
            created_at: 100,
            updated_at: 100,
        }
    }

    #[test]
    fn initialize_lock_unlock_roundtrip_and_wrong_password_rejected() {
        let dir = std::env::temp_dir().join(format!("korsh-enc-{}", Uuid::new_v4()));
        let vault_path = dir.join("vault.korsh");
        let settings_path = dir.join("settings.json");

        let vault = EncryptedVault::open_at_fast_kdf(&vault_path, Some(settings_path.clone()));
        assert_eq!(
            vault.status().expect("status").state,
            VaultLockState::Uninitialized
        );

        let st = vault
            .initialize("master-pass-123", None)
            .expect("initialize");
        assert_eq!(st.state, VaultLockState::Unlocked);
        assert!(vault_path.is_file());

        vault
            .upsert_host_with_secret(
                sample_host("h1", "Alpha"),
                Some(Some("ssh-secret-xyz".to_string())),
            )
            .expect("upsert host");

        // Ensure ciphertext on disk does not contain plaintext host or secret!
        let on_disk = std::fs::read_to_string(&vault_path).expect("read vault file");
        assert!(!on_disk.contains("ssh-secret-xyz"));
        assert!(!on_disk.contains("10.0.1.5"));

        let locked = vault.lock().expect("lock");
        assert_eq!(locked.state, VaultLockState::Locked);
        assert!(vault.list_hosts().expect("list locked").is_empty());

        let err = vault
            .unlock("wrong-password")
            .expect_err("wrong password must fail");
        assert!(err.to_string().contains("Invalid master password"));

        // Reopen from disk to prove full persistence across restarts
        let reopened = EncryptedVault::open_at_fast_kdf(&vault_path, Some(settings_path));
        let unlocked = reopened.unlock("master-pass-123").expect("unlock");
        assert_eq!(unlocked.state, VaultLockState::Unlocked);
        assert_eq!(unlocked.host_count, 1);
        assert_eq!(
            reopened.get_secret("h1").expect("get secret").as_deref(),
            Some("ssh-secret-xyz")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn tampered_aad_or_ciphertext_fails_decryption() {
        let dir = std::env::temp_dir().join(format!("korsh-tamper-{}", Uuid::new_v4()));
        let vault_path = dir.join("vault.korsh");

        let vault = EncryptedVault::open_at_fast_kdf(&vault_path, None);
        vault.initialize("secret-pass", None).expect("init");
        vault
            .upsert_host_with_secret(
                sample_host("h1", "Prod"),
                Some(Some("pw".to_string())),
            )
            .expect("upsert");

        // Tamper with KDF m_cost in envelope (protected by AAD)
        let mut env = read_envelope(&vault_path).expect("read envelope");
        env.kdf.t_cost += 1;
        atomic_write_envelope(&vault_path, &env).expect("write tampered");

        let reopened = EncryptedVault::open_at_fast_kdf(&vault_path, None);
        assert!(reopened.unlock("secret-pass").is_err());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn change_master_password_rotates_salt_and_invalidates_old_password() {
        let dir = std::env::temp_dir().join(format!("korsh-rotate-{}", Uuid::new_v4()));
        let vault_path = dir.join("vault.korsh");

        let vault = EncryptedVault::open_at_fast_kdf(&vault_path, None);
        vault.initialize("old-pass", None).expect("init");
        let old_salt = read_envelope(&vault_path).expect("env").kdf.salt;

        vault
            .upsert_host_with_secret(
                sample_host("h1", "Node"),
                Some(Some("node-pw".to_string())),
            )
            .expect("upsert");

        assert!(vault.change_master_password("wrong-old", "new-pass").is_err());
        vault
            .change_master_password("old-pass", "new-pass")
            .expect("change password");

        let new_salt = read_envelope(&vault_path).expect("env").kdf.salt;
        assert_ne!(old_salt, new_salt);

        vault.lock().expect("lock");
        assert!(vault.unlock("old-pass").is_err());
        vault.unlock("new-pass").expect("unlock with new pass");
        assert_eq!(
            vault.get_secret("h1").expect("secret").as_deref(),
            Some("node-pw")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn cloud_sync_external_file_update_reloads_cleanly() {
        let dir = std::env::temp_dir().join(format!("korsh-sync-{}", Uuid::new_v4()));
        let vault_path = dir.join("cloud").join("vault.korsh");

        // Device A initializes and writes host 1
        let device_a = EncryptedVault::open_at_fast_kdf(&vault_path, None);
        device_a.initialize("shared-pass", None).expect("init A");
        device_a
            .upsert_host_with_secret(
                sample_host("h1", "Host One"),
                Some(Some("pw-1".to_string())),
            )
            .expect("upsert A");

        // Device B unlocks the synced file
        let device_b = EncryptedVault::open_at_fast_korsh_or_fast(&vault_path);
        device_b.unlock("shared-pass").expect("unlock B");
        assert_eq!(device_b.list_hosts().expect("list B").len(), 1);

        // Device A adds host 2 and syncs file
        device_a
            .upsert_host_with_secret(
                sample_host("h2", "Host Two"),
                Some(Some("pw-2".to_string())),
            )
            .expect("upsert A2");

        // Device B reloads without re-entering password!
        let reloaded = device_b.reload().expect("reload B");
        assert_eq!(reloaded.state, VaultLockState::Unlocked);
        assert_eq!(reloaded.host_count, 2);
        assert_eq!(
            device_b.get_secret("h2").expect("get pw2").as_deref(),
            Some("pw-2")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    impl EncryptedVault {
        fn open_at_fast_korsh_or_fast(path: &Path) -> Self {
            Self::open_at_fast_kdf(path, None)
        }
    }

    #[test]
    fn set_vault_path_migrates_encrypted_file_to_sync_folder() {
        let dir = std::env::temp_dir().join(format!("korsh-migrate-{}", Uuid::new_v4()));
        let local_path = dir.join("local.korsh");
        let sync_path = dir.join("dropbox").join("vault.korsh");
        let settings_path = dir.join("settings.json");

        let vault = EncryptedVault::open_at_fast_kdf(&local_path, Some(settings_path.clone()));
        vault.initialize("sync-pass", None).expect("init");
        vault
            .upsert_host_with_secret(
                sample_host("h1", "Synced Box"),
                Some(Some("pw-sync".to_string())),
            )
            .expect("upsert");

        let moved = vault
            .set_vault_path(&sync_path.to_string_lossy(), true)
            .expect("migrate path");
        assert_eq!(moved.state, VaultLockState::Unlocked);
        assert!(sync_path.is_file());
        assert_eq!(
            read_settings_vault_path(&settings_path).expect("settings"),
            Some(sync_path)
        );

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn auto_initializes_and_reopens_transparently_with_local_key() {
        let dir = std::env::temp_dir().join(format!("korsh-auto-{}", Uuid::new_v4()));
        let vault_path = dir.join("vault.korsh");

        {
            let vault = EncryptedVault::open_auto_at(&vault_path, None).expect("auto open");
            assert_eq!(vault.status().expect("status").state, VaultLockState::Unlocked);
            assert!(vault_path.is_file());
            assert!(local_key_path_for(&vault_path).is_file());

            vault
                .upsert_host_with_secret(
                    sample_host("h1", "Zero Friction Server"),
                    Some(Some("super-secret-pw".to_string())),
                )
                .expect("save host");

            let on_disk = std::fs::read_to_string(&vault_path).expect("read disk");
            assert!(!on_disk.contains("super-secret-pw"));
            assert!(!on_disk.contains("10.0.1.5"));
        }

        // Reopening later automatically decrypts with zero user prompt
        let reopened = EncryptedVault::open_auto_at(&vault_path, None).expect("reopen auto");
        assert_eq!(
            reopened.status().expect("status").state,
            VaultLockState::Unlocked
        );
        assert_eq!(reopened.list_hosts().expect("hosts").len(), 1);
        assert_eq!(
            reopened.get_secret("h1").expect("secret").as_deref(),
            Some("super-secret-pw")
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
