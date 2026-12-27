use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use std::time::Duration;

use futures::FutureExt;
use russh::keys::PublicKeyOrCertificate;
use russh::{ChannelMsg, ChannelReadHalf, Disconnect};
use tauri::{AppHandle, Emitter};
use tokio::sync::{oneshot, watch, Mutex};
use tokio::task::JoinHandle;
use tokio::time;

use crate::logger;
use crate::logger::LoggerState;
use crate::ssh::authentication_prompt::SshAuthenticationPromptState;
use crate::ssh::diagnostics::SshDiagnostic;
use crate::ssh::host_key::{verify_server_key, HostKeyVerifier, SshHostKeyHandler};
use crate::ssh::host_key_prompt::{SshHostKeyPromptState, SshHostKeyPrompter};
use crate::terminal_control::{TerminalControlState, TerminalOutputEvent};
use crate::workspace::{emit_workspace_updated, WorkspaceState};

pub(super) struct SshSession {
    pub(super) handle: russh::client::Handle<SshClientHandler>,
    pub(super) channel: Arc<Mutex<russh::ChannelWriteHalf<russh::client::Msg>>>,
    pub(super) jump_handle: Option<russh::client::Handle<SshHostKeyHandler>>,
    pub(super) read_processor: SshReadProcessor,
}

pub(super) const SSH_CONNECT_TIMEOUT: Duration = Duration::from_secs(30);
pub(super) const SSH_AUTH_TIMEOUT: Duration = Duration::from_secs(30);
pub(super) const SSH_CHANNEL_OPEN_TIMEOUT: Duration = Duration::from_secs(15);
pub(super) const SSH_PTY_TIMEOUT: Duration = Duration::from_secs(10);
pub(super) const SSH_SHELL_TIMEOUT: Duration = Duration::from_secs(10);
const SSH_WRITE_TIMEOUT: Duration = Duration::from_secs(30);
const SSH_RESIZE_TIMEOUT: Duration = Duration::from_secs(5);
pub(super) const SSH_CONNECT_TIMEOUT_ERROR: &str = "SSH connection timed out";
pub(super) const SSH_AUTH_TIMEOUT_ERROR: &str = "SSH authentication timed out";
pub(super) const SSH_CHANNEL_OPEN_TIMEOUT_ERROR: &str = "Opening the SSH channel timed out";
pub(super) const SSH_JUMP_CHANNEL_OPEN_TIMEOUT_ERROR: &str =
    "Opening the SSH jump channel timed out";
pub(super) const SSH_PTY_TIMEOUT_ERROR: &str = "PTY request timed out";
pub(super) const SSH_SHELL_TIMEOUT_ERROR: &str = "Shell request timed out";
pub(super) const SSH_WRITE_ERROR: &str = "SSH send error";
pub(super) const SSH_WRITE_TIMEOUT_ERROR: &str = "SSH send timed out";
const SSH_RESIZE_ERROR: &str = "SSH resize error";
const SSH_RESIZE_TIMEOUT_ERROR: &str = "SSH resize timed out";

pub(super) async fn run_ssh_operation_with_timeout<T, F>(
    timeout: Duration,
    timeout_message: &'static str,
    operation: F,
) -> Result<T, String>
where
    F: Future<Output = Result<T, String>>,
{
    match time::timeout(timeout, operation).await {
        Ok(result) => result,
        Err(_) => Err(timeout_message.to_string()),
    }
}

pub(super) async fn run_ssh_channel_operation_with_timeout<F>(
    timeout: Duration,
    timeout_message: &'static str,
    operation: F,
) -> Result<(), String>
where
    F: Future<Output = Result<(), String>>,
{
    run_ssh_operation_with_timeout(timeout, timeout_message, operation).await
}

#[derive(Clone)]
pub struct SshState {
    pub(super) sessions: SshSessions,
    pub(super) connect_attempts: crate::connect_attempt::ConnectAttemptState,
    pub(super) password_cache: super::password_cache::PasswordCache,
    pub(crate) authentication_prompts: SshAuthenticationPromptState,
    pub(crate) host_key_prompts: SshHostKeyPromptState,
}

pub(super) enum SshSessionEntry<T> {
    Active(T),
    Finalizing(watch::Receiver<bool>),
}

type SshSessionMap<T> = Arc<Mutex<HashMap<String, SshSessionEntry<T>>>>;
pub(super) type SshSessions = SshSessionMap<SshSession>;

