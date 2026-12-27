# Changelog

## Unreleased

### Added

- Open the default log folder from the Session Logs view.
- Copy a log file's full path from its context menu in the Session Logs view.

### Changed

- Show a notification for log path copying only when it fails.
- SSH no longer offers Diffie-Hellman groups 15–18 by default. These groups remain available in custom SSH algorithm settings.

### Fixed

- Prevent bursts of SSH output from dropping data from the terminal and active logs. SSH setup now fails explicitly if output before shell confirmation exceeds 1 MiB.
- Ask for confirmation before closing the Settings tab with unsaved changes.
- Prevent resetting an individual shortcut to its default when another action already uses that key combination.
- Hide the connection status indicator when no terminal tab is active.
- Show a status bar message when pausing or resuming manual logging fails.
- Updated SSH and JSON dependencies with security fixes, including rejecting SSH host key changes during rekeying.
- Allow ending a connection after tab registration fails and return to the previous view after the session and its log are closed.
- Keep the current SSH or Telnet profile selected when another profile finishes saving.
- Improve the readability of connection status text, the Connect shortcut, and connection form guidance.
- Show connection field errors after editing or trying to connect, and announce the selected connection type to screen readers.
- Make example placeholders easier to distinguish from entered SSH and Telnet connection details.
- Improve text contrast for status bar search placeholders, settings section headings, and connection form errors.

## v0.10.3

### Added

- Added a terminal tab context-menu action to close all disconnected terminal tabs in the current window.
- Added a Detect again button for serial ports in the New Connection dialog.

### Changed

- Show SSH and Telnet connection fields first and group advanced settings and profile saving in separate collapsible sections.

### Fixed

- Expose the current tab and terminal connection state to screen readers, distinguish connection states by shape, and make tab close buttons and context menus keyboard-accessible.
- Start manual SSH and Telnet connections with empty destination fields and require the host and, for SSH, the username before connecting.
- Ask for confirmation with the saved profile name and protocol before deleting an SSH or Telnet profile from the New Connection dialog.
- Keep keyboard focus in the New Connection dialog and its prompts, and restore focus when the dialog is cancelled.
- Disable serial connection until a port from the latest detected list is selected, and distinguish detection failures from an empty list.

## v0.10.2

### Added

- Added a Help menu with documentation and application version information, and moved Check for Updates from File to Help.
- Added an optional terminal setting to automatically close SSH, Telnet, and Serial tabs on disconnection, including errors and CLI/MCP disconnects. Disabled by default; already-disconnected tabs remain open.

### Changed

- Removed the underline from open window menu bar items while preserving selection highlighting and keyboard focus indicators.
- Local control handshakes are limited to 4 KiB and request/response frames to 16 MiB, including JSON escaping.

### Fixed

- Keep the source SSH or Telnet profile selected when opening Connect to Same Destination from a terminal tab, while restoring the tab's connection settings, including unsaved changes made before connecting.
- Verify external-control peer OS users on both sides, bound connection setup and discovery probes, and release stalled setup slots without shortening GUI credential or operation waits.
- Reject stale-window tab removal before stopping sessions or logs, keep close ownership until teardown completes, and make detach creation and transfer atomic with workspace ownership. Clear stale drag state on tab movement, removal, and window rehoming.

## v0.10.1

### Added

- Added optional SSH keepalive settings for new direct and jump-host connections, with configurable intervals and unanswered-probe limits.

### Changed

- Windows serial sessions use overlapped reads and writes to avoid input delays caused by synchronous receive polling, and skip redundant timeout updates.

- Updated Vite to 8 and its React plugin to 6, migrating terminal chunk splitting to Rolldown while preserving the existing browser targets.
- Updated React, translation, and icon libraries, and migrated frontend type checking to TypeScript 7.
- Updated Tauri to 2.12.5 and its plugins, JavaScript API, and CLI, including IPC, updater signature-verification, and Windows installer fixes. Cargo binary targets are built and bundled directly, removing the separate sidecar preparation script and avoiding duplicate MCP executables in Windows installers. Builds now require Rust 1.90 or newer, and upstream Windows 7 support has ended.
- Updated rustls to 0.23.46, rustls-webpki to 0.103.16, webpki-root-certs to 1.0.11, and h2 to 0.4.20 to include TLS, certificate-verification, and HTTP/2 security fixes.

