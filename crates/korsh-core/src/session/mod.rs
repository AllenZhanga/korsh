pub mod loopback;
pub mod ssh;

use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use bytes::Bytes;
use serde::{Deserialize, Serialize};
use tokio::sync::mpsc;
use uuid::Uuid;

use crate::bus::{CoreEvent, EventBus};
use crate::error::{KorshError, Result};

pub type SessionId = String;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionTransportKind {
    Ssh,
    Loopback,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum SessionState {
    Connecting,
    Connected,
    Disconnected,
    Error,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "snake_case")]
pub enum HostKeyPolicy {
    AcceptAll,
    TrustAndSave,
    #[default]
    KnownHosts,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum AuthMethod {
    Password {
        password: String,
    },
    PrivateKey {
        path: String,
        passphrase: Option<String>,
    },
    Agent,
    #[default]
    Auto,
}

fn default_port() -> u16 {
    22
}
fn default_cols() -> u32 {
    80
}
fn default_rows() -> u32 {
    24
}
fn default_term() -> String {
    "xterm-256color".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionConfig {
    pub host: String,
    #[serde(default = "default_port")]
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub auth: AuthMethod,
    pub proxy_jump: Option<String>,
    #[serde(default = "default_cols")]
    pub cols: u32,
    #[serde(default = "default_rows")]
    pub rows: u32,
    #[serde(default = "default_term")]
    pub term: String,
    #[serde(default)]
    pub host_key_policy: HostKeyPolicy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionSummary {
    pub id: SessionId,
    pub label: String,
    pub host: String,
    pub port: u16,
    pub username: String,
    pub transport: SessionTransportKind,
    pub state: SessionState,
}

#[derive(Debug)]
pub enum SessionControl {
    Input(Bytes),
    Resize { cols: u32, rows: u32 },
    Disconnect,
}

pub(crate) struct ActiveSession {
    summary: SessionSummary,
    control_tx: mpsc::Sender<SessionControl>,
}

/// Manages concurrent SSH and loopback terminal sessions.
pub struct SessionManager {
    sessions: Arc<RwLock<HashMap<SessionId, ActiveSession>>>,
    bus: Arc<EventBus>,
}

impl SessionManager {
    pub fn new(bus: Arc<EventBus>) -> Self {
        Self {
            sessions: Arc::new(RwLock::new(HashMap::new())),
            bus,
        }
    }

    pub async fn connect_ssh(
        &self,
        config: SessionConfig,
    ) -> Result<(SessionSummary, mpsc::Receiver<Bytes>)> {
        let session_id = Uuid::new_v4().to_string();
        let label = format!("{}@{}:{}", config.username, config.host, config.port);
        let initial_summary = SessionSummary {
            id: session_id.clone(),
            label,
            host: config.host.clone(),
            port: config.port,
            username: config.username.clone(),
            transport: SessionTransportKind::Ssh,
            state: SessionState::Connecting,
        };

        self.bus.publish(CoreEvent::SessionStateChanged {
            session_id: session_id.clone(),
            state: SessionState::Connecting,
            detail: None,
        });

        let (output_tx, output_rx) = mpsc::channel::<Bytes>(512);
        let (control_tx, control_rx) = mpsc::channel::<SessionControl>(512);

        if let Err(err) = ssh::spawn_ssh_session(
            session_id.clone(),
            config,
            Arc::clone(&self.bus),
            Arc::clone(&self.sessions),
            output_tx,
            control_rx,
        )
        .await
        {
            self.bus.publish(CoreEvent::SessionStateChanged {
                session_id,
                state: SessionState::Error,
                detail: Some(err.to_string()),
            });
            return Err(err);
        }

        let mut summary = initial_summary;
        summary.state = SessionState::Connected;
        {
            let mut guard = self
                .sessions
                .write()
                .map_err(|_| KorshError::Ssh("session registry lock poisoned".to_string()))?;
            guard.insert(
                session_id.clone(),
                ActiveSession {
                    summary: summary.clone(),
                    control_tx,
                },
            );
        }

        self.bus.publish(CoreEvent::SessionStateChanged {
            session_id,
            state: SessionState::Connected,
            detail: None,
        });

        Ok((summary, output_rx))
    }

    pub fn connect_loopback(
        &self,
        label: Option<String>,
        cols: u32,
        rows: u32,
    ) -> Result<(SessionSummary, mpsc::Receiver<Bytes>)> {
        let session_id = Uuid::new_v4().to_string();
        let display_label = label.unwrap_or_else(|| "korsh-demo@loopback".to_string());
        let summary = SessionSummary {
            id: session_id.clone(),
            label: display_label,
            host: "127.0.0.1".to_string(),
            port: 22,
            username: "korsh".to_string(),
            transport: SessionTransportKind::Loopback,
            state: SessionState::Connected,
        };

        let (output_tx, output_rx) = mpsc::channel::<Bytes>(512);
        let (control_tx, control_rx) = mpsc::channel::<SessionControl>(512);

        {
            let mut guard = self
                .sessions
                .write()
                .map_err(|_| KorshError::Ssh("session registry lock poisoned".to_string()))?;
            guard.insert(
                session_id.clone(),
                ActiveSession {
                    summary: summary.clone(),
                    control_tx,
                },
            );
        }

        self.bus.publish(CoreEvent::SessionStateChanged {
            session_id: session_id.clone(),
            state: SessionState::Connected,
            detail: Some("loopback session ready".to_string()),
        });

        loopback::spawn_loopback_session(
            session_id,
            cols.max(20),
            rows.max(5),
            Arc::clone(&self.bus),
            Arc::clone(&self.sessions),
            output_tx,
            control_rx,
        );

        Ok((summary, output_rx))
    }

    pub fn write(&self, session_id: &str, data: Bytes) -> Result<()> {
        let tx = self.get_control_tx(session_id)?;
        tx.try_send(SessionControl::Input(data))
            .map_err(|e| KorshError::Ssh(format!("failed to queue session input: {e}")))
    }

    pub fn resize(&self, session_id: &str, cols: u32, rows: u32) -> Result<()> {
        let tx = self.get_control_tx(session_id)?;
        tx.try_send(SessionControl::Resize { cols, rows })
            .map_err(|e| KorshError::Ssh(format!("failed to queue resize: {e}")))
    }

    pub fn disconnect(&self, session_id: &str) -> Result<()> {
        let tx = self.get_control_tx(session_id)?;
        let _ = tx.try_send(SessionControl::Disconnect);
        set_session_state(
            &self.sessions,
            &self.bus,
            session_id,
            SessionState::Disconnected,
            Some("disconnected by client".to_string()),
        );
        Ok(())
    }

    pub fn list(&self) -> Vec<SessionSummary> {
        let Ok(guard) = self.sessions.read() else {
            return Vec::new();
        };
        let mut items: Vec<SessionSummary> = guard.values().map(|s| s.summary.clone()).collect();
        items.sort_by(|a, b| a.label.cmp(&b.label).then_with(|| a.id.cmp(&b.id)));
        items
    }

    fn get_control_tx(&self, session_id: &str) -> Result<mpsc::Sender<SessionControl>> {
        let guard = self
            .sessions
            .read()
            .map_err(|_| KorshError::Ssh("session registry lock poisoned".to_string()))?;
        guard
            .get(session_id)
            .map(|s| s.control_tx.clone())
            .ok_or_else(|| KorshError::SessionNotFound(session_id.to_string()))
    }
}

pub(crate) fn set_session_state(
    sessions: &Arc<RwLock<HashMap<SessionId, ActiveSession>>>,
    bus: &Arc<EventBus>,
    session_id: &str,
    state: SessionState,
    detail: Option<String>,
) {
    if let Ok(mut guard) = sessions.write() {
        if let Some(entry) = guard.get_mut(session_id) {
            if entry.summary.state == state {
                return;
            }
            entry.summary.state = state;
        }
    }
    bus.publish(CoreEvent::SessionStateChanged {
        session_id: session_id.to_string(),
        state,
        detail,
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::time::{timeout, Duration};

    #[tokio::test]
    async fn loopback_session_echoes_commands_resizes_and_disconnects() {
        let bus = Arc::new(EventBus::new(64));
        let mut events = bus.subscribe();
        let mgr = SessionManager::new(Arc::clone(&bus));

        let (summary, mut output_rx) = mgr
            .connect_loopback(Some("test-loopback".into()), 100, 32)
            .expect("connect loopback");
        assert_eq!(summary.state, SessionState::Connected);
        assert_eq!(summary.transport, SessionTransportKind::Loopback);

        // Verify initial banner arrives
        let banner = timeout(Duration::from_secs(2), output_rx.recv())
            .await
            .expect("banner timeout")
            .expect("banner bytes");
        let banner_str = String::from_utf8_lossy(&banner);
        assert!(banner_str.contains("Korsh"));

        // Send a command + resize
        mgr.resize(&summary.id, 120, 40).expect("resize ok");
        mgr.write(&summary.id, Bytes::from_static(b"uname -a\r"))
            .expect("write ok");

        let mut collected = String::new();
        for _ in 0..10 {
            match timeout(Duration::from_millis(300), output_rx.recv()).await {
                Ok(Some(chunk)) => {
                    collected.push_str(&String::from_utf8_lossy(&chunk));
                    if collected.contains("korsh-core") {
                        break;
                    }
                }
                _ => break,
            }
        }
        assert!(
            collected.contains("korsh-core"),
            "expected uname output in: {collected}"
        );

        mgr.disconnect(&summary.id).expect("disconnect ok");

        let mut saw_connected = false;
        let mut saw_disconnected = false;
        while let Ok(evt) = events.try_recv() {
            if let CoreEvent::SessionStateChanged {
                session_id, state, ..
            } = evt
            {
                if session_id == summary.id {
                    if state == SessionState::Connected {
                        saw_connected = true;
                    }
                    if state == SessionState::Disconnected {
                        saw_disconnected = true;
                    }
                }
            }
        }
        assert!(saw_connected);
        assert!(saw_disconnected);
    }
}
