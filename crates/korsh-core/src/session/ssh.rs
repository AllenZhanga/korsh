use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use bytes::Bytes;
use russh::client::{self, AuthResult, Config, Handle, Handler};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::ChannelMsg;
use tokio::sync::mpsc;

use crate::bus::{CoreEvent, EventBus};
use crate::error::{KorshError, Result};
use crate::session::{
    set_session_state, ActiveSession, AuthMethod, HostKeyPolicy, SessionConfig, SessionControl,
    SessionId, SessionState,
};
use crate::vault::expand_tilde;

struct KorshClientHandler {
    host: String,
    port: u16,
    policy: HostKeyPolicy,
    bus: Arc<EventBus>,
}

impl Handler for KorshClientHandler {
    type Error = russh::Error;

    fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> impl Future<Output = std::result::Result<bool, Self::Error>> + Send {
        let pubkey = server_public_key.public_key();
        let key_type = pubkey.algorithm().to_string();
        let fingerprint = pubkey.fingerprint(HashAlg::Sha256).to_string();

        let accepted = match self.policy {
            HostKeyPolicy::AcceptAll => true,
            HostKeyPolicy::KnownHosts => {
                keys::check_known_hosts(&self.host, self.port, &pubkey).unwrap_or(false)
            }
        };

        self.bus.publish(CoreEvent::HostKeyObserved {
            host: self.host.clone(),
            port: self.port,
            key_type,
            fingerprint,
            accepted,
        });

        async move { Ok(accepted) }
    }
}

pub(crate) async fn spawn_ssh_session(
    session_id: SessionId,
    config: SessionConfig,
    bus: Arc<EventBus>,
    sessions: Arc<RwLock<HashMap<SessionId, ActiveSession>>>,
    output_tx: mpsc::Sender<Bytes>,
    mut control_rx: mpsc::Receiver<SessionControl>,
) -> Result<()> {
    let mut russh_cfg = Config::default();
    russh_cfg.inactivity_timeout = Some(Duration::from_secs(3600));
    let russh_cfg = Arc::new(russh_cfg);

    let mut handle = if let Some(ref jump_spec) = config.proxy_jump {
        connect_via_proxy_jump(jump_spec, &config, Arc::clone(&russh_cfg), Arc::clone(&bus)).await?
    } else {
        let handler = KorshClientHandler {
            host: config.host.clone(),
            port: config.port,
            policy: config.host_key_policy,
            bus: Arc::clone(&bus),
        };
        client::connect(
            Arc::clone(&russh_cfg),
            (config.host.as_str(), config.port),
            handler,
        )
        .await
        .map_err(|e| KorshError::Ssh(format!("TCP/SSH connect failed: {e}")))?
    };

    authenticate_handle(&mut handle, &config.username, &config.auth).await?;

    let channel = handle
        .channel_open_session()
        .await
        .map_err(|e| KorshError::Ssh(format!("channel open failed: {e}")))?;

    channel
        .request_pty(
            false,
            &config.term,
            config.cols.max(20),
            config.rows.max(5),
            0,
            0,
            &[],
        )
        .await
        .map_err(|e| KorshError::Ssh(format!("PTY request failed: {e}")))?;

    channel
        .request_shell(false)
        .await
        .map_err(|e| KorshError::Ssh(format!("shell request failed: {e}")))?;

    let (mut reader, writer) = channel.split();

    let read_bus = Arc::clone(&bus);
    let read_sessions = Arc::clone(&sessions);
    let read_sid = session_id.clone();

    tokio::spawn(async move {
        let mut disconnect_reason = None;
        while let Some(msg) = reader.wait().await {
            match msg {
                ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                    if output_tx.send(data).await.is_err() {
                        break;
                    }
                }
                ChannelMsg::ExitStatus { exit_status } => {
                    disconnect_reason = Some(format!("remote shell exited with status {exit_status}"));
                }
                ChannelMsg::Eof | ChannelMsg::Close => {
                    break;
                }
                _ => {}
            }
        }
        set_session_state(
            &read_sessions,
            &read_bus,
            &read_sid,
            SessionState::Disconnected,
            disconnect_reason.or_else(|| Some("remote channel closed".to_string())),
        );
    });

    tokio::spawn(async move {
        let _keep_handle_alive = handle;
        while let Some(ctrl) = control_rx.recv().await {
            match ctrl {
                SessionControl::Input(bytes) => {
                    if writer.data_bytes(bytes).await.is_err() {
                        break;
                    }
                }
                SessionControl::Resize { cols, rows } => {
                    let _ = writer
                        .window_change(cols.max(20), rows.max(5), 0, 0)
                        .await;
                }
                SessionControl::Disconnect => {
                    let _ = writer.close().await;
                    break;
                }
            }
        }
    });

    Ok(())
}

