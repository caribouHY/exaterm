use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex as StdMutex};
use std::time::Duration;

use russh::keys::PublicKey;
use uuid::Uuid;

use super::auth::{
    build_auth_request, is_supported_private_key_header, normalize_auth_path,
    private_key_format_hint, SUPPORTED_PRIVATE_KEY_LABELS,
};
use super::client_config::{algorithm_catalog, build_client_config, validate_algorithm_config};
use super::diagnostics::{ssh_diagnostic_event_name, ssh_progress_event_name};
use super::host_key::{HostKeyHandling, HostKeyVerifier};
use super::io::{
    process_ssh_output, record_ssh_read_drop, run_ssh_channel_operation_with_timeout,
    run_ssh_operation_with_timeout, ssh_read_overflow_event_name, start_ssh_cleanup,
    SshReadDropNotice, SshReadDropState, SshReadRequest, SshReadStreamKind, SshSessionEntry,
    SSH_CONNECT_TIMEOUT_ERROR, SSH_READ_DROP_NOTICE_INTERVAL_CHUNKS, SSH_WRITE_ERROR,
    SSH_WRITE_TIMEOUT_ERROR,
};
use super::private_key_requires_passphrase;
use super::profiles::normalize_profile_auth_method;
use super::types::SshAuthRequest;
use crate::config::{SshAlgorithmSelection, SshConfig};
use crate::ssh_known_hosts::HostKeyCheckStatus;
use crate::terminal_control::{TerminalControlState, TerminalProtocol};

#[tokio::test]
async fn stdout_and_extended_data_share_fifo_decoding_and_snapshot_cursors() {
    let terminals = TerminalControlState::new();
    terminals
        .register_session("s1".into(), TerminalProtocol::Ssh, "test".into())
        .await;
    let (tx, rx) = tokio::sync::mpsc::channel(3);
    let encoded = "😀".as_bytes();
    for (stream_kind, data) in [
        (SshReadStreamKind::Data, encoded[..2].to_vec()),
        (SshReadStreamKind::ExtendedData, encoded[2..].to_vec()),
        (SshReadStreamKind::Data, b"tail".to_vec()),
    ] {
        tx.send(SshReadRequest { data, stream_kind }).await.unwrap();
    }
    let (stop, stop_requested) = tokio::sync::oneshot::channel();
    stop.send(()).unwrap();
    let mut events = Vec::new();
    process_ssh_output(&terminals, "s1", rx, stop_requested, |name, output| {
        events.push((name.to_string(), output));
    })
    .await;
    assert!(tx.is_closed());
    assert_eq!(events.len(), 3);
    assert_eq!(events[0].0, "ssh://data/s1");
    assert_eq!(events[0].1.output, "");
    assert_eq!(events[1].0, "ssh://error/s1");
    assert_eq!(events[1].1.output, "😀");
    assert_eq!((events[1].1.start_cursor, events[1].1.cursor), (0, 1));
    assert_eq!(events[2].0, "ssh://data/s1");
    assert_eq!((events[2].1.start_cursor, events[2].1.cursor), (1, 5));
    let snapshot = terminals.read_output("s1", 100).await.unwrap();
    assert_eq!(snapshot.output, "😀tail");
    assert_eq!(snapshot.cursor, events[2].1.cursor);
}

#[tokio::test]
async fn an_explicit_disconnect_waits_for_peer_cleanup_without_taking_ownership() {
    let sessions = Arc::new(tokio::sync::Mutex::new(std::collections::HashMap::from([
        ("s1".into(), SshSessionEntry::Active(())),
    ])));
    let (finished, finish_cleanup) = tokio::sync::oneshot::channel();
    let peer = start_ssh_cleanup(&sessions, "s1", |()| async move {
        finish_cleanup.await.unwrap();
    })
    .await
    .unwrap();
    drop(peer);

    let mut explicit = start_ssh_cleanup(&sessions, "s1", |()| async {
        panic!("an already finalizing session must keep its cleanup owner");
    })
    .await
    .unwrap();
    assert!(!*explicit.borrow());
    finished.send(()).unwrap();
    explicit.wait_for(|completed| *completed).await.unwrap();
    assert!(sessions.lock().await.is_empty());
}

fn preferred_names<T: AsRef<str>>(items: &[T]) -> Vec<&str> {
    items.iter().map(|item| item.as_ref()).collect()
}