pub(super) async fn start_ssh_cleanup<T, F, Fut>(
    sessions: &SshSessionMap<T>,
    session_id: &str,
    cleanup: F,
) -> Option<watch::Receiver<bool>>
where
    T: Send + 'static,
    F: FnOnce(T) -> Fut + Send + 'static,
    Fut: Future<Output = ()> + Send + 'static,
{
    let mut entries = sessions.lock().await;
    let entry = entries.get_mut(session_id)?;
    if let SshSessionEntry::Finalizing(completion) = entry {
        return Some(completion.clone());
    }
    let (finished, completion) = watch::channel(false);
    let SshSessionEntry::Active(session) =
        std::mem::replace(entry, SshSessionEntry::Finalizing(completion.clone()))
    else {
        unreachable!();
    };
    let sessions = sessions.clone();
    let session_id = session_id.to_owned();
    tokio::spawn(async move {
        cleanup(session).await;
        let mut entries = sessions.lock().await;
        finished.send_replace(true);
        entries.remove(&session_id);
    });
    Some(completion)
}

impl SshState {
    pub fn new() -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            connect_attempts: crate::connect_attempt::ConnectAttemptState::new(
                "The SSH connection attempt was cancelled",
                "An SSH connection attempt with this request ID already exists",
            ),
            password_cache: super::password_cache::PasswordCache::default(),
            authentication_prompts: SshAuthenticationPromptState::default(),
            host_key_prompts: SshHostKeyPromptState::default(),
        }
    }
}

pub(super) struct SshClientHandler {
    pub(super) host_verifier: HostKeyVerifier,
    pub(super) host_key_prompter: Option<SshHostKeyPrompter>,
    pub(super) diagnostic: SshDiagnostic,
}

impl russh::client::Handler for SshClientHandler {
    type Error = russh::Error;

    fn check_server_key(
        &mut self,
        server_public_key: &PublicKeyOrCertificate,
    ) -> impl Future<Output = Result<bool, Self::Error>> + Send {
        let verifier = self.host_verifier.clone();
        let prompter = self.host_key_prompter.clone();
        let diagnostic = self.diagnostic.clone();
        let server_public_key = super::host_key::raw_host_key(server_public_key);
        async move {
            let Some(server_public_key) = server_public_key else {
                return Ok(false);
            };
            verify_server_key(
                verifier,
                prompter,
                "target",
                Some(diagnostic),
                server_public_key,
            )
            .await
        }
    }
}

struct SshCleanup {
    app: AppHandle,
    session_id: String,
    terminals: TerminalControlState,
    workspace: WorkspaceState,
    logger: Option<LoggerState>,
}

impl SshCleanup {
    async fn run(self, session: SshSession, explicit: bool) {
        if explicit {
            {
                let channel = session.channel.lock().await;
                let _ = channel.eof().await;
                let _ = channel.close().await;
            }
            let _ = session
                .handle
                .disconnect(Disconnect::ByApplication, "User disconnected", "en")
                .await;
        }
        if let Some(jump_handle) = &session.jump_handle {
            let reason = if explicit {
                "User disconnected"
            } else {
                "Target disconnected"
            };
            let _ = jump_handle
                .disconnect(Disconnect::ByApplication, reason, "en")
                .await;
        }
        session.read_processor.finish().await;
        let auto_close = self.terminals.mark_disconnected(&self.session_id).await;
        if let Some(snapshot) = self
            .workspace
            .mark_disconnected(&self.session_id, auto_close)
            .await
        {
            emit_workspace_updated(&self.app, &snapshot);
        }
        if let Some(logger) = &self.logger {
            logger::clear_session_logs(logger, &self.session_id).await;
        }
        let _ = self.app.emit("ssh://disconnected", &self.session_id);
    }
}

pub(super) struct SshReadProcessor {
    stop: oneshot::Sender<()>,
    worker: JoinHandle<()>,
}

impl SshReadProcessor {
    async fn finish(self) {
        let _ = self.stop.send(());
        let _ = self.worker.await;
    }
}

pub(super) fn spawn_ssh_read_processor(
    runtime: &super::connection::SshConnectRuntime<'_>,
    session_id: &str,
    mut reader: ChannelReadHalf,
    startup: super::shell::StartupOutput,
) -> SshReadProcessor {
    let sessions = runtime.state.sessions.clone();
    let cleanup = SshCleanup {
        app: runtime.app.clone(),
        session_id: session_id.to_owned(),
        terminals: runtime.terminals.clone(),
        workspace: runtime.workspace.clone(),
        logger: runtime.logger.cloned(),
    };
    let session_id = session_id.to_owned();
    let (stop, stop_requested) = oneshot::channel();
    let worker = tokio::spawn(async move {
        process_ssh_output(
            &cleanup.terminals,
            &session_id,
            startup,
            &mut reader,
            stop_requested,
            |event, output| {
                let _ = cleanup.app.emit(event, output);
            },
        )
        .await;
        // The channel also ends when a jump transport disappears without a disconnect callback.
        // Schedule cleanup without waiting for it: the cleanup owner joins this worker.
        start_ssh_cleanup(&sessions, &session_id, |session| {
            cleanup.run(session, false)
        })
        .await;
    });
    SshReadProcessor { stop, worker }
}

