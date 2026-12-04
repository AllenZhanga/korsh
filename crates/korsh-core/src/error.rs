use serde::{Deserialize, Serialize};
use thiserror::Error;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum HostKeyStatus {
    Unknown,
    Changed,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HostKeyChallenge {
    pub host: String,
    pub port: u16,
    pub key_type: String,
    pub fingerprint: String,
    pub status: HostKeyStatus,
    pub known_hosts_line: Option<usize>,
}

#[derive(Debug, Error)]
pub enum KorshError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("SSH protocol error: {0}")]
    Ssh(String),

    #[error("Host key verification required for {}:{} ({})", .0.host, .0.port, .0.fingerprint)]
    HostKeyVerificationRequired(HostKeyChallenge),

    #[error("SSH authentication failed: {0}")]
    AuthFailed(String),

    #[error("Session not found: {0}")]
    SessionNotFound(String),

    #[error("Vault error: {0}")]
    Vault(String),

    #[error("SSH config parse error: {0}")]
    ConfigParse(String),

    #[error("Permission denied: plugin `{plugin_id}` lacks capability `{permission}`")]
    PermissionDenied {
        plugin_id: String,
        permission: String,
    },

    #[error("Plugin error: {0}")]
    Plugin(String),

    #[error("Command not found: {0}")]
    CommandNotFound(String),

    #[error("Invalid parameters: {0}")]
    InvalidParams(String),
}

pub type Result<T> = std::result::Result<T, KorshError>;
