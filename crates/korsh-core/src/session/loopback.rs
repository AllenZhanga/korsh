use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use bytes::Bytes;
use tokio::sync::mpsc;

use crate::bus::EventBus;
use crate::session::{set_session_state, ActiveSession, SessionControl, SessionId, SessionState};

const PROMPT: &str = "\x1b[38;5;39mkorsh\x1b[0m:\x1b[38;5;245m~\x1b[0m$ ";

pub(crate) fn spawn_loopback_session(
    session_id: SessionId,
    initial_cols: u32,
    initial_rows: u32,
    bus: Arc<EventBus>,
    sessions: Arc<RwLock<HashMap<SessionId, ActiveSession>>>,
    output_tx: mpsc::Sender<Bytes>,
    mut control_rx: mpsc::Receiver<SessionControl>,
) {
    tokio::spawn(async move {
        let mut cols = initial_cols;
        let mut rows = initial_rows;
        let mut line_buf = String::new();

        let banner = format!(
            "\r\n\x1b[1;36mKorsh Microkernel Loopback PTY\x1b[0m  \x1b[90m({}x{})\x1b[0m\r\n\
             \x1b[90mStreaming raw bytes over Rust korsh-core -> Tauri Channel -> xterm.js\x1b[0m\r\n\
             Type \x1b[33mhelp\x1b[0m for built-in demo commands, or \x1b[33mexit\x1b[0m to close.\r\n\r\n{}",
            cols, rows, PROMPT
        );

        if output_tx.send(Bytes::from(banner)).await.is_err() {
            return;
        }

        while let Some(ctrl) = control_rx.recv().await {
            match ctrl {
                SessionControl::Resize {
                    cols: next_cols,
                    rows: next_rows,
                } => {
                    cols = next_cols;
                    rows = next_rows;
                }
                SessionControl::Disconnect => {
                    let _ = output_tx
                        .send(Bytes::from_static(b"\r\n\x1b[90m[session closed]\x1b[0m\r\n"))
                        .await;
                    break;
                }
                SessionControl::Input(bytes) => {
                    let mut out = String::new();
                    let text = String::from_utf8_lossy(&bytes);
                    let mut should_exit = false;

                    for ch in text.chars() {
                        match ch {
                            '\r' | '\n' => {
                                out.push_str("\r\n");
                                let cmd = line_buf.trim().to_string();
                                line_buf.clear();

                                match cmd.as_str() {
                                    "" => {}
                                    "help" => {
                                        out.push_str(
                                            "Available commands:\r\n  \
                                             \x1b[36mhelp\x1b[0m      Show this command summary\r\n  \
                                             \x1b[36mstatus\x1b[0m    Inspect active loopback PTY dimensions\r\n  \
                                             \x1b[36muname -a\x1b[0m  Display Korsh microkernel runtime string\r\n  \
                                             \x1b[36mls\x1b[0m        List sample workspace files\r\n  \
                                             \x1b[36mclear\x1b[0m     Clear terminal screen\r\n  \
                                             \x1b[36mexit\x1b[0m      Close this loopback session\r\n",
                                        );
                                    }
                                    "status" => {
                                        out.push_str(&format!(
                                            "session={} transport=loopback pty={}x{}\r\n",
                                            session_id, cols, rows
                                        ));
                                    }
                                    "uname -a" | "uname" => {
                                        out.push_str(
                                            "Korsh korsh-core 0.1.0-alpha headless-microkernel rust/tokio x86_64\r\n",
                                        );
                                    }
                                    "ls" => {
                                        out.push_str(
                                            "\x1b[34mcrates/\x1b[0m  \x1b[34mpackages/\x1b[0m  \x1b[34mplugins/\x1b[0m  \x1b[34mapps/\x1b[0m  Cargo.toml  README.md\r\n",
                                        );
                                    }
                                    "clear" => {
                                        out.push_str("\x1b[2J\x1b[H");
                                    }
                                    "exit" => {
                                        out.push_str("logout\r\n");
                                        should_exit = true;
                                    }
                                    other => {
                                        out.push_str(&format!(
                                            "\x1b[90mkorsh-loopback:\x1b[0m executed `{other}`\r\n"
                                        ));
                                    }
                                }

                                if !should_exit {
                                    out.push_str(PROMPT);
                                }
                            }
                            '\x7f' | '\x08' => {
                                if line_buf.pop().is_some() {
                                    out.push_str("\x08 \x08");
                                }
                            }
                            '\x03' => {
                                line_buf.clear();
                                out.push_str("^C\r\n");
                                out.push_str(PROMPT);
                            }
                            '\x0c' => {
                                out.push_str("\x1b[2J\x1b[H");
                                out.push_str(PROMPT);
                                out.push_str(&line_buf);
                            }
                            c if !c.is_control() => {
                                line_buf.push(c);
                                out.push(c);
                            }
                            _ => {}
                        }
                    }

                    if !out.is_empty() && output_tx.send(Bytes::from(out)).await.is_err() {
                        break;
                    }

                    if should_exit {
                        break;
                    }
                }
            }
        }

        set_session_state(
            &sessions,
            &bus,
            &session_id,
            SessionState::Disconnected,
            Some("loopback session terminated".to_string()),
        );
    });
}
