use thiserror::Error;

#[derive(Debug, Error)]
pub enum KorshError {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),

    #[error("SSH protocol error: {0}")]
    Ssh(String),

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