- Updated russh to 0.65.0, including the pre-authentication keepalive timer fix and upstream SSH security fixes, while retaining raw host-key verification.

### Fixed

- Separated SSH keepalive settings from the remembered-password clearing action to make their purposes clear.

- Finalized SSH session state and logs when a failed jump transport prevents the target disconnect callback from running, preserving terminal tabs and retained output.

- Prevented SSH authentication and host-key dialogs from appearing in multiple windows and remaining open after a response, and allowed stale dialogs to close on cancellation.

## v0.10.0

### Added

- Separated saved SSH/Telnet profiles into `connection_profiles.json` for independent backup and distribution, automatically migrating legacy profiles from `config.json` while preserving GUI, CLI, and MCP behavior.

- Added session ID copying from terminal tab context menus for use with CLI commands and agent instructions.

- Added `profile_id` to CLI/MCP session lists for saved SSH/Telnet connections opened through the GUI, CLI, or MCP, preserving the selected profile at connection start.

- Added saved SSH/Telnet profile duplication into an editable new-profile draft, retaining groups and connection settings without modifying the original profile.

- Added searchable SSH/Telnet connection and SSH jump-profile selectors, with profile name, host, group, and memo matching while preserving recent connections and manual entry.

- Added optional groups for saved SSH/Telnet profiles, with theme-matched group suggestions and grouped connection selection.

- Added opt-in SSH password reuse until ExaTerm exits across GUI, CLI, MCP, and jump-host connections, with a clear action in SSH settings and no persistent password storage.

### Fixed

- Unified keyboard focus outlines across buttons, tabs, toggles, and navigation. Shortcut recording uses a gray background distinct from the focus outline.
- Unified focus indicators for connection, settings, and AI chat form fields with a light gray outline while keeping invalid connection fields visibly marked.
- Improved menu and connection-candidate visibility with neutral gray highlights and current-selection checkmarks, using background highlights for keyboard navigation without outlines around menu items.
- Unified connection-dialog dropdowns for authentication, encoding, terminal mode, and Serial settings with the same compact checkmarked menus as connection candidates.

- Preserved edits made while settings or API keys are saving, tracked partial saves independently for safe retries, and refreshed AI availability after key-only saves and deletions.

- Kept Gemini API keys out of request URLs and prevented AI transport and response errors from exposing credentials in displayed errors or AI debug logs, and limited AI redirects to the same origin.

- Bounded incomplete Telnet subnegotiations and discarded oversized or malformed frames through their terminator, preventing unbounded memory growth.
- Registered Telnet sessions before starting I/O, preserving immediate banners and negotiation replies and consistently finalizing early EOF, I/O failures, and concurrent disconnects.
- Preserved disconnected status when terminal tabs are registered after an early connection close, and used current Telnet dimensions for subsequent NAWS negotiation.

- Displayed saved SSH/Telnet profile names in terminal tabs and SSH authentication prompts across GUI, startup arguments, CLI, and MCP connections while retaining actual connection targets.

- Scoped external log-control requests and acknowledgements to their intended window, preventing false "Session not found" errors after moving terminal tabs.
- Recorded session logs independently of terminal views, preventing replayed history and paused output from being logged again after tab moves while preserving output received during moves.
- Corrected display-log overwriting after carriage returns and cursor movement, and preserved insertion, deletion, and unfinished-line state across window transfers.
- Enabled Escape to cancel pending connection attempts while preserving connection form values and prioritizing foreground SSH prompts.
- Synchronized SSH PTY and Telnet NAWS dimensions after terminal font changes, including settings updates from another window and returning to a hidden tab.
- Escaped Telnet NAWS size bytes containing IAC so initial negotiation and resize notifications remain valid at dimensions such as 255 and 511.
- Preserved whitespace in private-key passphrases for SSH public-key and automatic authentication, including jump hosts.
- Distinguished log history and folder loading failures from empty history, added retry controls, and preserved previously loaded entries when refreshing fails.

## v0.9.3

