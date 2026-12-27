# ExaTerm Architecture

This document describes the current runtime architecture and durable ownership boundaries of ExaTerm. Update it when a change alters responsibilities across the React frontend, Rust backend, workspace model, protocol sessions, logging, or external-control interfaces.

## Reading by Ownership

Start with [Design Principles](#design-principles) and the sections for the responsibilities being changed. Follow related ownership boundaries when needed; a local change does not require the complete runtime map.

- **Protocol connection, cancellation, or finalization:** [Backend Runtime](#backend-runtime), [Terminal Session Flow](#terminal-session-flow), and [GUI Connection Attempts](#gui-connection-attempts).
- **CLI/MCP operation results, JSON contracts, or permissions:** [Backend Runtime](#backend-runtime) and [External Control, MCP, and CLI](#external-control-mcp-and-cli). Connection operations also use the connection sections above; focus or placement uses workspace ownership; log operations use logging.
- **Tab placement, moving tabs, or window lifecycle:** [Workspace and Window Ownership](#workspace-and-window-ownership); also [Frontend Runtime](#frontend-runtime) when changing React projections and [Terminal Session Flow](#terminal-session-flow) when restoring output.
- **Log capture or lifecycle:** [Logging](#logging); also workspace ownership for cross-window movement and external control for client operations.
- **Configuration storage, credentials, or trust:** [Backend Runtime](#backend-runtime) and [Data and Storage](#data-and-storage); also terminal session flow for SSH host-key policy.
- **Frontend composition:** [Frontend Runtime](#frontend-runtime). Visual-only changes use the relevant sections of [CSS Architecture](CSS_ARCHITECTURE.md) instead of the full runtime architecture.

## System Shape

ExaTerm is a Windows-focused Tauri v2 desktop application.

- `src/` contains the React and TypeScript frontend.
- `src-tauri/src/` contains the Rust backend and Tauri commands.
- `src-tauri/src/lib.rs` creates shared backend state and registers commands exposed through `invoke`.
- `src/types/index.ts` contains frontend types that mirror selected backend payloads.
- `src/locales/en.json` and `src/locales/ja.json` contain user-visible UI text.

Windows is the primary beta target. Cross-platform changes must preserve the Windows experience and security model.

## Design Principles

- Treat terminal sessions as long-lived runtime resources. Settings changes and ordinary UI updates must not recreate or disconnect them.
- Treat terminal buffers, scrollback, logs, connection targets, usernames, prompts, command output, and API keys as sensitive.
- Keep network and device sessions in Rust. Keep presentation state in React unless cross-window or external-client coordination requires backend ownership.
- Keep configuration structures in `src-tauri/src/config.rs` synchronized with their mirrored TypeScript types in `src/types/index.ts`.
- Update both locale files when user-visible frontend text changes.
- Implement Tauri commands in the responsible backend module and register them in `src-tauri/src/lib.rs`.

## Frontend Runtime

`src/App.tsx` composes the application shell, terminal views, utility views, AI panel, configuration refresh, and UI prompts.

Major frontend areas are:

- `src/features/workspace-tabs/`: window-local workspace projection, revision filtering, terminal and utility tab ordering, workspace event subscriptions, tab lifecycle, and cross-window movement requests.
- `src/components/Terminal/`: xterm.js rendering, terminal input and output, resize handling, encoding support, and scrollback restoration.
- `src/components/Connection/`: SSH, Serial, and Telnet forms, saved profiles, connection history, SSH host-key confirmation, and session creation.
- `src/components/Settings/`: configuration editing and AI API-key save or clear flows. `settingsSaveController` owns the draft, saved baseline, submission snapshots, provider edit generations, resource results, and serialized key mutations. Successful config responses rebase subsequent edits onto the backend three-way merge result; successful key operations clear only their submitted input generation. Secret inputs remain private to the controller and password controls, outside public snapshots and errors. Key-only completion emits the existing configuration-update event so AI availability reloads.
- `src/components/AI/`: provider and model selection and AI chat presentation.
- `src/components/Log/`: session-log listing.
- `src/components/TitleBar/`, `src/components/Terminal/TerminalTabs`, and `src/components/StatusBar/`: application navigation and terminal controls.

Terminal views may remount when a tab moves between windows, but a move must not disconnect or recreate the backend session. The destination restores bounded recent output from the backend and resumes live output handling.

The backend decodes retained output once and tags protocol output events with the same Unicode code-point cursor ranges used by snapshots and deltas. SSH stdout and extended data share the session decoder and cursor. Serial/Telnet errors are non-retained strings. The frontend applies only ranges beyond its displayed cursor, including events that cross the final restoration response; equal text at different cursors is separate output.

Restoration requests the backend retention ceiling and performs at most five initial delta reads. Remaining events continue in scheduled tasks, each writing at most 20,000 code points and processing at most 256 events. Cursor gaps use one delta request at a time, with at most five reads before yielding. A failed or non-advancing recovery keeps pending events and retries when another event arrives. Backend retention truncation may advance past unavailable history; the restoration drain limit never discards pending events. Disposal cancels scheduled continuations and ignores late results without changing the backend session.

### GUI Connection Attempts

The connection-attempt controller owns the authoritative state of one GUI connection attempt. It applies transitions synchronously and publishes a read-only snapshot to React. The dialog owns editable form values and renders the snapshot; it does not maintain a second attempt reducer or execution flags. Connection inputs are captured when an attempt starts.

The controller issues request IDs and coordinates preparation, credential submission, cancellation, and session registration. Each pre-connection credential prompt also has its own ID, and submission consumes that prompt synchronously before asynchronous work starts. Secret values are excluded from the attempt snapshot and reducer; they remain in the credential input and short-lived execution state.

SSH credential preparation and protocol command construction remain separate from common attempt orchestration. Diagnostics subscribe using the controller's request ID and reject callbacks from obsolete subscriptions. Handshake authentication and host-key confirmation remain owned by Rust and the application-level SSH prompt queue.

Backend connection success starts finalization. A late cancellation response cannot reverse that transition. Logging starts at most once for the new session, terminal registration can retry using that same session, and history is recorded only after successful registration. A logging or history failure does not discard a successful connection. Existing sessions, terminal buffers, and logs are not reset by attempt transitions.

After tab registration fails, the GUI can retry registration or end the connection. Ending reserves the unregistered session under the workspace placement lock and blocks subsequent registration. If the workspace already owns the session, the GUI refreshes its projection and leaves the tab in its current window. Otherwise the backend completes protocol teardown and flushes and stops that session's log before the dialog closes. A teardown failure allows only ending to be retried.

When the dialog is disposed, pending preparation is abandoned and an in-flight connection is cancelled where possible. A late successful connection that has not entered terminal registration is released individually. If registration is already pending, the controller waits for its result: successful registration transfers ownership to the workspace, while failure releases the attempt's session after disposal. Normal dialog closure caused by successful registration does not disconnect that session.

## Backend Runtime

Backend state is created in `src-tauri/src/lib.rs` and managed through Tauri `State` values.

- `ssh.rs`, `serial.rs`, and `telnet.rs` own active protocol sessions, writes, resize behavior where supported, and disconnect handling.
- Telnet's codec bounds decoded subnegotiation payloads to 4 KiB and discards oversized or malformed frames until an unescaped terminator. Its session owner publishes retained-output and protocol registration before starting I/O, serializes resize with negotiation responses, and finalizes reader, writer, and explicit-disconnect completion once. Explicit disconnect also clears logs started late by GUI finalization.
- `ssh_known_hosts.rs` owns the ExaTerm known-hosts file and fingerprint trust decisions.
- `terminal_control.rs` retains decoded output and session status for external control and cross-window snapshot recovery.
- `logger.rs` owns at most one active plaintext log per session and distinguishes automatic and manual logging behavior.
- `config.rs` loads, defaults, migrates, and saves user configuration.
- `ai.rs` and `ai/` own provider catalogs, provider calls, error mapping, and secret lookup.
- `command_error.rs` defines stable structured Tauri command errors. React localizes known GUI errors through `src/features/backend-errors/`.

The backend does not retain GUI language state. External-control, MCP, and terminal CLI errors remain English and machine-readable.

The desktop application runs as a single GUI process. A later `exaterm.exe` invocation forwards its arguments to the existing process, which restores and focuses the most recently focused workspace window. SSH and Telnet startup requests are retained in a backend FIFO until that window can process them; an active connection dialog is never replaced by a later request.

## Workspace and Window Ownership

The Rust workspace subsystem uses `src-tauri/src/workspace.rs` as its facade:

- `workspace/model.rs` owns terminal-tab placement, order, active terminal tabs, window focus history, drag state, and invariants.
- `workspace/state.rs` exposes the async shared-state API.
- `workspace/commands.rs` owns Tauri commands, window creation, localization-independent command results, and workspace events.

Each terminal tab has exactly one owner window. Removal validates the invoking window against the actual owner and tab order under the placement lock. GUI close reserves that ownership before log stop or disconnect; moves and duplicate removal are rejected until the backend-owned teardown completes, even if the calling webview stops waiting. Log stop uses the existing per-session operation lock and metadata synchronization; log start rejects closing sessions. Detach validates ownership and performs synchronous native creation, registration, and transfer while holding placement, so a concurrent move cannot leave an orphan window. Moves, removal, and window rehoming invalidate affected drag references. Closing a window rehomes its tabs when another window remains. Moving or detaching a tab changes visible ownership without disconnecting the underlying protocol session or replacing its session ID.

Settings and Logs are window-local utility views. Rust owns terminal placement; React combines the backend terminal projection with local utility-tab state.

## Terminal Session Flow

1. A connection dialog calls the matching backend connection command.
2. Rust establishes the SSH, Serial, or Telnet session and registers its output state.
3. The frontend workspace lifecycle registers the returned session as a terminal tab.
4. `TerminalView` subscribes to protocol output and writes it to xterm.js.
5. User input is sent to the matching backend write command.
6. Disconnect state is projected through the workspace. By default the visible terminal buffer remains; enabling `terminal.auto_close_on_disconnect` removes the tab on future disconnections without ending the window. Retained backend output remains available to external control.

Retained terminal state freezes the auto-close policy on the first disconnect. Workspace placement applies removal under its existing lock, defers removal to a reserved explicit close, and suppresses late tab registration for auto-closed sessions. Late registration also finishes logs started during GUI or external-control finalization after protocol cleanup.

Workspace tab registration reads retained session status while holding placement ownership. Protocol teardown marks retained status before updating workspace state, so a tab registered after an early EOF remains disconnected.

GUI SSH connections verify and, when necessary, confirm the host key within the active handshake so authentication continues on the same TCP connection. Saved-profile external-control SSH connections require an already trusted key. Direct external-control SSH connections may confirm an unknown key in the preferred GUI window, but reject a mismatch with an existing known-hosts entry.

SSH session setup requests PTY allocation and shell startup sequentially, requiring each server success reply within a 10-second send-and-reply deadline. The setup owner retains the channel outside cancellable futures and registers a session only after both replies and the attempt completion check. Failed or cancelled setup closes the channel and disconnects the target and jump transports within a shared five-second cleanup deadline. The setup owner buffers up to 1 MiB of combined standard and extended data while awaiting both replies. Exceeding that limit fails setup. After registration the reader processes those messages first, then consumes the russh channel directly so its receive window follows terminal processing.

SSH keepalive settings are captured when a connection starts and applied to both target and jump transports through russh's protocol timer. Settings updates leave existing sessions unchanged. A keepalive timeout uses the existing disconnect owner to update session status and finish logs, applying the configured tab-close policy while preserving retained backend output.

The session reader schedules cleanup on channel close or transport loss, including jump transport failure without a disconnect callback. Peer and explicit disconnects share one cleanup operation. It drains accepted SSH output before flushing the session log, and explicit disconnect waits for that cleanup to finish.

Serial disconnect closes input acceptance under the session lock and discards unsent application output. A separate shutdown coordinator survives caller cancellation, clears the driver output buffer after the writer exits, waits for the read, write, and receive-FIFO workers and every local port handle to be released, and finalizes session state and logging once. Concurrent explicit and error-triggered disconnects share that completion.

Serial writes submit at most 4 KiB at a time and check shutdown between partial writes. Windows uses separate receive polling and transmission timeouts: receive polling remains 5 ms, while each fixed transmission block receives a monotonic deadline based on twice its nominal wire time plus one second, with a five-second minimum. Low baud rates reduce block size to keep the configured deadline at most 30 seconds. Partial writes and interrupted operations consume the same block deadline rather than extending it. Native timeout updates preserve the receive settings shared by cloned handles. Windows opens the COM port for overlapped I/O, with separate reader/writer events and operations so receive polling does not serialize transmission. The writer adapter receives the absolute block deadline on every attempt, including when the native timeout value is reused. Zero-byte writes, deadline exhaustion with unsent data, timeout-setting failures, and ordinary I/O errors use the existing error-triggered shutdown path.

On Windows, the writer publishes the original block deadline under a lock before starting each native write, checking the existing shutdown flag while holding that lock. After closing input acceptance, the coordinator reads that deadline and allows only the pending operation to finish within its remaining budget; neither disconnect nor partial progress starts a new budget. The writer retains that cutoff deadline even if its result arrives before the coordinator reads it, and stops before submitting any remainder or later queued block. Successful writes separately retain the latest original deadline for port release, including when the writer is already idle. A subsequent short write cannot shorten an earlier release budget or extend its own cancellation deadline. If cleanup completes successfully, the coordinator keeps the control port handle open until the retained deadline before clearing output and releasing it. The previous synchronous implementation showed that successful writes and even driver buffer flushes did not make immediate reuse reliable on the tested FTDI/device combination. The conservative release hold remains pending overlapped-device validation. This conservative hold uses the existing finite budgets rather than extending them or flushing queued application input. Writers with no recent transmission or expired deadlines receive no additional wait.

Once the original deadline expires, the coordinator signals cancellation to the Windows writer. Its event wait checks that signal and the absolute deadline at most every 5 ms, cancels only the pending write with CancelIoEx, and drains completion with GetOverlappedResult before releasing its buffer or event. Read operations retain the receive polling timeout and finish before reader handle release. Cancellation is a request, not proof that the driver stopped immediately; an in-flight operation may complete partly or normally before cancellation takes effect. The configured transmission deadline likewise does not guarantee a driver's wall-clock completion time or physical wire delivery. Port release does not guarantee device responsiveness after a forced cancellation or failed write. Other platforms retain the existing I/O timeout and write behavior. Already transmitted bytes cannot be recalled, and successful input submission means queue acceptance rather than device delivery.

## Logging

Logging is opt-in. A terminal session has at most one active log, regardless of whether it was started automatically or manually.

- Automatic and manually started logs share the same active, paused, and stopped lifecycle.
- The backend logger is authoritative for whether a log is active; workspace pause metadata never makes an inactive logger appear active.
- The backend retains each active log's sanitizer, pending writes, recording cursor, and pause state independently of terminal views. Decoded protocol output is captured once at reception; snapshots and deltas used for display never append logs.
- Start, pause, resume, stop, and final flush serialize with capture. Output received before start or during pause is excluded; moving a tab does not flush or reset an unfinished display-log line. The log format is selected when recording starts.
- Moving a tab preserves the backend log state and does not stop logging.
- MCP and the terminal CLI can control an allowed session log but cannot read log files directly.

`src/features/terminal-logging/` resolves GUI targets and reserves window-local save dialogs. Backend logger operations serialize per session through capture changes and workspace metadata synchronization using the current tab owner. Their responses carry the workspace snapshot so the caller applies the revision before acknowledging an external request, even if event delivery is delayed. Window-local controllers never replay stale metadata after a transfer. GUI entry points retain save-dialog and status-message behavior; external-control entry points retain request acknowledgements and wait for changed metadata to reach the UI before replying. External log-control events are delivered only to the session's current owner window.

External log requests use window-scoped subscriptions, and each pending acknowledgement is bound to the delivery window. The backend validates the invoking webview's window label before consuming a response; a response from another window leaves the request pending. Moving a tab during a request does not redeliver or repeat the operation: the original recipient can finish or reject that request, otherwise its existing deadline expires. Cancellation removes pending acknowledgement state.

Plaintext logs can contain commands, output, prompts, hostnames, usernames, device data, and accidental secrets. Changes to capture, storage, or control behavior must preserve the existing privacy boundary.

## External Control, MCP, and CLI

`src-tauri/src/external_control/` owns the transport-neutral terminal-operation service, local control protocol, GUI discovery, and connection permissions used by external clients.

The service keeps each operation result as a concrete Rust struct or state-specific enum through permission checks, connection preparation, terminal operations, and response assembly. Serialization to dynamic JSON occurs only in the CLI and MCP adapter boundary; the local control protocol serializes the typed response envelope directly.

Configuration and port discovery, protocol connection and writes, GUI credential/log requests and workspace notifications, and logger access are narrow runtime I/O boundaries. Production adapters call the existing Tauri, protocol, configuration, workspace, credential, host-key, and logger APIs. Tests replace only those boundary effects, while permission evaluation, credential policy, host-key mode selection, connection finalization, workspace registration, and result construction follow the production service path.

- The normal ExaTerm GUI process remains the single owner of sessions, logs, credentials, and UI prompts.
- `exaterm-cli` exposes typed subcommands and JSON output for local automation.
- `exaterm-mcp` is a bundled stdio MCP proxy. It discovers or launches the GUI and forwards tool calls over the current-user local control plane.
- Windows retains the default named-pipe ACL, remote-client rejection, and client identification level. Both sides additionally verify the pipe peer process token has the current process user SID. The nonce correlates requests to a connection after OS-user authentication; it is not a user credential.
- External clients serialize GUI startup with a current-user launch lock and recheck the control plane after acquiring it. The Windows named-pipe listener retries transient instance-creation failures instead of permanently stopping the control plane.
- HTTP MCP has been removed and is not a compatibility target.

External control requires `external_control.enabled`. The CLI and MCP compatibility adapter additionally require their respective `cli_enabled` or `mcp_enabled` flags. Creating new connections also requires `connect_enabled`, and saved profiles must individually allow external-control access. Direct SSH/Telnet targets additionally require `direct_connect_enabled`; a saved SSH profile used as a direct connection's jump host must also allow external control.

The local control protocol is version 6. It carries typed session focus, disconnect, and log status, pause, resume, start, and stop operations. CLI start requests may include an absolute destination with overwrite or append mode, while the MCP start schema remains session-ID-only. The local control plane rejects invalid protocol versions and requests without the negotiated nonce. Handshake frames are limited to 4 KiB and other JSON-line frames to 16 MiB, excluding the newline. These limits include serialized JSON escaping and envelopes; the existing 20,000-character input/output maximum fits. Oversized requests and responses fail instead of being truncated, so previously unbounded profile/session listings must fit the new frame limit. At most eight connections may be establishing; handshake exchange and the first request frame share a two-second server deadline. Client connection and handshake phases are bounded, and discovery probes share the discovery deadline. Established operation execution, response waits, later frames, and GUI credential waits do not inherit that deadline.

MCP stdout is reserved for JSON-RPC; diagnostics belong on stderr or in privacy-safe logs.

CLI and MCP session focus requests select the existing terminal tab in its current owner window and await a request-scoped GUI acknowledgement after React commits the selection. The native window is then shown, restored, and focused while workspace placement is locked. A tab ownership change can trigger one retry within the five-second acknowledgement deadline. Pending requests are removed on completion or cancellation, and acknowledgements are checked against the caller window and expected tab. Open dialogs retain input focus while the terminal tab is selected behind them. Native focus-call success does not override operating-system foreground restrictions.

See [ADR 0001](decisions/0001-local-external-control-and-mcp-stdio.md) for the durable transport and ownership decision.

## Data and Storage

Windows user data is stored under the ExaTerm application-data directory:

- `%AppData%/ExaTerm/config.json`: user settings.
- `%AppData%/ExaTerm/connection_profiles.json`: saved SSH/Telnet profiles, stored separately from user settings.
- `%AppData%/ExaTerm/connection_history.json`: recent successful GUI SSH and Telnet settings without passwords or passphrases.
- `%AppData%/ExaTerm/logs/`: optional plaintext terminal logs.
- `%AppData%/ExaTerm/logs/index.json`: log-session index.
- `%AppData%/ExaTerm/known_hosts`: SSH trust entries.
- Operating-system credential store: cloud AI API keys.
- Rust SSH state: opt-in password-authentication cache shared by all GUI windows and GUI/CLI/MCP connections, scoped to host, port, username, and verified host key. It is never persisted. Only accepted password authentication can populate it; keyboard-interactive and key passphrases are excluded. Clear advances a generation to reject writes from older attempts, while per-key revisions prevent stale failures or successes from replacing newer entries. Cancelled attempts cannot populate it. SSH settings can clear the cache without affecting sessions.

Configuration reads combine user settings and saved profiles into the existing `AppConfig` payload used by the GUI, CLI, and MCP. A separate profile file takes priority over legacy embedded profiles, including when its list is empty. GUI configuration loads and saves migrate legacy profiles by saving the separate file before removing the embedded field; internal read-only configuration access does not write files. Normal settings saves preserve the profile file, and normal profile saves preserve the settings file. Writes use a temporary file in the destination directory followed by replacement. Profile read errors propagate without falling back to embedded profiles. Exit ExaTerm before externally replacing either file; filesystem watching and merging distributed definitions are not supported.

Do not move cloud API keys into `config.json`, `connection_profiles.json`, logs, terminal buffers, or external-control responses.

## Documentation and Agent Workflows

- `docs/` contains human-facing user and contributor documentation.
- This file records current architecture, not an implementation plan or task checklist.
- `CSS_ARCHITECTURE.md` records styling ownership and the contracts for the staged CSS migration.
- Durable decisions that benefit from rationale belong in `docs/development/decisions/`.
- Repository-local agent procedures belong in `.agents/skills/`.
- Always-on constraints and routing belong in `AGENTS.md`.

Use `.agents/skills/exaterm-validate-change/SKILL.md` to select validation commands. Use `.agents/skills/exaterm-ui-change/SKILL.md` for React, CSS, layout, or other visual changes. Use `.agents/skills/exaterm-release-prep/SKILL.md` for release preparation.