async fn connect_via_proxy_jump(
    jump_spec: &str,
    target: &SessionConfig,
    russh_cfg: Arc<Config>,
    bus: Arc<EventBus>,
) -> Result<Handle<KorshClientHandler>> {
    let (jump_user, jump_host, jump_port) = parse_jump_spec(jump_spec, &target.username)?;
    let jump_handler = KorshClientHandler {
        host: jump_host.clone(),
        port: jump_port,
        policy: target.host_key_policy,
        bus: Arc::clone(&bus),
    };

    let mut jump_handle = client::connect(
        Arc::clone(&russh_cfg),
        (jump_host.as_str(), jump_port),
        jump_handler,
    )
    .await
    .map_err(|e| KorshError::Ssh(format!("ProxyJump connect to {jump_host}:{jump_port} failed: {e}")))?;

    authenticate_handle(&mut jump_handle, &jump_user, &target.auth).await?;

    let tunnel_channel = jump_handle
        .channel_open_direct_tcpip(
            target.host.clone(),
            u32::from(target.port),
            "127.0.0.1",
            0,
        )
        .await
        .map_err(|e| KorshError::Ssh(format!("ProxyJump direct-tcpip failed: {e}")))?;

    let stream = tunnel_channel.into_stream();
    let target_handler = KorshClientHandler {
        host: target.host.clone(),
        port: target.port,
        policy: target.host_key_policy,
        bus,
    };

    let target_handle = client::connect_stream(russh_cfg, stream, target_handler)
        .await
        .map_err(|e| KorshError::Ssh(format!("SSH handshake through ProxyJump failed: {e}")))?;

    // Keep jump_handle alive in background until target disconnects.
    tokio::spawn(async move {
        let _keep_jump = jump_handle;
        std::future::pending::<()>().await;
    });

    Ok(target_handle)
}

async fn authenticate_handle(
    handle: &mut Handle<KorshClientHandler>,
    username: &str,
    auth: &AuthMethod,
) -> Result<()> {
    match auth {
        AuthMethod::Password { password } => {
            let res = handle
                .authenticate_password(username, password)
                .await
                .map_err(|e| KorshError::AuthFailed(format!("password auth error: {e}")))?;
            if res.success() {
                Ok(())
            } else {
                Err(KorshError::AuthFailed("password rejected".to_string()))
            }
        }
        AuthMethod::PrivateKey { path, passphrase } => {
            let expanded = expand_tilde(path);
            let key = keys::load_secret_key(Path::new(&expanded), passphrase.as_deref())
                .map_err(|e| KorshError::AuthFailed(format!("failed to load key {expanded}: {e}")))?;
            let res = authenticate_with_key(handle, username, key).await?;
            if res.success() {
                Ok(())
            } else {
                Err(KorshError::AuthFailed("private key rejected".to_string()))
            }
        }
        AuthMethod::Auto => {
            let Some(home) = dirs::home_dir() else {
                return Err(KorshError::AuthFailed(
                    "no home directory for auto key discovery".to_string(),
                ));
            };
            let candidates = ["id_ed25519", "id_ecdsa", "id_rsa"];
            for name in candidates {
                let candidate = home.join(".ssh").join(name);
                if candidate.is_file() {
                    if let Ok(key) = keys::load_secret_key(&candidate, None) {
                        if let Ok(res) = authenticate_with_key(handle, username, key).await {
                            if res.success() {
                                return Ok(());
                            }
                        }
                    }
                }
            }
            Err(KorshError::AuthFailed(
                "auto authentication tried default ~/.ssh keys without success".to_string(),
            ))
        }
    }
}

async fn authenticate_with_key(
    handle: &mut Handle<KorshClientHandler>,
    username: &str,
    key: keys::PrivateKey,
) -> Result<AuthResult> {
    let hash_alg = if key.algorithm().is_rsa() {
        handle
            .best_supported_rsa_hash()
            .await
            .ok()
            .flatten()
            .flatten()
            .or(Some(HashAlg::Sha256))
    } else {
        None
    };

    handle
        .authenticate_publickey(username, PrivateKeyWithHashAlg::new(Arc::new(key), hash_alg))
        .await
        .map_err(|e| KorshError::AuthFailed(format!("public key auth error: {e}")))
}

fn parse_jump_spec(spec: &str, default_user: &str) -> Result<(String, String, u16)> {
    let trimmed = spec.trim();
    if trimmed.is_empty() {
        return Err(KorshError::InvalidParams(
            "ProxyJump specification cannot be empty".to_string(),
        ));
    }

    let (user, host_port) = match trimmed.split_once('@') {
        Some((u, rest)) => (u.to_string(), rest),
        None => (default_user.to_string(), trimmed),
    };

    let (host, port) = match host_port.rsplit_once(':') {
        Some((h, p)) if !h.contains(']') || host_port.starts_with('[') => {
            let parsed_port = p.parse::<u16>().map_err(|_| {
                KorshError::InvalidParams(format!("invalid ProxyJump port in `{spec}`"))
            })?;
            (h.trim_matches(['[', ']']).to_string(), parsed_port)
        }
        _ => (host_port.trim_matches(['[', ']']).to_string(), 22),
    };

    if host.is_empty() {
        return Err(KorshError::InvalidParams(format!(
            "missing ProxyJump host in `{spec}`"
        )));
    }

    Ok((user, host, port))
}