### Added

- Added CLI and MCP session focus controls that select a terminal tab and bring its owning window to the foreground.
- Added CLI and MCP log status, pause, and resume controls, plus CLI-only destination and overwrite/append options for starting session logs.
- Added CLI and MCP session disconnect controls that preserve terminal tabs and scrollback.

### Fixed

- Allowed pending Windows Serial writes to finish and retained recent successful writes' original transmission budgets before port release, avoiding first-reconnect failures during and immediately after healthy bulk transfers.
- Prevented Windows Serial bulk-write failures caused by the receive polling timeout by using baud-aware transmission deadlines and smaller blocks at low speeds.
- Stopped accepting Serial input at disconnect, discarded unsent queued output, and made concurrent or error-triggered disconnects wait for worker and port release.
- Confirmed SSH PTY and shell startup responses before registering connections, and released failed or cancelled attempts, including jump-host connections.
- Preserved terminal output arriving during the final restoration delta read, and prevented duplicate display of overlapping output events.
- Preserved retained terminal history when moving tabs between windows by separating the restoration character limit from the scrollback line setting.
- Selected server-supported RSA SHA-2 signatures for SSH public key authentication, including automatic authentication and jump hosts, while retaining legacy RSA/SHA-1 compatibility when SHA-2 support is unknown or unavailable.
- Protected actively recorded log files from bulk deletion through older automatic log history entries, including alternate Windows path spellings.
- Restored Rust 1.99 Clippy compatibility by updating async-trait.
- Preserved trailing terminal text when switching between Serial terminal and Settings tabs by skipping size adjustments while the terminal is hidden.
- Prevented duplicate ExaTerm GUI processes and forwarded command-line SSH and Telnet startup requests to the existing application window.
- Waited for Serial workers and the local port handle to close before reporting a completed disconnect.

## v0.9.2

### Added

- Added opt-in CLI and MCP connections to explicitly specified SSH and Telnet hosts without saving a profile.
- Added a configurable terminal shortcut for opening the terminal mode command palette.
- Added the Juniper Junos terminal highlighting mode with configuration-context display.

### Fixed

- Improved terminal keyboard input compatibility.
- Preserved unsaved Settings edits while switching to another tab.
- Preserved changes saved from other windows when saving Settings or connection profiles.

## v0.9.1

### Changed

- Improved application startup performance.

### Fixed

- Fixed release builds crashing while starting SSH connections.

## v0.9.0

### Added

- Added automatic SSH authentication with an optional default private key and fallback through keyboard-interactive and password methods.
- Added a local history for successful manually configured SSH and Telnet connections, with reusable form values and Settings controls to disable or clear it.
- Added menu actions and configurable shortcuts to clear the local terminal display or scrollback without ending the session.
- Added a pinned Cisco IOS command context and built-in terminal highlighting modes for Arista EOS, VyOS, Fujitsu Si-R G, Allied Telesis AW+, and Furukawa FITELnet.

### Changed

- Replaced status-bar menus with searchable command palettes at the top of the terminal workspace.
- Reorganized the title bar into File and Edit menus for session logs, terminal selection, clipboard, and clearing actions.
- Added connection progress, cancellation, and error recovery for SSH, Telnet, and Serial connections; SSH credentials are cleared as soon as they are no longer needed.
- Prevented SSH, Telnet, and Serial connections from starting until required connection fields contain valid values.
- Unified connection-started and user-started session logs so automatic connection logging can be paused, resumed, or stopped consistently from the status bar, CLI, and MCP controls.

### Removed

- Removed release notes from the in-app update dialog.

### Fixed

- Improved SSH compatibility for keyboard-interactive authentication, jump hosts, and legacy key-exchange preferences.
- Kept the desktop app language and localized backend error messages synchronized across open windows while preserving stable English CLI, MCP, and external-control errors.

## v0.8.2

### Added

- Added an Exit menu action and configurable shortcut that close all ExaTerm windows, with confirmation when terminal sessions are still connected.

## v0.8.1

### Added

