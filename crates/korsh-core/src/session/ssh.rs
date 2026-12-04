use std::collections::HashMap;
use std::future::Future;
use std::path::Path;
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use bytes::Bytes;
use russh::client::{self, AuthResult, Config, Handle, Handler, KeyboardInteractiveAuthResponse};
use russh::keys::{self, HashAlg, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::ChannelMsg;
use tokio::sync::mpsc;

use crate::bus::{CoreEvent, EventBus};
use crate::error::{HostKeyChallenge, HostKeyStatus, KorshError, Result};
use crate::session::{
    set_session_state, ActiveSession, AuthMethod, HostKeyPolicy, SessionConfig, SessionControl,
    SessionId, SessionState,
};
use crate::vault::expand_tilde;

pub(crate) struct KorshClientHandler {
    host: String,
    port: u16,
    policy: HostKeyPolicy,
    bus: Arc<EventBus>,
    challenge_slot: Arc<Mutex<Option<HostKeyChallenge>>>,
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
            HostKeyPolicy::TrustAndSave => {
                trust_and_save_host_key(&self.host, self.port, &pubkey);
                true
            }
            HostKeyPolicy::KnownHosts => match keys::check_known_hosts(&self.host, self.port, &pubkey) {
                Ok(true) => true,
                Ok(false) => {
                    record_host_key_challenge(
                        &self.challenge_slot,
                        HostKeyChallenge {
                            host: self.host.clone(),
                            port: self.port,
                            key_type: key_type.clone(),
                            fingerprint: fingerprint.clone(),
                            status: HostKeyStatus::Unknown,
                            known_hosts_line: None,
                        },
                    );
                    false
                }
                Err(russh::keys::Error::KeyChanged { line }) => {
                    record_host_key_challenge(
                        &self.challenge_slot,
                        HostKeyChallenge {
                            host: self.host.clone(),
                            port: self.port,
                            key_type: key_type.clone(),
                            fingerprint: fingerprint.clone(),
                            status: HostKeyStatus::Changed,
                            known_hosts_line: Some(line),
                        },
                    );
                    false
                }
                Err(_) => {
                    record_host_key_challenge(
                        &self.challenge_slot,
                        HostKeyChallenge {
                            host: self.host.clone(),
                            port: self.port,
                            key_type: key_type.clone(),
                            fingerprint: fingerprint.clone(),
                            status: HostKeyStatus::Unknown,
                            known_hosts_line: None,
                        },
                    );
                    false
                }
            },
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

fn record_host_key_challenge(
    slot: &Arc<Mutex<Option<HostKeyChallenge>>>,
    challenge: HostKeyChallenge,
) {
    if let Ok(mut guard) = slot.lock() {
        *guard = Some(challenge);
    }
}

fn take_host_key_challenge(slot: &Arc<Mutex<Option<HostKeyChallenge>>>) -> Option<HostKeyChallenge> {
    slot.lock().ok().and_then(|mut guard| guard.take())
}

fn trust_and_save_host_key(host: &str, port: u16, pubkey: &russh::keys::PublicKey) {
    match keys::check_known_hosts(host, port, pubkey) {
        Ok(true) => return,
        Err(russh::keys::Error::KeyChanged { .. }) => {
            if let Some(home) = dirs::home_dir() {
                let kh_path = home.join(".ssh").join("known_hosts");
                if let Ok(matches) = keys::known_hosts::known_host_keys_path(host, port, &kh_path) {
                    let remove_lines: Vec<usize> = matches
                        .into_iter()
                        .filter(|(_, recorded)| recorded.algorithm() == pubkey.algorithm())
                        .map(|(line, _)| line)
                        .collect();
                    if !remove_lines.is_empty() {
                        if let Ok(content) = std::fs::read_to_string(&kh_path) {
                            let filtered: Vec<&str> = content
                                .lines()
                                .enumerate()
                                .filter(|(idx, _)| !remove_lines.contains(&(idx + 1)))
                                .map(|(_, line)| line)
                                .collect();
                            let mut next = filtered.join("\n");
                            if !next.is_empty() {
                                next.push('\n');
                            }
                            let _ = std::fs::write(&kh_path, next);
                        }
                    }
                }
            }
        }
        _ => {}
    }
    let _ = keys::known_hosts::learn_known_hosts(host, port, pubkey);
}

pub(crate) async fn spawn_ssh_session(
    session_id: SessionId,
    config: SessionConfig,
    bus: Arc<EventBus>,
    sessions: Arc<RwLock<HashMap<SessionId, ActiveSession>>>,
    output_tx: mpsc::Sender<Bytes>,
    mut control_rx: mpsc::Receiver<SessionControl>,
) -> Result<Arc<Handle<KorshClientHandler>>> {
    let mut russh_cfg = Config::default();
    russh_cfg.inactivity_timeout = Some(Duration::from_secs(3600));
    russh_cfg.keepalive_interval = Some(Duration::from_secs(30));
    russh_cfg.keepalive_max = 3;
    let russh_cfg = Arc::new(russh_cfg);

    let (mut handle, jump_handle_guard) = if let Some(ref jump_spec) = config.proxy_jump {
        let (target_handle, jump_handle) =
            connect_via_proxy_jump(jump_spec, &config, Arc::clone(&russh_cfg), Arc::clone(&bus))
                .await?;
        (target_handle, Some(jump_handle))
    } else {
        let challenge_slot = Arc::new(Mutex::new(None));
        let handler = KorshClientHandler {
            host: config.host.clone(),
            port: config.port,
            policy: config.host_key_policy,
            bus: Arc::clone(&bus),
            challenge_slot: Arc::clone(&challenge_slot),
        };
        let target_handle = client::connect(
            Arc::clone(&russh_cfg),
            (config.host.as_str(), config.port),
            handler,
        )
        .await
        .map_err(|e| {
            if let Some(challenge) = take_host_key_challenge(&challenge_slot) {
                KorshError::HostKeyVerificationRequired(challenge)
            } else {
                KorshError::Ssh(format!("TCP/SSH connect failed: {e}"))
            }
        })?;
        (target_handle, None)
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

    let handle = Arc::new(handle);
    let keep_handle = Arc::clone(&handle);

    tokio::spawn(async move {
        let _keep_handle_alive = keep_handle;
        let _keep_jump_alive = jump_handle_guard;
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

    Ok(handle)
}

async fn connect_via_proxy_jump(
    jump_spec: &str,
    target: &SessionConfig,
    russh_cfg: Arc<Config>,
    bus: Arc<EventBus>,
) -> Result<(Handle<KorshClientHandler>, Handle<KorshClientHandler>)> {
    let (jump_user, jump_host, jump_port) = parse_jump_spec(jump_spec, &target.username)?;
    let jump_challenge_slot = Arc::new(Mutex::new(None));
    let jump_handler = KorshClientHandler {
        host: jump_host.clone(),
        port: jump_port,
        policy: target.host_key_policy,
        bus: Arc::clone(&bus),
        challenge_slot: Arc::clone(&jump_challenge_slot),
    };

    let mut jump_handle = client::connect(
        Arc::clone(&russh_cfg),
        (jump_host.as_str(), jump_port),
        jump_handler,
    )
    .await
    .map_err(|e| {
        if let Some(challenge) = take_host_key_challenge(&jump_challenge_slot) {
            KorshError::HostKeyVerificationRequired(challenge)
        } else {
            KorshError::Ssh(format!("ProxyJump connect to {jump_host}:{jump_port} failed: {e}"))
        }
    })?;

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
    let target_challenge_slot = Arc::new(Mutex::new(None));
    let target_handler = KorshClientHandler {
        host: target.host.clone(),
        port: target.port,
        policy: target.host_key_policy,
        bus,
        challenge_slot: Arc::clone(&target_challenge_slot),
    };

    let target_handle = client::connect_stream(russh_cfg, stream, target_handler)
        .await
        .map_err(|e| {
            if let Some(challenge) = take_host_key_challenge(&target_challenge_slot) {
                KorshError::HostKeyVerificationRequired(challenge)
            } else {
                KorshError::Ssh(format!("SSH handshake through ProxyJump failed: {e}"))
            }
        })?;

    Ok((target_handle, jump_handle))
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
                return Ok(());
            }

            // Many Linux OpenSSH servers disable `password` and require PAM `keyboard-interactive`.
            let mut kbi = handle
                .authenticate_keyboard_interactive_start(username, None)
                .await
                .map_err(|e| KorshError::AuthFailed(format!("keyboard-interactive error: {e}")))?;

            for _ in 0..5 {
                match kbi {
                    KeyboardInteractiveAuthResponse::Success => return Ok(()),
                    KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                        let responses = prompts.iter().map(|_| password.clone()).collect();
                        kbi = handle
                            .authenticate_keyboard_interactive_respond(responses)
                            .await
                            .map_err(|e| {
                                KorshError::AuthFailed(format!(
                                    "keyboard-interactive response error: {e}"
                                ))
                            })?;
                    }
                    KeyboardInteractiveAuthResponse::Failure { .. } => break,
                }
            }

            Err(KorshError::AuthFailed(
                "Password authentication rejected".to_string(),
            ))
        }
        AuthMethod::PrivateKey { path, passphrase } => {
            let expanded = expand_tilde(path);
            let effective_passphrase = passphrase.as_deref().filter(|p| !p.is_empty());
            let key = keys::load_secret_key(Path::new(&expanded), effective_passphrase)
                .map_err(|e| KorshError::AuthFailed(format!("failed to load key {expanded}: {e}")))?;
            let res = authenticate_with_key(handle, username, key).await?;
            if res.success() {
                Ok(())
            } else {
                Err(KorshError::AuthFailed("Private key rejected by server".to_string()))
            }
        }
        AuthMethod::Agent => {
            if authenticate_with_agent(handle, username).await? {
                Ok(())
            } else {
                Err(KorshError::AuthFailed(
                    "SSH agent authentication rejected or no matching identities".to_string(),
                ))
            }
        }
        AuthMethod::Auto => {
            if let Ok(true) = authenticate_with_agent(handle, username).await {
                return Ok(());
            }

            if let Some(home) = dirs::home_dir() {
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
            }

            Err(KorshError::AuthFailed(
                "Auto authentication failed (tried SSH agent and default ~/.ssh keys). Try Password or Private Key auth."
                    .to_string(),
            ))
        }
    }
}

#[cfg(unix)]
async fn authenticate_with_agent(
    handle: &mut Handle<KorshClientHandler>,
    username: &str,
) -> Result<bool> {
    use russh::keys::agent::client::AgentClient;
    use russh::keys::agent::AgentIdentity;

    let mut agent = AgentClient::connect_env()
        .await
        .map_err(|e| KorshError::AuthFailed(format!("failed to connect to SSH agent: {e}")))?;

    let identities = agent
        .request_identities()
        .await
        .map_err(|e| KorshError::AuthFailed(format!("failed to list SSH agent identities: {e}")))?;

    for identity in identities {
        match identity {
            AgentIdentity::PublicKey { key, .. } => {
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

                if let Ok(res) = handle
                    .authenticate_publickey_with(username, key, hash_alg, &mut agent)
                    .await
                {
                    if res.success() {
                        return Ok(true);
                    }
                }
            }
            AgentIdentity::Certificate { certificate, .. } => {
                let hash_alg = if certificate.algorithm().is_rsa() {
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

                if let Ok(res) = handle
                    .authenticate_certificate_with(username, certificate, hash_alg, &mut agent)
                    .await
                {
                    if res.success() {
                        return Ok(true);
                    }
                }
            }
        }
    }

    Ok(false)
}

#[cfg(not(unix))]
async fn authenticate_with_agent(
    _handle: &mut Handle<KorshClientHandler>,
    _username: &str,
) -> Result<bool> {
    Err(KorshError::AuthFailed(
        "SSH agent authentication is not supported on this platform yet".to_string(),
    ))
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