pub(super) async fn process_ssh_output(
    terminals: &TerminalControlState,
    session_id: &str,
    startup: super::shell::StartupOutput,
    reader: &mut ChannelReadHalf,
    mut stop: oneshot::Receiver<()>,
    mut emit: impl FnMut(&str, TerminalOutputEvent),
) {
    let data_event = format!("ssh://data/{session_id}");
    let error_event = format!("ssh://error/{session_id}");
    for (data, extended) in startup.chunks() {
        if let Some(output) = terminals.append_output(session_id, data).await {
            emit(if extended { &error_event } else { &data_event }, output);
        }
    }
    drop(startup);
    let mut draining = false;
    loop {
        let message = if draining {
            // An explicit disconnect need not receive a peer close. Drain already queued messages.
            reader.wait().now_or_never().flatten()
        } else {
            tokio::select! {
                biased;
                _ = &mut stop => {
                    draining = true;
                    continue;
                }
                message = reader.wait() => message,
            }
        };
        let (stream, data) = match message {
            Some(ChannelMsg::Data { data }) => (&data_event, data),
            Some(ChannelMsg::ExtendedData { data, .. }) => (&error_event, data),
            Some(ChannelMsg::Close) | None => break,
            _ => continue,
        };
        if let Some(output) = terminals.append_output(session_id, &data).await {
            emit(stream, output);
        }
    }
}

async fn active_channel(
    state: &SshState,
    session_id: &str,
) -> Result<Arc<Mutex<russh::ChannelWriteHalf<russh::client::Msg>>>, String> {
    match state.sessions.lock().await.get(session_id) {
        Some(SshSessionEntry::Active(session)) => Ok(session.channel.clone()),
        _ => Err("Session not found".into()),
    }
}

pub async fn ssh_write(
    state: tauri::State<'_, SshState>,
    terminals: tauri::State<'_, crate::terminal_control::TerminalControlState>,
    session_id: String,
    data: String,
) -> Result<(), String> {
    write_data(&state, terminals.inner(), &session_id, data).await
}

pub async fn write_data(
    state: &SshState,
    terminals: &crate::terminal_control::TerminalControlState,
    session_id: &str,
    data: String,
) -> Result<(), String> {
    let channel = active_channel(state, session_id).await?;
    let data = terminals.encode_input(session_id, &data).await?;

    run_ssh_channel_operation_with_timeout(
        SSH_WRITE_TIMEOUT,
        SSH_WRITE_TIMEOUT_ERROR,
        async move {
            channel
                .lock()
                .await
                .data_bytes(data)
                .await
                .map_err(|_| SSH_WRITE_ERROR.to_string())
        },
    )
    .await?;

    Ok(())
}

/// Resize SSH terminal
pub async fn ssh_resize(
    state: tauri::State<'_, SshState>,
    session_id: String,
    cols: u32,
    rows: u32,
) -> Result<(), String> {
    let channel = active_channel(&state, &session_id).await?;
    run_ssh_channel_operation_with_timeout(
        SSH_RESIZE_TIMEOUT,
        SSH_RESIZE_TIMEOUT_ERROR,
        async move {
            channel
                .lock()
                .await
                .window_change(cols, rows, 0, 0)
                .await
                .map_err(|_| SSH_RESIZE_ERROR.to_string())
        },
    )
    .await?;

    Ok(())
}

/// Disconnect SSH session
pub async fn ssh_disconnect(
    app: AppHandle,
    state: tauri::State<'_, SshState>,
    terminals: tauri::State<'_, TerminalControlState>,
    workspace: tauri::State<'_, WorkspaceState>,
    logger: tauri::State<'_, LoggerState>,
    session_id: String,
) -> Result<(), String> {
    disconnect(
        &app,
        &state,
        &terminals,
        &workspace,
        Some(&logger),
        &session_id,
    )
    .await
}

pub(crate) async fn disconnect(
    app: &AppHandle,
    state: &SshState,
    terminals: &TerminalControlState,
    workspace: &WorkspaceState,
    logger: Option<&LoggerState>,
    session_id: &str,
) -> Result<(), String> {
    let cleanup = SshCleanup {
        app: app.clone(),
        session_id: session_id.to_owned(),
        terminals: terminals.clone(),
        workspace: workspace.clone(),
        logger: logger.cloned(),
    };
    if let Some(mut completion) = start_ssh_cleanup(&state.sessions, session_id, |session| {
        cleanup.run(session, true)
    })
    .await
    {
        completion
            .wait_for(|finished| *finished)
            .await
            .map_err(|_| "SSH disconnect task did not complete".to_string())?;
    } else if let Some(logger) = logger {
        // An automatic log can have started after the protocol was already finalized.
        logger::clear_session_logs(logger, session_id).await;
    }
    Ok(())
}