- Added signed in-app updates for published stable releases, with startup and manual checks, release notes, download progress, and confirmation before connected terminal sessions are closed.
- Added editable keyboard shortcuts for new connections, windows, and Settings, with immediate updates across open windows.
- Added configurable terminal shortcuts for selecting the full buffer, copying selected text, and pasting clipboard text without overriding common remote control keys by default.
- Added configurable terminal shortcuts for starting, appending, stopping, pausing, and resuming session logs.

### Fixed

- Fixed MCP tool discovery in strict clients by declaring the `read_terminal_output` input schema as an object.

## v0.8.0

### Changed

- Improved the desktop Settings experience with clearer categories, accessibility, save and revert feedback, and safer dependent-control behavior.
- Made AI provider setup and saved API-key management easier to understand and safer to use.
- Refined the dark desktop interface for more consistent visuals.

### Added

- Added global SSH algorithm selection for key exchange, host keys, ciphers, MACs, and compression.
- Added a terminal tab action for opening a prefilled new SSH or Telnet connection to the same destination without retaining credentials.
- Added a terminal tab context menu for closing tabs or moving terminal sessions to a new window.
- Added PowerShell-style right-click copy and paste, with confirmation before multi-line terminal pastes.

### Fixed

- Improved terminal-tab ordering, focus, and visibility when opening, closing, moving, and reordering tabs, including across Settings and Logs.
- Fixed terminal input encoding so the selected UTF-8, Shift_JIS, or EUC-JP setting is applied to outgoing SSH, Serial, Telnet, and external-control input.
- Improved SSH private-key validation, including DSA and EC PEM headers.
- Improved Settings reliability with an anchored save bar, clearer load and save errors, and validated terminal input ranges.
- Made SSH output loss during overload visible in the terminal.
- Fixed SSH sessions so remote disconnects are reflected more reliably in the UI.
- Improved SSH connections so stalled connection setup no longer leaves the connection dialog waiting indefinitely.
- Improved SSH sessions so stalled input sends and terminal resizes time out instead of waiting indefinitely.
- Made desktop error messages respect the selected app language.

## v0.7.1

### Fixed

- Fixed SSH sessions sometimes stopping terminal input and echo during repeated input.

## v0.7.0

### Changed

- Reorganized External Control settings around the Terminal CLI, with `exaterm-mcp` retained as a compatibility option for MCP clients.
- Renamed external-control configuration from `mcp` to `external_control`. Existing settings and per-profile access permissions are migrated automatically.
- Saved SSH and Telnet profile connections now identify both the profile ID and connection type, so profiles can safely share the same ID.
- Consolidated MCP terminal output reading into one `read_terminal_output` tool with `recent`, `delta`, and `wait` modes.

### Added

- Added the opt-in `exaterm-cli` command-line interface for trusted local programs and AI agents to control ExaTerm terminal sessions and receive JSON results.
- Added `exaterm-cli` to the Windows installer alongside `exaterm-mcp`.
- Added optional SSH or Telnet filtering when listing saved profiles from the Terminal CLI.
- Added an installable Agent Skill for using `exaterm-cli` with Codex, Claude Code, GitHub Copilot, and other compatible clients.
- Added English and Japanese guides for the Terminal CLI and its external-control settings.

### Removed

- Removed the MCP `read_terminal_output_delta` and `wait_terminal_output` tools. MCP client configurations and prompts must use `read_terminal_output` with `mode: "delta"` or `mode: "wait"` instead.

## v0.6.1

### Added

- Added drag-and-drop tab detaching so terminal tabs can be opened in separate ExaTerm windows.
- Added opt-in stdio MCP support for local MCP clients, including launching ExaTerm when needed.
- Added SSH connection diagnostics in the connection dialog to help identify where jump-host connections stall.
- Added per-profile MCP access controls for saved SSH and Telnet profiles.

### Changed

- Terminal tabs are now preserved and returned to another ExaTerm window when a secondary window is closed.
- Changed the default UI language setting to follow the system language, with English fallback when the OS language is unsupported.
- Changed the default session log settings so automatic logging stays off and new logs omit the ExaTerm header unless explicitly enabled.

### Removed

- Removed HTTP MCP support. Existing HTTP MCP users must enable stdio MCP and configure their MCP client to launch `exaterm-mcp`.

