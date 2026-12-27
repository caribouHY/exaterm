use std::time::Duration;

use crate::connect_attempt::{run_with_attempt, ConnectAttempt};
use russh::{client, Channel, ChannelMsg, Disconnect};

use super::diagnostics::SshDiagnostic;
use super::io::{
    run_ssh_operation_with_timeout, SSH_CHANNEL_OPEN_TIMEOUT, SSH_CHANNEL_OPEN_TIMEOUT_ERROR,
    SSH_PTY_TIMEOUT, SSH_PTY_TIMEOUT_ERROR, SSH_SHELL_TIMEOUT, SSH_SHELL_TIMEOUT_ERROR,
};

pub(super) const SSH_SETUP_CLEANUP_TIMEOUT: Duration = Duration::from_secs(5);

pub(super) async fn start_session<H, J>(
    handle: &client::Handle<H>,
    jump_handle: Option<&client::Handle<J>>,
    cols: u32,
    rows: u32,
    diagnostic: Option<&SshDiagnostic>,
    mut attempt: Option<&mut ConnectAttempt>,
) -> Result<(Channel<client::Msg>, StartupOutput), String>
where
    H: client::Handler + 'static,
    J: client::Handler + 'static,
{
    let mut channel = None;
    let result = run_with_attempt(
        attempt.as_deref(),
        Box::pin(open_and_start_shell(
            handle,
            &mut channel,
            cols,
            rows,
            diagnostic,
        )),
    )
    .await;
    let result = result.and_then(|output| {
        if attempt
            .as_mut()
            .is_some_and(|attempt| !attempt.begin_completion())
        {
            Err("The SSH connection attempt was cancelled".to_string())
        } else {
            Ok(output)
        }
    });
    match result {
        Ok(output) => Ok((
            channel.expect("successful shell setup owns a channel"),
            output,
        )),
        Err(error) => {
            cleanup_failed_connection(channel.as_ref(), handle, jump_handle).await;
            Err(error)
        }
    }
}

pub(super) async fn open_and_start_shell<H: client::Handler + 'static>(
    handle: &client::Handle<H>,
    channel_slot: &mut Option<Channel<client::Msg>>,
    cols: u32,
    rows: u32,
    diagnostic: Option<&SshDiagnostic>,
) -> Result<StartupOutput, String> {
    if let Some(diagnostic) = diagnostic {
        diagnostic.progress("target", "opening_session");
        diagnostic.info("target: opening session channel");
    }
    *channel_slot = Some(
        run_ssh_operation_with_timeout(
            SSH_CHANNEL_OPEN_TIMEOUT,
            SSH_CHANNEL_OPEN_TIMEOUT_ERROR,
            async {
                handle
                    .channel_open_session()
                    .await
                    .map_err(|error| format!("Failed to open the SSH channel: {error}"))
            },
        )
        .await?,
    );
    let channel = channel_slot.as_mut().expect("session channel was opened");
    if let Some(diagnostic) = diagnostic {
        diagnostic.info("target: requesting pty");
    }
    let mut startup = StartupOutput::default();
    ShellStartRequest::Pty { cols, rows }
        .send_and_confirm(channel, &mut startup)
        .await?;
    if let Some(diagnostic) = diagnostic {
        diagnostic.info("target: requesting shell");
    }
    ShellStartRequest::Shell
        .send_and_confirm(channel, &mut startup)
        .await?;
    Ok(startup)
}

// Waiting for buffer space here would block the PTY or shell reply behind the data.
const STARTUP_OUTPUT_LIMIT: usize = 1024 * 1024;

#[derive(Default)]
pub(super) struct StartupOutput {
    bytes: Vec<u8>,
    // Compact boundaries avoid allocating a ChannelMsg per byte for alternating streams.
    ends: Vec<(u32, bool)>,
}

impl StartupOutput {
    fn push(&mut self, message: ChannelMsg) -> Result<(), String> {
        let (data, extended) = match message {
            ChannelMsg::Data { data } => (data, false),
            ChannelMsg::ExtendedData { data, .. } => (data, true),
            _ => return Ok(()),
        };
        if data.len() > STARTUP_OUTPUT_LIMIT - self.bytes.len() {
            return Err("SSH startup output exceeded the buffer limit".into());
        }
        if !data.is_empty() {
            self.bytes.extend_from_slice(&data);
            self.ends.push((self.bytes.len() as u32, extended));
        }
        Ok(())
    }

    pub(super) fn chunks(&self) -> impl Iterator<Item = (&[u8], bool)> {
        let mut start = 0;
        self.ends.iter().map(move |&(end, extended)| {
            let bytes = &self.bytes[start..end as usize];
            start = end as usize;
            (bytes, extended)
        })
    }
}

enum ShellStartRequest {
    Pty { cols: u32, rows: u32 },
    Shell,
}

impl ShellStartRequest {
    async fn send_and_confirm(
        self,
        channel: &mut Channel<client::Msg>,
        startup: &mut StartupOutput,
    ) -> Result<(), String> {
        let (timeout, timeout_error, failure) = match self {
            Self::Pty { .. } => (SSH_PTY_TIMEOUT, SSH_PTY_TIMEOUT_ERROR, "PTY request failed"),
            Self::Shell => (
                SSH_SHELL_TIMEOUT,
                SSH_SHELL_TIMEOUT_ERROR,
                "Shell request failed",
            ),
        };
        run_ssh_operation_with_timeout(timeout, timeout_error, async {
            match self {
                Self::Pty { cols, rows } => {
                    channel
                        .request_pty(true, "xterm-256color", cols, rows, 0, 0, &[])
                        .await
                }
                Self::Shell => channel.request_shell(true).await,
            }
            .map_err(|_| failure.to_string())?;
            loop {
                match channel.wait().await {
                    Some(ChannelMsg::Success) => return Ok(()),
                    Some(ChannelMsg::Failure | ChannelMsg::Eof | ChannelMsg::Close) | None => {
                        return Err(failure.to_string());
                    }
                    Some(message) => startup.push(message)?,
                }
            }
        })
        .await
    }
}

pub(super) async fn cleanup_failed_connection<H, J>(
    channel: Option<&Channel<client::Msg>>,
    handle: &client::Handle<H>,
    jump_handle: Option<&client::Handle<J>>,
) where
    H: client::Handler + 'static,
    J: client::Handler + 'static,
{
    // A blocked close must not prevent either transport from receiving disconnect.
    let _ = tokio::time::timeout(SSH_SETUP_CLEANUP_TIMEOUT, async {
        tokio::join!(
            async {
                if let Some(channel) = channel {
                    let _ = channel.close().await;
                }
            },
            async {
                let _ = handle
                    .disconnect(Disconnect::ByApplication, "Connection setup failed", "en")
                    .await;
            },
            async {
                if let Some(jump_handle) = jump_handle {
                    let _ = jump_handle
                        .disconnect(Disconnect::ByApplication, "Connection setup failed", "en")
                        .await;
                }
            },
        );
    })
    .await;
}

#[cfg(test)]
mod tests;
