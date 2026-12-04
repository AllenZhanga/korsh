use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use tokio::sync::broadcast;

use crate::error::{KorshError, Result};
use crate::plugin::PluginState;
use crate::session::SessionState;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum NotificationLevel {
    Info,
    Warning,
    Error,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum CoreEvent {
    SessionStateChanged {
        session_id: String,
        state: SessionState,
        detail: Option<String>,
    },
    HostKeyObserved {
        host: String,
        port: u16,
        key_type: String,
        fingerprint: String,
        accepted: bool,
    },
    PluginStateChanged {
        plugin_id: String,
        state: PluginState,
    },
    Notification {
        level: NotificationLevel,
        title: String,
        message: String,
    },
}

/// Broadcast event bus decoupling microkernel subsystems from UI/CLI consumers.
#[derive(Debug)]
pub struct EventBus {
    tx: broadcast::Sender<CoreEvent>,
}

impl EventBus {
    pub fn new(capacity: usize) -> Self {
        let (tx, _) = broadcast::channel(capacity.max(16));
        Self { tx }
    }

    pub fn publish(&self, event: CoreEvent) {
        // Ignore SendError when there are currently no active subscribers.
        let _ = self.tx.send(event);
    }

    pub fn subscribe(&self) -> broadcast::Receiver<CoreEvent> {
        self.tx.subscribe()
    }
}

impl Default for EventBus {
    fn default() -> Self {
        Self::new(256)
    }
}

pub type CommandHandler = Arc<
    dyn Fn(serde_json::Value) -> Pin<Box<dyn Future<Output = Result<serde_json::Value>> + Send>>
        + Send
        + Sync,
>;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CommandInfo {
    pub id: String,
    pub description: String,
}

struct RegisteredCommand {
    info: CommandInfo,
    handler: CommandHandler,
}

/// Structured command dispatcher shared by built-in subsystems and plugins.
pub struct CommandDispatcher {
    commands: RwLock<HashMap<String, RegisteredCommand>>,
}

impl CommandDispatcher {
    pub fn new() -> Self {
        Self {
            commands: RwLock::new(HashMap::new()),
        }
    }

    pub fn register<F, Fut>(
        &self,
        id: impl Into<String>,
        description: impl Into<String>,
        handler: F,
    ) -> Result<()>
    where
        F: Fn(serde_json::Value) -> Fut + Send + Sync + 'static,
        Fut: Future<Output = Result<serde_json::Value>> + Send + 'static,
    {
        let id = id.into();
        if id.trim().is_empty() {
            return Err(KorshError::InvalidParams(
                "command id cannot be empty".to_string(),
            ));
        }

        let wrapped: CommandHandler = Arc::new(move |params| Box::pin(handler(params)));
        let entry = RegisteredCommand {
            info: CommandInfo {
                id: id.clone(),
                description: description.into(),
            },
            handler: wrapped,
        };

        let mut guard = self
            .commands
            .write()
            .map_err(|_| KorshError::Plugin("command registry lock poisoned".to_string()))?;
        guard.insert(id, entry);
        Ok(())
    }

    pub fn unregister(&self, id: &str) -> Result<bool> {
        let mut guard = self
            .commands
            .write()
            .map_err(|_| KorshError::Plugin("command registry lock poisoned".to_string()))?;
        Ok(guard.remove(id).is_some())
    }

    pub fn list(&self) -> Vec<CommandInfo> {
        let Ok(guard) = self.commands.read() else {
            return Vec::new();
        };
        let mut list: Vec<CommandInfo> = guard.values().map(|c| c.info.clone()).collect();
        list.sort_by(|a, b| a.id.cmp(&b.id));
        list
    }

    pub async fn dispatch(
        &self,
        id: &str,
        params: serde_json::Value,
    ) -> Result<serde_json::Value> {
        let handler = {
            let guard = self
                .commands
                .read()
                .map_err(|_| KorshError::Plugin("command registry lock poisoned".to_string()))?;
            guard
                .get(id)
                .map(|c| Arc::clone(&c.handler))
                .ok_or_else(|| KorshError::CommandNotFound(id.to_string()))?
        };
        handler(params).await
    }
}

impl Default for CommandDispatcher {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn event_bus_publishes_and_receives() {
        let bus = EventBus::new(16);
        let mut rx = bus.subscribe();

        bus.publish(CoreEvent::Notification {
            level: NotificationLevel::Info,
            title: "ready".into(),
            message: "korsh-core started".into(),
        });

        let evt = rx.recv().await.expect("should receive published event");
        match evt {
            CoreEvent::Notification {
                level,
                title,
                message,
            } => {
                assert_eq!(level, NotificationLevel::Info);
                assert_eq!(title, "ready");
                assert_eq!(message, "korsh-core started");
            }
            other => panic!("unexpected event: {other:?}"),
        }
    }

    #[tokio::test]
    async fn command_dispatcher_registers_dispatches_and_errors_on_missing() {
        let dispatcher = CommandDispatcher::new();
        dispatcher
            .register("echo.ping", "Echo test command", |params| async move {
                Ok(json!({ "pong": params }))
            })
            .expect("register succeeds");

        let res = dispatcher
            .dispatch("echo.ping", json!({ "n": 42 }))
            .await
            .expect("dispatch succeeds");
        assert_eq!(res, json!({ "pong": { "n": 42 } }));

        let err = dispatcher
            .dispatch("missing.cmd", json!({}))
            .await
            .expect_err("missing command should fail");
        assert!(matches!(err, KorshError::CommandNotFound(_)));
    }
}