### Fixed

- Fixed intermittent MCP startup failures on Windows after ExaTerm did not shut down cleanly.
- Improved connection compatibility with SSH-1.99 servers.

## v0.6.0

Release error: v0.5.0 was mistakenly released as v0.6.0.

## v0.5.0

### Added

- Added memos for saved SSH and Telnet profiles, including MCP profile listing support for non-empty memos.
- Added one-hop SSH jump host support for saved SSH profiles, including UI profile selection, host-key checks, MCP profile connections, and config documentation.
- Added MCP tools to start and stop manual terminal session logs in ExaTerm's log directory while keeping log file contents private.

### Fixed

- Improved manual log history and cleanup so repeated manual logging and closed sessions keep accurate log state.
- Improved serial sessions so read and write errors reliably show the session as disconnected in the UI and MCP state.
- Fixed terminal output snapshots and MCP output reads for Shift-JIS and EUC-JP sessions.

## v0.4.0

### Added

- Added an opt-in local MCP server that lets external AI clients inspect terminal sessions, read output, send input, wait for output, and run commands with captured results.
- Added MCP tools for opening saved SSH/Telnet profiles and Serial consoles as visible ExaTerm tabs, with SSH credentials entered only in the ExaTerm UI.
- Added drag-and-drop reordering for terminal, settings, and log tabs during the current app session.

### Fixed

- Fixed Azure OpenAI chat requests so saved endpoint settings are reliably used when sending messages.
- Fixed AI chat history so UI-only provider error messages are not resent as conversation context.
- Improved application loading by lazy-loading optional panels.
- Skipped SSH key passphrase prompts for unencrypted private keys in both manual and MCP profile connections.
- Improved serial terminal input responsiveness in release builds.
- Fixed Cisco IOS mode command highlighting for long, delayed-echo, or resized input lines.

## v0.3.0

### Added

- Added SSH public key authentication, including private key path handling for saved SSH profiles.
- Added per-SSH-profile terminal display encoding defaults.
- Added Telnet connection profiles and command-line startup support for SSH and Telnet.
- Added terminal modes, including a Cisco IOS mode with decorated error messages.
- Added OpenRouter as an AI provider.
- Added pause and resume controls for active session logging.
- Added manual log append mode and a setting to include or omit session log headers.
- Added bulk deletion for session log history, with an option to remove auto log files.

### Changed

- Reworked the GUI layout around the title menu bar, terminal tabs, unified settings/log tabs, and compact status areas.
- Rendered AI assistant responses as Markdown and enabled selecting and copying text from AI chat messages.
- Relaxed the minimum window size so ExaTerm is easier to arrange in small tiled layouts.
- Cached cloud AI model lists to reduce repeated provider API requests.
- Split pull request CI checks and added Rust caching to reduce GitHub Actions wait time.
- Migrated frontend package management from npm to pnpm.

### Fixed

- Fixed manual screen-display logs so stopping the log saves the final unterminated line.
- Fixed the terminal scrollbar disappearing when the window height is reduced.

## v0.2.0

### Added

- Added Telnet connections with basic option negotiation, terminal resizing, and optional session logging.
- Added an opt-in setting to allow legacy SSH algorithms for older devices.
- Added SSH connection profiles in the new connection dialog.
- Added Escape key cancellation for the new connection dialog.
- Added Ctrl+Enter shortcuts for starting new connections.
- Added structured AI command suggestions with buttons to insert reviewed commands into the active terminal.
- Added config-only AI chat debug logs for troubleshooting provider requests and responses.
- Added selectable session log formatting, defaulting to screen-display logs that apply common line edits before saving.
- Added manual session logging with user-selected log files, including parallel saving while auto logging is enabled.

### Fixed

- Improved serial input responsiveness.
- Improved the AI assistant system prompt to prioritize terminal evidence and reduce unsupported assumptions.
- Fixed Azure OpenAI request endpoint handling.
- Fixed AI terminal context so it follows the active tab instead of mixing output from other tabs.
- Preserved AI assistant conversation history and model selection while the panel is closed during the current app session.
- Stopped fetching AI model lists before every chat request.

## v0.1.0

Initial release.