fn temp_known_hosts_path() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("exaterm-ssh-verifier-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir.join("known_hosts")
}

fn read_test_key(base64: &str) -> PublicKey {
    russh::keys::parse_public_key_base64(base64).unwrap()
}

fn write_temp_private_key(contents: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("exaterm-ssh-key-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("id_ed25519");
    fs::write(&path, contents).unwrap();
    path
}

#[test]
fn diagnostic_event_name_scopes_to_request_id() {
    assert_eq!(
        ssh_diagnostic_event_name("request-1"),
        "ssh://connect-diagnostic/request-1"
    );
}

#[test]
fn progress_event_name_scopes_to_request_id() {
    assert_eq!(
        ssh_progress_event_name("request-1"),
        "ssh://connect-progress/request-1"
    );
}

#[test]
fn gui_saved_profile_and_direct_control_use_distinct_host_key_handling() {
    assert_ne!(HostKeyHandling::Prompt, HostKeyHandling::RequireTrusted);
    assert_ne!(HostKeyHandling::PromptUnknown, HostKeyHandling::Prompt);
    assert_ne!(
        HostKeyHandling::PromptUnknown,
        HostKeyHandling::RequireTrusted
    );
}

#[test]
fn read_overflow_event_name_scopes_to_session_id() {
    assert_eq!(
        ssh_read_overflow_event_name("session-1"),
        "ssh://read-overflow/session-1"
    );
}

#[test]
fn read_drop_state_reports_first_drop_only_until_interval() {
    let state = Arc::new(StdMutex::new(SshReadDropState::default()));

    assert_eq!(
        record_ssh_read_drop(&state, 32),
        Some(SshReadDropNotice {
            dropped_chunks: 1,
            dropped_bytes: 32,
        })
    );
    assert_eq!(record_ssh_read_drop(&state, 64), None);

    let state = state.lock().unwrap();
    assert_eq!(state.dropped_chunks, 2);
    assert_eq!(state.dropped_bytes, 96);
}

#[test]
fn read_drop_state_reports_every_notice_interval() {
    let state = Arc::new(StdMutex::new(SshReadDropState::default()));
    let mut last_notice = None;

    for _ in 0..SSH_READ_DROP_NOTICE_INTERVAL_CHUNKS {
        last_notice = record_ssh_read_drop(&state, 1);
    }

    assert_eq!(
        last_notice,
        Some(SshReadDropNotice {
            dropped_chunks: SSH_READ_DROP_NOTICE_INTERVAL_CHUNKS,
            dropped_bytes: SSH_READ_DROP_NOTICE_INTERVAL_CHUNKS,
        })
    );
}

#[tokio::test]
async fn channel_operation_timeout_returns_fixed_error() {
    let error = run_ssh_channel_operation_with_timeout(
        Duration::from_millis(1),
        SSH_WRITE_TIMEOUT_ERROR,
        std::future::pending::<Result<(), String>>(),
    )
    .await
    .unwrap_err();

    assert_eq!(error, SSH_WRITE_TIMEOUT_ERROR);
    assert!(!error.contains("secret"));
    assert!(!error.contains("payload"));
}

#[tokio::test]
async fn channel_operation_timeout_preserves_operation_result() {
    let success = run_ssh_channel_operation_with_timeout(
        Duration::from_secs(1),
        SSH_WRITE_TIMEOUT_ERROR,
        async { Ok(()) },
    )
    .await;
    assert_eq!(success, Ok(()));

    let error = run_ssh_channel_operation_with_timeout(
        Duration::from_secs(1),
        SSH_WRITE_TIMEOUT_ERROR,
        async { Err(SSH_WRITE_ERROR.to_string()) },
    )
    .await
    .unwrap_err();
    assert_eq!(error, SSH_WRITE_ERROR);
}

#[tokio::test]
async fn ssh_operation_timeout_returns_fixed_error_without_sensitive_context() {
    let error = run_ssh_operation_with_timeout(
        Duration::from_millis(1),
        SSH_CONNECT_TIMEOUT_ERROR,
        std::future::pending::<Result<&'static str, String>>(),
    )
    .await
    .unwrap_err();

    assert_eq!(error, SSH_CONNECT_TIMEOUT_ERROR);
    assert!(!error.contains("secret"));
    assert!(!error.contains("payload"));
    assert!(!error.contains("host.example.com"));
    assert!(!error.contains("admin"));
}

#[tokio::test]
async fn ssh_operation_timeout_preserves_success_value() {
    let value =
        run_ssh_operation_with_timeout(Duration::from_secs(1), SSH_CONNECT_TIMEOUT_ERROR, async {
            Ok("connected")
        })
        .await
        .unwrap();

    assert_eq!(value, "connected");
}

fn generate_temp_private_key(passphrase: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("exaterm-ssh-keygen-{}", Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("id_ed25519");
    let status = Command::new("ssh-keygen")
        .args(["-t", "ed25519", "-N", passphrase, "-f"])
        .arg(&path)
        .arg("-q")
        .status()
        .unwrap_or_else(|error| panic!("ssh-keygen is required for this test: {error}"));
    assert!(status.success(), "ssh-keygen failed with status {status}");
    path
}

#[test]
fn verifier_rejects_unknown_keys() {
    let verifier =
        HostKeyVerifier::with_path("example.com".to_string(), 22, temp_known_hosts_path());
    let key = read_test_key("AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ");

    let allowed = verifier.check_key(&key).unwrap();
    assert!(!allowed);
    assert_eq!(
        verifier.last_result().unwrap().status,
        HostKeyCheckStatus::Unknown
    );
}

#[test]
fn verifier_rejects_mismatched_keys() {
    let known_hosts_path = temp_known_hosts_path();
    let stored_key =
        read_test_key("AAAAC3NzaC1lZDI1NTE5AAAAILIG2T/B0l0gaqj3puu510tu9N1OkQ4znY3LYuEm5zCF");
    crate::ssh_known_hosts::write_trusted_host_with_path(
        "example.com",
        22,
        &stored_key,
        false,
        &known_hosts_path,
    )
    .unwrap();

    let verifier =
        HostKeyVerifier::with_path("example.com".to_string(), 22, known_hosts_path.clone());
    let new_key =
        read_test_key("AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ");

    let allowed = verifier.check_key(&new_key).unwrap();
    assert!(!allowed);
    assert_eq!(
        verifier.last_result().unwrap().status,
        HostKeyCheckStatus::Mismatch
    );

    let _ = fs::remove_file(known_hosts_path);
}

#[test]
fn verifier_accepts_trusted_key_without_prompt() {
    let known_hosts_path = temp_known_hosts_path();
    let key = read_test_key("AAAAC3NzaC1lZDI1NTE5AAAAIJdD7y3aLq454yWBdwLWbieU1ebz9/cu7/QEXn9OIeZJ");
    crate::ssh_known_hosts::write_trusted_host_with_path(
        "example.com",
        22,
        &key,
        false,
        &known_hosts_path,
    )
    .unwrap();
    let verifier =
        HostKeyVerifier::with_path("example.com".to_string(), 22, known_hosts_path.clone());

    assert!(verifier.check_key(&key).unwrap());
    assert_eq!(
        verifier.last_result().unwrap().status,
        HostKeyCheckStatus::Trusted
    );
    let _ = fs::remove_file(known_hosts_path);
}

#[test]
fn default_client_config_keeps_russh_defaults() {
    let config = build_client_config(&SshConfig::default()).unwrap();
    let default = russh::client::Config::default();
    assert_eq!(config.keepalive_interval, None);
    assert_eq!(config.keepalive_max, default.keepalive_max);

    assert_eq!(
        preferred_names(config.preferred.kex.as_ref()),
        preferred_names(default.preferred.kex.as_ref())
    );
    assert_eq!(
        preferred_names(config.preferred.cipher.as_ref()),
        preferred_names(default.preferred.cipher.as_ref())
    );
    assert_eq!(
        preferred_names(config.preferred.mac.as_ref()),
        preferred_names(default.preferred.mac.as_ref())
    );
    assert_eq!(
        preferred_names(config.preferred.key.as_ref()),
        preferred_names(default.preferred.key.as_ref())
    );
}

#[test]
fn keepalive_is_applied_before_algorithm_selection_and_only_to_new_configs() {
    for mut ssh in [SshConfig::default(), minimal_custom_config()] {
        let existing = build_client_config(&ssh).unwrap();
        ssh.keepalive_enabled = true;
        ssh.keepalive_interval_secs = 12;
        ssh.keepalive_max = 7;
        let new = build_client_config(&ssh).unwrap();
        assert!(new.preferred.host_key_certificates.is_empty());
        assert_eq!(existing.keepalive_interval, None);
        assert_eq!(new.keepalive_interval, Some(Duration::from_secs(12)));
        assert_eq!(new.keepalive_max, 7);
        assert_eq!(new.inactivity_timeout, existing.inactivity_timeout);
        ssh.keepalive_interval_secs = 0;
        assert!(build_client_config(&ssh).is_err());
        ssh.keepalive_interval_secs = 12;
        ssh.keepalive_max = 0;
        assert!(build_client_config(&ssh).is_err());
    }
}

#[test]
fn host_key_identity_preserves_raw_key_trust_and_rejects_certificates() {
    use russh::keys::{PublicKeyBase64, PublicKeyOrCertificate};

    let key_path = generate_temp_private_key("");
    let key = russh::keys::load_secret_key(&key_path, None).unwrap();
    let public_key =
        russh::keys::parse_public_key_base64(&key.public_key().public_key_base64()).unwrap();
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("target/test-known-hosts")
        .join(Uuid::new_v4().to_string());
    crate::ssh_known_hosts::write_trusted_host_with_path("fixture", 22, &public_key, false, &path)
        .unwrap();
    let verifier = HostKeyVerifier::with_path("fixture".into(), 22, path.clone());
    let raw = PublicKeyOrCertificate::from(public_key);
    assert!(verifier
        .check_key(&super::host_key::raw_host_key(&raw).unwrap())
        .unwrap());
    let status = Command::new("ssh-keygen")
        .arg("-s")
        .arg(&key_path)
        .args(["-h", "-I", "fixture", "-n", "fixture", "-q"])
        .arg(key_path.with_extension("pub"))
        .status()
        .unwrap();
    assert!(status.success());
    let encoded = fs::read_to_string(key_path.with_file_name("id_ed25519-cert.pub")).unwrap();
    let certificate = PublicKeyOrCertificate::Certificate(
        russh::keys::Certificate::from_openssh(&encoded).unwrap(),
    );
    assert!(super::host_key::raw_host_key(&certificate).is_none());
    fs::remove_file(path).unwrap();
    fs::remove_dir_all(key_path.parent().unwrap()).unwrap();
}

#[test]
fn legacy_client_config_appends_legacy_algorithms() {
    let config = build_client_config(&SshConfig {
        algorithm_mode: "custom".into(),
        algorithms: crate::ssh::legacy_algorithm_selection(),
        default_private_key_path: String::new(),
        ..SshConfig::default()
    })
    .unwrap();

    let kex = preferred_names(config.preferred.kex.as_ref());
    let cipher = preferred_names(config.preferred.cipher.as_ref());
    let mac = preferred_names(config.preferred.mac.as_ref());
    let key = preferred_names(config.preferred.key.as_ref());

    assert!(kex.contains(&"diffie-hellman-group1-sha1"));
    assert!(kex.contains(&"diffie-hellman-group14-sha1"));
    assert!(cipher.contains(&"aes128-cbc"));
    assert!(cipher.contains(&"aes192-cbc"));
    assert!(cipher.contains(&"aes256-cbc"));
    assert!(cipher.contains(&"3des-cbc"));
    assert!(mac.contains(&"hmac-sha1"));
    assert!(mac.contains(&"hmac-sha1-etm@openssh.com"));
    assert!(key.contains(&"ssh-rsa"));
}

#[test]
fn algorithm_catalog_excludes_internal_algorithms_and_marks_defaults() {
    let catalog = algorithm_catalog();

    assert!(!catalog.kex.iter().any(|item| item.name == "none"));
    assert!(!catalog.cipher.iter().any(|item| item.name == "none"));
    assert!(!catalog.cipher.iter().any(|item| item.name == "clear"));
    assert!(!catalog
        .kex
        .iter()
        .any(|item| item.name.starts_with("ext-info-") || item.name.starts_with("kex-strict-")));
    assert!(catalog.kex.iter().any(|item| item.recommended));
    assert!(catalog.host_key.iter().any(|item| item.recommended));
    assert!(catalog.cipher.iter().any(|item| item.recommended));
    assert!(catalog.mac.iter().any(|item| item.recommended));
    assert!(catalog.compression.iter().any(|item| item.recommended));
}

fn minimal_custom_config() -> SshConfig {
    SshConfig {
        algorithm_mode: "custom".into(),
        algorithms: SshAlgorithmSelection {
            kex: vec!["curve25519-sha256".into()],
            host_key: vec!["ssh-ed25519".into()],
            cipher: vec!["aes128-ctr".into()],
            mac: vec!["hmac-sha2-256".into()],
            compression: vec!["none".into()],
        },
        default_private_key_path: String::new(),
        ..SshConfig::default()
    }
}

#[test]
fn custom_client_config_uses_catalog_order_and_keeps_kex_extensions() {
    let mut ssh_config = minimal_custom_config();
    ssh_config.algorithms.cipher = vec!["aes128-ctr".into(), "aes256-ctr".into()];

    let config = build_client_config(&ssh_config).unwrap();
    let ciphers = preferred_names(config.preferred.cipher.as_ref());
    let kex = preferred_names(config.preferred.kex.as_ref());

    assert_eq!(ciphers, vec!["aes256-ctr", "aes128-ctr"]);
    assert!(kex.contains(&"ext-info-c"));
    assert!(kex.contains(&"kex-strict-c-v00@openssh.com"));
}

#[test]
fn custom_client_config_prefers_group14_sha1_over_group_exchange_sha1() {
    let mut ssh_config = minimal_custom_config();
    ssh_config.algorithms.kex = vec![
        "diffie-hellman-group-exchange-sha1".into(),
        "diffie-hellman-group14-sha1".into(),
    ];

    let config = build_client_config(&ssh_config).unwrap();
    let kex = preferred_names(config.preferred.kex.as_ref());
    let group14_position = kex
        .iter()
        .position(|name| *name == "diffie-hellman-group14-sha1")
        .unwrap();
    let group_exchange_position = kex
        .iter()
        .position(|name| *name == "diffie-hellman-group-exchange-sha1")
        .unwrap();

    assert!(group14_position < group_exchange_position);
}

#[test]
fn custom_algorithm_validation_rejects_empty_unknown_and_duplicate_values() {
    let mut ssh_config = minimal_custom_config();
    ssh_config.algorithms.mac.clear();
    assert!(validate_algorithm_config(&ssh_config)
        .unwrap_err()
        .contains("MAC must not be empty"));

    ssh_config = minimal_custom_config();
    ssh_config.algorithms.cipher = vec!["unknown-cipher".into()];
    assert!(validate_algorithm_config(&ssh_config)
        .unwrap_err()
        .contains("Unsupported SSH cipher algorithm"));

    ssh_config = minimal_custom_config();
    ssh_config.algorithms.kex.push("curve25519-sha256".into());
    assert!(validate_algorithm_config(&ssh_config)
        .unwrap_err()
        .contains("Duplicate SSH key exchange algorithm"));
}

#[test]
fn auth_request_defaults_to_automatic() {
    let request = build_auth_request(None, "secret".to_string(), None, None, None).unwrap();

    assert_eq!(
        request,
        SshAuthRequest::Auto {
            private_key_path: None,
            key_passphrase: None,
        }
    );
}

#[test]
fn keyboard_interactive_auth_builds_explicit_request() {
    let request = build_auth_request(
        Some("keyboard_interactive".to_string()),
        String::new(),
        None,
        None,
        None,
    )
    .unwrap();

    assert_eq!(request, SshAuthRequest::KeyboardInteractive);
}

#[test]
fn profile_auth_method_accepts_keyboard_interactive() {
    assert_eq!(normalize_profile_auth_method(None).unwrap(), "auto");
    assert_eq!(normalize_profile_auth_method(Some("auto")).unwrap(), "auto");
    assert_eq!(
        normalize_profile_auth_method(Some("keyboard_interactive")).unwrap(),
        "keyboard_interactive"
    );
}

#[test]
fn public_key_auth_requires_private_key_path() {
    let error = build_auth_request(
        Some("public_key".to_string()),
        String::new(),
        Some("  ".to_string()),
        None,
        None,
    )
    .unwrap_err();

    assert!(error.contains("private key file"));
}

#[test]
fn public_key_auth_trims_path_and_preserves_whitespace_passphrase() {
    let request = build_auth_request(
        Some("public_key".to_string()),
        String::new(),
        Some(" C:\\Users\\me\\.ssh\\id_ed25519 ".to_string()),
        Some("  ".to_string()),
        None,
    )
    .unwrap();

    assert_eq!(
        request,
        SshAuthRequest::PublicKey {
            private_key_path: "C:\\Users\\me\\.ssh\\id_ed25519".to_string(),
            key_passphrase: Some("  ".to_string()),
        }
    );
}

#[test]
fn automatic_auth_prefers_connection_key_then_default_key() {
    let request = build_auth_request(
        Some("auto".to_string()),
        String::new(),
        Some(" connection-key ".to_string()),
        Some(" passphrase ".to_string()),
        Some(" default-key ".to_string()),
    )
    .unwrap();

    assert_eq!(
        request,
        SshAuthRequest::Auto {
            private_key_path: Some("connection-key".to_string()),
            key_passphrase: Some(" passphrase ".to_string()),
        }
    );

    let request = build_auth_request(
        Some("auto".to_string()),
        String::new(),
        None,
        None,
        Some(" default-key ".to_string()),
    )
    .unwrap();
    assert_eq!(
        request,
        SshAuthRequest::Auto {
            private_key_path: Some("default-key".to_string()),
            key_passphrase: None,
        }
    );
}

#[test]
fn automatic_auth_skips_public_key_when_no_key_is_configured() {
    let request = build_auth_request(
        Some("auto".to_string()),
        String::new(),
        Some("  ".to_string()),
        None,
        Some("  ".to_string()),
    )
    .unwrap();

    assert_eq!(
        request,
        SshAuthRequest::Auto {
            private_key_path: None,
            key_passphrase: None,
        }
    );
}

#[test]
fn auth_path_strips_quotes() {
    assert_eq!(
        normalize_auth_path("\"C:\\Users\\me\\.ssh\\id_ed25519\""),
        PathBuf::from("C:\\Users\\me\\.ssh\\id_ed25519")
    );
}

#[test]
fn private_key_hint_rejects_public_key_files() {
    let error =
        private_key_format_hint("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEexample user@example\n")
            .unwrap_err();

    assert!(error.contains("public key file"));
}

#[test]
fn private_key_hint_rejects_putty_keys() {
    let error = private_key_format_hint("PuTTY-User-Key-File-3: ssh-ed25519\n").unwrap_err();

    assert!(error.contains("PuTTY-format"));
}

#[test]
fn private_key_hint_accepts_supported_pem_headers() {
    for label in SUPPORTED_PRIVATE_KEY_LABELS {
        let secret = format!(
            "-----BEGIN {}-----\nexample\n-----END {}-----\n",
            label, label
        );

        assert!(
            private_key_format_hint(&secret).is_ok(),
            "expected supported key header for {label}"
        );
    }
}

#[test]
fn private_key_header_requires_exact_pem_boundaries() {
    assert!(!is_supported_private_key_header(
        "----BEGIN OPENSSH PRIVATE KEY-----"
    ));
    assert!(!is_supported_private_key_header(
        "-----BEGIN OPENSSH PRIVATE KEY----"
    ));
    assert!(!is_supported_private_key_header(
        "-----BEGIN OPENSSH PRIVATE KEY----- extra"
    ));
    assert!(!is_supported_private_key_header(
        "-----BEGIN CERTIFICATE-----"
    ));
}

#[test]
fn private_key_requires_passphrase_detects_unencrypted_keys() {
    let path = generate_temp_private_key("");

    let requires_passphrase = private_key_requires_passphrase(path.to_str().unwrap()).unwrap();

    assert!(!requires_passphrase);
}

#[test]
fn private_key_requires_passphrase_detects_encrypted_keys() {
    let path = generate_temp_private_key("secret");

    let requires_passphrase = private_key_requires_passphrase(path.to_str().unwrap()).unwrap();

    assert!(requires_passphrase);
}

#[test]
fn private_key_requires_passphrase_rejects_public_key_files() {
    let path =
        write_temp_private_key("ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIEexample user@example\n");

    let error = private_key_requires_passphrase(path.to_str().unwrap()).unwrap_err();

    assert!(error.contains("public key file"));
}

#[test]
fn private_key_requires_passphrase_rejects_empty_path() {
    let error = private_key_requires_passphrase("  ").unwrap_err();

    assert!(error.contains("private key file"));
}
