import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import type {
  AppConfig,
  ConnectionHistoryEntry,
  ConnectionType,
  PortInfo,
  SavedConnection,
  SshAuthMethod,
} from "../../types";
import { DEFAULT_TERMINAL_MODE, normalizeTerminalMode } from "../../utils/terminalModes";
import { ConnectionDialogView } from "./ConnectionDialogView";
import { ConnectionProgressDialog } from "./ConnectionProgressDialog";
import { CredentialPromptModal } from "./CredentialPromptModal";
import { ProfileDeletionDialog } from "./ProfileDeletionDialog";
import type {
  ConnectionDialogProps,
  SshFormActions,
  SshFormState,
  TelnetFormActions,
  TelnetFormState,
} from "./connectionDialogTypes";
import {
  createSshProfile,
  createTelnetProfile,
  getConnectionErrorMessage,
  normalizeEncoding,
  normalizeSshAuthMethod,
} from "./connectionProfileUtils";
import { useConnectionActions } from "./useConnectionActions";
import { useConnectionDialogShortcuts } from "./useConnectionDialogShortcuts";
import { formatHistoryEntryLabel, parseConnectionSource } from "./connectionHistoryModel";
import { useConnectionHistory } from "./useConnectionHistory";
import { useConnectionProfileSelection } from "./useConnectionProfileSelection";
import { useSavedConnectionProfiles } from "./useSavedConnectionProfiles";
import { useSshDiagnostics } from "./useSshDiagnostics";
import { useStartupConnectionRequest } from "./useStartupConnectionRequest";
import { createSerialPortDetection } from "./serialPortDetection";
import type { AttemptStatus } from "./connectionAttemptState";

import {
  isActiveConnectionFormValid,
  validateSerialConnectionForm,
  validateSshConnectionForm,
  validateTelnetConnectionForm,
  type ConnectionFormValidationState,
} from "./connectionFormValidation";
import {
  editValidationField,
  emptyValidationFeedback,
  leaveValidationField,
  visibleValidationErrors,
  type ValidationFeedback,
} from "./connectionValidationFeedback";
import "./ConnectionDialog.css";

type ValidationField =
  | keyof ConnectionFormValidationState["ssh"]["errors"]
  | keyof ConnectionFormValidationState["telnet"]["errors"]
  | keyof ConnectionFormValidationState["serial"]["errors"];

type FormValidationFeedback = ValidationFeedback<ValidationField>;
const initialValidationFeedback = emptyValidationFeedback<ValidationField>();

const attemptStatusLabels: Partial<Record<AttemptStatus, string>> = {
  preparing: "connection.progress_preparing",
  cancelling: "connection.progress_cancelling",
  finalizing: "connection.progress_finalizing",
  finalization_failed: "connection.registration_failed",
  ending: "connection.progress_ending",
  end_failed: "connection.end_failed",
  complete: "connection.progress_finalizing",
};

export default function ConnectionDialog({
  shortcutsEnabled = true,
  initialValues,
  startupRequest,
  onStartupRequestHandled,
  onClose,
  onWorkspaceSnapshot,
  onConnect,
}: ConnectionDialogProps) {
  const { t, i18n } = useTranslation();
  const overlayMouseDownStartedRef = useRef(false);

  const startupRequestHandledRef = useRef(false);
  const [initialValuesApplied, setInitialValuesApplied] = useState(false);
  const [configLoadFailed, setConfigLoadFailed] = useState(false);
  const [tab, setTab] = useState<ConnectionType>("ssh");
  const [validationFeedback, setValidationFeedback] = useState<
    ReadonlyMap<ConnectionType, FormValidationFeedback>
  >(() => new Map());
  const [validationFocusRequest, setValidationFocusRequest] = useState(0);

  const updateValidationFeedback = useCallback(
    (
      type: ConnectionType,
      update: (feedback: FormValidationFeedback) => FormValidationFeedback
    ) => {
      setValidationFeedback((current) => {
        const previous = current.get(type) ?? initialValidationFeedback;
        const feedback = update(previous);
        return feedback === previous ? current : new Map(current).set(type, feedback);
      });
    },
    []
  );

  const editField = (type: ConnectionType, field: ValidationField) => {
    updateValidationFeedback(type, (feedback) => editValidationField(feedback, field));
  };

  const leaveField = (type: ConnectionType, field: ValidationField) => {
    updateValidationFeedback(type, (feedback) => leaveValidationField(feedback, field));
  };

  const getValidationFeedback = (type: ConnectionType) => {
    return validationFeedback.get(type) ?? initialValidationFeedback;
  };

  const [error, setError] = useState("");
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [selectedProfileIds, setSelectedProfileIds] = useState({ ssh: "", telnet: "" });
  const { saveProfile, markEditingTargetChanged } = useSavedConnectionProfiles({
    setConfig,
    setError,
    t,
  });
  const selectEditingProfile = useCallback(
    (connectionType: "ssh" | "telnet", id: string) => {
      markEditingTargetChanged(connectionType);
      updateValidationFeedback(connectionType, () => initialValidationFeedback);
      setSelectedProfileIds((current) =>
        connectionType === "ssh" ? { ...current, ssh: id } : { ...current, telnet: id }
      );
    },
    [markEditingTargetChanged, updateValidationFeedback]
  );
  const [profileToDelete, setProfileToDelete] = useState<{
    connectionType: "ssh" | "telnet";
    id: string;
  } | null>(null);
  const [deletingProfile, setDeletingProfile] = useState(false);
  const profileDeletionInFlight = useRef(false);
  const profileDeletionTrigger = useRef<HTMLElement | null>(null);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState({ ssh: "", telnet: "" });
  const [sshProfileName, setSshProfileName] = useState("");
  const [sshGroup, setSshGroup] = useState("");
  const [telnetProfileName, setTelnetProfileName] = useState("");
  const [telnetGroup, setTelnetGroup] = useState("");
  const [pendingStartupConnect, setPendingStartupConnect] = useState(false);

  const [host, setHost] = useState("");
  const [port, setPort] = useState("22");
  const [username, setUsername] = useState("");
  const [authMethod, setAuthMethod] = useState<SshAuthMethod>("auto");
  const [privateKeyPath, setPrivateKeyPath] = useState("");
  const [jumpProfileId, setJumpProfileId] = useState("");
  const [missingInitialJumpProfileId, setMissingInitialJumpProfileId] = useState("");
  const [encoding, setEncoding] = useState<"utf-8" | "shift-jis" | "euc-jp">("utf-8");
  const [sshTerminalMode, setSshTerminalMode] = useState(DEFAULT_TERMINAL_MODE);
  const [sshMemo, setSshMemo] = useState("");
  const [sshExternalControlEnabled, setSshExternalControlEnabled] = useState(true);

  const [telnetHost, setTelnetHost] = useState("");
  const [telnetPort, setTelnetPort] = useState("23");
  const [telnetEncoding, setTelnetEncoding] = useState<"utf-8" | "shift-jis" | "euc-jp">("utf-8");
  const [telnetTerminalMode, setTelnetTerminalMode] = useState(DEFAULT_TERMINAL_MODE);
  const [telnetMemo, setTelnetMemo] = useState("");
  const [telnetExternalControlEnabled, setTelnetExternalControlEnabled] = useState(true);

  const [serialPortDetection] = useState(() =>
    createSerialPortDetection(() => invoke<PortInfo[]>("serial_list_ports"))
  );
  const {
    ports,
    selectedPort,
    status: portDetectionStatus,
  } = useSyncExternalStore(
    serialPortDetection.subscribe,
    serialPortDetection.getSnapshot,
    serialPortDetection.getSnapshot
  );
  const [baudRate, setBaudRate] = useState("9600");
  const [dataBits, setDataBits] = useState("8");
  const [parity, setParity] = useState("none");
  const [stopBits, setStopBits] = useState("1");
  const [serialTerminalMode, setSerialTerminalMode] = useState(DEFAULT_TERMINAL_MODE);
  const diagnostics = useSshDiagnostics();
  const connectionHistory = useConnectionHistory();

  useEffect(() => {
    setSelectedHistoryIds((current) => {
      const ssh = connectionHistory.sshEntries.some((entry) => entry.id === current.ssh)
        ? current.ssh
        : "";
      const telnet = connectionHistory.telnetEntries.some((entry) => entry.id === current.telnet)
        ? current.telnet
        : "";
      return ssh === current.ssh && telnet === current.telnet ? current : { ssh, telnet };
    });
  }, [connectionHistory.sshEntries, connectionHistory.telnetEntries]);

  const loadConfig = useCallback(async () => {
    const loaded = await invoke<AppConfig>("config_load");
    setConfig(loaded);
    return loaded;
  }, []);

  useEffect(() => {
    loadConfig().catch(() => {
      setConfigLoadFailed(true);
    });
  }, [loadConfig]);

  useLayoutEffect(() => {
    if (tab !== "serial") return;
    // Invalidate the previous list before the reactivated Serial form can accept input.
    void serialPortDetection.refresh();
    return serialPortDetection.invalidatePendingRefresh;
  }, [serialPortDetection, tab]);

  const sshProfiles = (config?.saved_connections ?? []).filter(
    (connection) => connection.connection_type === "ssh"
  );
  const telnetProfiles = (config?.saved_connections ?? []).filter(
    (connection) => connection.connection_type === "telnet"
  );
  const jumpProfileOptions = sshProfiles.filter((profile) => profile.id !== selectedProfileIds.ssh);

  const handleJumpProfileChange = useCallback((value: string) => {
    setMissingInitialJumpProfileId("");
    setError("");
    setJumpProfileId(value);
  }, []);

  useEffect(() => {
    if (!jumpProfileId) return;
    if (jumpProfileId === selectedProfileIds.ssh) {
      setMissingInitialJumpProfileId("");
      setJumpProfileId("");
      return;
    }
    if (!sshProfiles.some((profile) => profile.id === jumpProfileId)) {
      if (jumpProfileId === missingInitialJumpProfileId) return;
      setJumpProfileId("");
    }
  }, [jumpProfileId, missingInitialJumpProfileId, selectedProfileIds.ssh, sshProfiles]);

  const getProfileDisplayName = (profile: SavedConnection) => {
    return profile.id || t("connection.unnamed_profile");
  };

  const getHistoryDisplayName = (entry: ConnectionHistoryEntry) =>
    formatHistoryEntryLabel(entry, i18n.resolvedLanguage ?? i18n.language);

  const profileSelection = useConnectionProfileSelection({
    sshProfiles,
    telnetProfiles,
    selectedProfileIds,
    selectEditingProfile,
    sshSetters: {
      setProfileName: setSshProfileName,
      setGroup: setSshGroup,
      setHost,
      setPort,
      setUsername,
      setAuthMethod,
      setPrivateKeyPath,
      setJumpProfileId: handleJumpProfileChange,
      setEncoding,
      setTerminalMode: setSshTerminalMode,
      setMemo: setSshMemo,
      setExternalControlEnabled: setSshExternalControlEnabled,
    },
    telnetSetters: {
      setProfileName: setTelnetProfileName,
      setGroup: setTelnetGroup,
      setHost: setTelnetHost,
      setPort: setTelnetPort,
      setEncoding: setTelnetEncoding,
      setTerminalMode: setTelnetTerminalMode,
      setMemo: setTelnetMemo,
      setExternalControlEnabled: setTelnetExternalControlEnabled,
    },
  });

  useEffect(() => {
    if (!initialValues || initialValuesApplied || startupRequest || !config) return;
    const { connectionInfo: info, profileId } = initialValues;
    const profile = config.saved_connections.find(
      (entry) => entry.connection_type === info.kind && entry.id === profileId
    );

    setInitialValuesApplied(true);
    setTab(info.kind);
    setError("");
    setSelectedHistoryIds((current) => ({ ...current, [info.kind]: "" }));

    if (info.kind === "ssh") {
      if (profile) {
        profileSelection.applySshProfile(profile);
      } else {
        selectEditingProfile("ssh", "");
        setSshProfileName("");
        setSshGroup("");
      }

      // Keep the source profile selected while restoring this session's unsaved overrides.
      setHost(info.host);
      setPort(String(info.port));
      setUsername(info.username);
      setAuthMethod(normalizeSshAuthMethod(info.auth_method));
      setPrivateKeyPath(info.private_key_path ?? "");
      setJumpProfileId(info.jump_profile_id ?? "");
      setEncoding(initialValues.encoding);
      setSshTerminalMode(initialValues.terminalMode);

      const initialJumpProfileId = info.jump_profile_id;
      const missingJumpProfileId =
        initialJumpProfileId && !sshProfiles.some((entry) => entry.id === initialJumpProfileId)
          ? initialJumpProfileId
          : "";
      setMissingInitialJumpProfileId(missingJumpProfileId);
      if (missingJumpProfileId) {
        setError(t("connection.jump_profile_not_found", { profile: missingJumpProfileId }));
      }
      return;
    }

    if (profile) {
      profileSelection.applyTelnetProfile(profile);
    } else {
      selectEditingProfile("telnet", "");
      setTelnetProfileName("");
      setTelnetGroup("");
    }

    setTelnetHost(info.host);
    setTelnetPort(String(info.port));
    setTelnetEncoding(initialValues.encoding);
    setTelnetTerminalMode(initialValues.terminalMode);
  }, [
    config,
    initialValues,
    initialValuesApplied,
    profileSelection,
    selectEditingProfile,
    sshProfiles,
    startupRequest,
    t,
  ]);

  const applySshHistory = (entry: ConnectionHistoryEntry) => {
    if (entry.connection_info.kind !== "ssh") return;
    const info = entry.connection_info;
    const missingJumpProfileId =
      info.jump_profile_id && !sshProfiles.some((profile) => profile.id === info.jump_profile_id)
        ? info.jump_profile_id
        : "";
    setError("");
    selectEditingProfile("ssh", "");
    setSelectedHistoryIds((current) => ({ ...current, ssh: entry.id }));
    setSshProfileName("");
    setSshGroup("");
    setHost(info.host);
    setPort(String(info.port));
    setUsername(info.username);
    setAuthMethod(normalizeSshAuthMethod(info.auth_method));
    setPrivateKeyPath(info.private_key_path ?? "");
    setJumpProfileId(info.jump_profile_id ?? "");
    setMissingInitialJumpProfileId(missingJumpProfileId);
    setEncoding(entry.encoding);
    setSshTerminalMode(entry.terminal_mode);
    setSshMemo("");
    setSshExternalControlEnabled(true);
    if (missingJumpProfileId) {
      setError(t("connection.jump_profile_not_found", { profile: missingJumpProfileId }));
    }
  };

  const applyTelnetHistory = (entry: ConnectionHistoryEntry) => {
    if (entry.connection_info.kind !== "telnet") return;
    setError("");
    selectEditingProfile("telnet", "");
    setSelectedHistoryIds((current) => ({ ...current, telnet: entry.id }));
    setTelnetProfileName("");
    setTelnetGroup("");
    setTelnetHost(entry.connection_info.host);
    setTelnetPort(String(entry.connection_info.port));
    setTelnetEncoding(entry.encoding);
    setTelnetTerminalMode(entry.terminal_mode);
    setTelnetMemo("");
    setTelnetExternalControlEnabled(true);
  };

  const handleSelectSshSource = (value: string) => {
    const source = parseConnectionSource(value);
    setMissingInitialJumpProfileId("");
    setError("");
    if (source.kind === "history") {
      const entry = connectionHistory.sshEntries.find((candidate) => candidate.id === source.id);
      if (entry) applySshHistory(entry);
      return;
    }
    setSelectedHistoryIds((current) => ({ ...current, ssh: "" }));
    profileSelection.handleSelectSshProfile(source.kind === "profile" ? source.id : "");
  };

  const handleSelectTelnetSource = (value: string) => {
    const source = parseConnectionSource(value);
    setError("");
    if (source.kind === "history") {
      const entry = connectionHistory.telnetEntries.find((candidate) => candidate.id === source.id);
      if (entry) applyTelnetHistory(entry);
      return;
    }
    setSelectedHistoryIds((current) => ({ ...current, telnet: "" }));
    profileSelection.handleSelectTelnetProfile(source.kind === "profile" ? source.id : "");
  };

  const handleDeleteHistory = async (connectionType: "ssh" | "telnet") => {
    const entryId = connectionType === "ssh" ? selectedHistoryIds.ssh : selectedHistoryIds.telnet;
    if (!entryId || !(await connectionHistory.deleteEntry(entryId))) return;
    setSelectedHistoryIds((current) =>
      connectionType === "ssh" ? { ...current, ssh: "" } : { ...current, telnet: "" }
    );
  };

  const handleSaveSshProfile = (reportError: (error: string) => void) => {
    void saveProfile(
      selectedProfileIds.ssh,
      () =>
        createSshProfile({
          profileName: sshProfileName,
          group: sshGroup,
          host,
          port,
          username,
          authMethod,
          privateKeyPath,
          jumpProfileId,
          encoding,
          terminalMode: sshTerminalMode,
          memo: sshMemo,
          externalControlEnabled: sshExternalControlEnabled,
        }),
      (profile) => {
        setSelectedProfileIds((current) => ({ ...current, ssh: profile.id }));
        setSelectedHistoryIds((current) => ({ ...current, ssh: "" }));
        setSshProfileName(profile.id);
      },
      reportError
    );
  };

  const handleSaveTelnetProfile = (reportError: (error: string) => void) => {
    void saveProfile(
      selectedProfileIds.telnet,
      () =>
        createTelnetProfile({
          profileName: telnetProfileName,
          group: telnetGroup,
          host: telnetHost,
          port: telnetPort,
          encoding: telnetEncoding,
          terminalMode: telnetTerminalMode,
          memo: telnetMemo,
          externalControlEnabled: telnetExternalControlEnabled,
        }),
      (profile) => {
        setSelectedProfileIds((current) => ({ ...current, telnet: profile.id }));
        setSelectedHistoryIds((current) => ({ ...current, telnet: "" }));
        setTelnetProfileName(profile.id);
      },
      reportError
    );
  };

  const requestProfileDeletion = (connectionType: "ssh" | "telnet") => {
    const id = connectionType === "ssh" ? selectedProfileIds.ssh : selectedProfileIds.telnet;
    const profiles = connectionType === "ssh" ? sshProfiles : telnetProfiles;
    if (!id || !profiles.some((profile) => profile.id === id)) return;

    const trigger = document.activeElement;
    profileDeletionTrigger.current = trigger instanceof HTMLElement ? trigger : null;
    profileDeletionInFlight.current = false;
    setProfileToDelete({ connectionType, id });
  };

  const cancelProfileDeletion = () => {
    if (!profileDeletionInFlight.current) setProfileToDelete(null);
  };

  useLayoutEffect(() => {
    if (profileToDelete) return;
    profileDeletionTrigger.current?.focus();
    profileDeletionTrigger.current = null;
  }, [profileToDelete]);

  const confirmProfileDeletion = async () => {
    if (!profileToDelete || profileDeletionInFlight.current) return;
    const { connectionType, id } = profileToDelete;
    profileDeletionInFlight.current = true;
    setDeletingProfile(true);
    setError("");
    try {
      const savedConfig = await invoke<AppConfig>("config_saved_connection_delete", {
        connectionType,
        id,
      });
      setConfig(savedConfig);
      selectEditingProfile(connectionType, "");
      if (connectionType === "ssh") {
        profileSelection.resetSshProfileFields();
      } else {
        profileSelection.resetTelnetProfileFields();
      }
    } catch (caught: unknown) {
      setError(getConnectionErrorMessage(caught, t, t("connection.error")));
    } finally {
      setDeletingProfile(false);
      setProfileToDelete(null);
    }
  };

  const selectSshAuthFile = async () => {
    try {
      const selected = await open({ multiple: false });
      if (!selected || Array.isArray(selected)) return;
      setError("");
      if (selected !== privateKeyPath) editField("ssh", "privateKeyPath");
      setPrivateKeyPath(selected);
    } catch {
      // Dialog cancellation and platform errors should not disturb the form.
    }
  };

  const formValidation = {
    ssh: validateSshConnectionForm({ host, port, username, authMethod, privateKeyPath }),
    telnet: validateTelnetConnectionForm({ host: telnetHost, port: telnetPort }),
    serial: validateSerialConnectionForm({ selectedPort, ports }),
  };
  const initializingFromTab = Boolean(initialValues && !initialValuesApplied);
  const canConnect = !initializingFromTab && isActiveConnectionFormValid(tab, formValidation);

  const connectionController = useConnectionActions({
    tab,
    canConnect,

    selectedProfileIds,
    sshProfiles,
    telnetProfiles,
    ssh: {
      host,
      port,
      username,
      authMethod,
      privateKeyPath,
      jumpProfileId,
      encoding,
      terminalMode: sshTerminalMode,
      defaultPrivateKeyPath: config?.ssh.default_private_key_path ?? "",
    },
    telnet: {
      host: telnetHost,
      port: telnetPort,
      encoding: telnetEncoding,
      terminalMode: telnetTerminalMode,
    },
    serial: {
      selectedPort,
      baudRate,
      dataBits,
      parity,
      stopBits,
      terminalMode: serialTerminalMode,
    },
    diagnostics,
    onConnect,
    t,
  });

  const connectionActions = {
    ...connectionController,
    handleConnect: () => {
      setError("");
      return connectionController.handleConnect();
    },
  };
  const attempt = connectionController.snapshot;
  const credentialPrompt = attempt.prompt;
  const connecting = attempt.status !== "editing";
  const canSubmit = shortcutsEnabled && !initializingFromTab && !connecting && !profileToDelete;
  const handleManualConnect = () => {
    if (!canSubmit) return;
    updateValidationFeedback(tab, (feedback) =>
      feedback.attempted ? feedback : { ...feedback, attempted: true }
    );
    if (canConnect) {
      void connectionActions.handleConnect();
      return;
    }
    setValidationFocusRequest((current) => current + 1);
  };
  const handleEndUnregistered = () => {
    void connectionController.endUnregistered().then((snapshot) => {
      if (!snapshot) return;
      onWorkspaceSnapshot(snapshot);
      onClose();
    });
  };

  const resetDirectSsh = useCallback(
    (request: Extract<NonNullable<typeof startupRequest>, { kind: "ssh" }>) => {
      selectEditingProfile("ssh", "");
      setSelectedHistoryIds((current) => ({ ...current, ssh: "" }));
      setSshProfileName("");
      setSshGroup("");
      setHost(request.host ?? "");
      setUsername(request.username ?? "");
      setPort(String(request.port ?? 22));
      setAuthMethod("auto");
      setPrivateKeyPath("");
      setJumpProfileId("");
      setEncoding("utf-8");
      setSshTerminalMode(DEFAULT_TERMINAL_MODE);
    },
    [selectEditingProfile]
  );

  const resetDirectTelnet = useCallback(
    (target: string, requestPort?: number | null) => {
      selectEditingProfile("telnet", "");
      setSelectedHistoryIds((current) => ({ ...current, telnet: "" }));
      setTelnetProfileName("");
      setTelnetGroup("");
      setTelnetHost(target);
      setTelnetPort(String(requestPort ?? 23));
      setTelnetEncoding("utf-8");
      setTelnetTerminalMode(DEFAULT_TERMINAL_MODE);
    },
    [selectEditingProfile]
  );

  useStartupConnectionRequest({
    startupRequest,
    startupRequestHandledRef,
    configReady: Boolean(config),
    sshProfiles,
    telnetProfiles,
    onStartupRequestHandled,
    setError,
    setTab,
    selectEditingProfile,
    applySshProfile: (profile, overridePort) => {
      setSelectedHistoryIds((current) => ({ ...current, ssh: "" }));
      profileSelection.applySshProfile(profile, overridePort);
    },
    applyTelnetProfile: (profile, overridePort) => {
      setSelectedHistoryIds((current) => ({ ...current, telnet: "" }));
      profileSelection.applyTelnetProfile(profile, overridePort);
    },
    resetDirectSsh,
    resetDirectTelnet,
    setSshProfileName,
    setPendingStartupConnect,
    t,
  });

  useEffect(() => {
    if (!pendingStartupConnect) return;
    setPendingStartupConnect(false);
    void connectionActions.handleConnect();
  }, [connectionActions, pendingStartupConnect]);

  useConnectionDialogShortcuts({
    attemptStatus: attempt.status,
    enabled: shortcutsEnabled,
    canSubmit,
    credentialPrompt,
    onClose: profileToDelete ? cancelProfileDeletion : onClose,
    onCloseCredentialPrompt: connectionActions.handleCredentialCancel,
    onCancelConnection: () => {
      void connectionActions.handleCancelConnection();
    },
    onEndUnregistered: handleEndUnregistered,
    onConnect: handleManualConnect,
  });

  const handleOverlayMouseDown = (event: React.MouseEvent<HTMLDivElement>) => {
    overlayMouseDownStartedRef.current = event.target === event.currentTarget;
  };

  const handleOverlayClick = (event: React.MouseEvent<HTMLDivElement>) => {
    if (overlayMouseDownStartedRef.current && event.target === event.currentTarget) {
      onClose();
    }
    overlayMouseDownStartedRef.current = false;
  };

  const diagnosticsPanelProps = {
    logs: diagnostics.logs,
    expanded: diagnostics.expanded,
    copied: diagnostics.copied,
    onToggleExpanded: () => {
      diagnostics.setExpanded((current) => !current);
    },
    onCopy: () => {
      void diagnostics.copy();
    },
  };

  if (credentialPrompt) {
    return (
      <CredentialPromptModal
        key={credentialPrompt.promptId}
        shortcutsEnabled={shortcutsEnabled}
        credentialPrompt={credentialPrompt}
        connecting={false}
        diagnostics={diagnosticsPanelProps}
        onClose={() => {
          void connectionActions.handleCredentialCancel();
        }}
        onSubmit={(value) => {
          connectionActions.handleCredentialSubmit(
            credentialPrompt.requestId,
            credentialPrompt.promptId,
            value
          );
        }}
      />
    );
  }

  if (attempt.status !== "editing" && attempt.connectionType) {
    const connectionType = attempt.connectionType;
    const progress =
      diagnostics.progress?.requestId === attempt.requestId ? diagnostics.progress.progress : null;
    const finalizing = attempt.status === "finalizing" || attempt.status === "complete";
    const failed = attempt.status === "finalization_failed";
    const ending = attempt.status === "ending";
    const endFailed = attempt.status === "end_failed";
    const statusKey =
      attemptStatusLabels[attempt.status] ??
      (connectionType === "ssh" && progress
        ? `connection.ssh_progress_${progress.phase}`
        : connectionType === "serial"
          ? "connection.serial_progress_opening"
          : "connection.progress_connecting");
    return (
      <ConnectionProgressDialog
        connectionType={connectionType}
        target={attempt.target}
        statusLabel={t(statusKey)}
        cancelling={attempt.status === "cancelling"}
        finalizing={finalizing}
        endAction={
          failed || ending || endFailed
            ? {
                label: t(endFailed ? "connection.retry_end" : "connection.end_unregistered"),
                pending: ending,
                run: handleEndUnregistered,
              }
            : undefined
        }
        cancelError={attempt.error || attempt.cancelError}
        roleLabel={progress?.target === "jump" ? t("connection.ssh_progress_jump") : ""}
        diagnostics={connectionType === "ssh" ? diagnosticsPanelProps : undefined}
        onRetry={
          failed
            ? () => {
                void connectionActions.retryRegistration();
              }
            : undefined
        }
        onCancel={() => {
          void connectionActions.handleCancelConnection();
        }}
      />
    );
  }
  const sshFormState: SshFormState = {
    selectedProfileId: selectedProfileIds.ssh,
    selectedHistoryId: selectedHistoryIds.ssh,
    profileName: sshProfileName,
    group: sshGroup,
    host,
    port,
    username,
    authMethod,
    privateKeyPath,
    jumpProfileId,
    encoding,
    terminalMode: sshTerminalMode,
    memo: sshMemo,
    externalControlEnabled: sshExternalControlEnabled,
    validationErrors: visibleValidationErrors(
      formValidation.ssh.errors,
      getValidationFeedback("ssh")
    ),
  };
  const sshFormActions: SshFormActions = {
    onCopyProfile: () => {
      if (
        !profileSelection.copySshProfile(
          t("connection.profile_copy_name", { name: selectedProfileIds.ssh })
        )
      ) {
        setError(t("connection.profile_copy_unavailable"));
        return false;
      }
      setError("");
      setSelectedHistoryIds((current) => ({ ...current, ssh: "" }));
      return true;
    },
    onSelectSource: handleSelectSshSource,
    onDeleteProfile: () => {
      requestProfileDeletion("ssh");
    },
    onDeleteHistory: () => {
      void handleDeleteHistory("ssh");
    },
    onProfileNameChange: (value) => {
      setError("");
      setSshProfileName(value);
    },
    onGroupChange: (value) => {
      setError("");
      setSshGroup(value);
    },
    onHostChange: (value) => {
      setError("");
      editField("ssh", "host");
      setHost(value);
    },
    onPortChange: (value) => {
      setError("");
      editField("ssh", "port");
      setPort(value);
    },
    onUsernameChange: (value) => {
      setError("");
      editField("ssh", "username");
      setUsername(value);
    },
    onAuthMethodChange: (value) => {
      setError("");
      setAuthMethod(normalizeSshAuthMethod(value));
    },
    onPrivateKeyPathChange: (value) => {
      setError("");
      editField("ssh", "privateKeyPath");
      setPrivateKeyPath(value);
    },
    onSelectPrivateKeyFile: () => {
      void selectSshAuthFile();
    },
    onFieldBlur: (field) => {
      leaveField("ssh", field);
    },
    onJumpProfileChange: handleJumpProfileChange,
    onEncodingChange: (value) => {
      setError("");
      setEncoding(normalizeEncoding(value));
    },
    onTerminalModeChange: (value) => {
      setError("");
      setSshTerminalMode(normalizeTerminalMode(value));
    },
    onMemoChange: (value) => {
      setError("");
      setSshMemo(value);
    },
    onExternalControlEnabledChange: (value) => {
      setError("");
      setSshExternalControlEnabled(value);
    },
    onSaveProfile: handleSaveSshProfile,
  };
  const telnetFormState: TelnetFormState = {
    selectedProfileId: selectedProfileIds.telnet,
    selectedHistoryId: selectedHistoryIds.telnet,
    profileName: telnetProfileName,
    group: telnetGroup,
    host: telnetHost,
    port: telnetPort,
    encoding: telnetEncoding,
    terminalMode: telnetTerminalMode,
    memo: telnetMemo,
    externalControlEnabled: telnetExternalControlEnabled,
    validationErrors: visibleValidationErrors(
      formValidation.telnet.errors,
      getValidationFeedback("telnet")
    ),
  };
  const telnetFormActions: TelnetFormActions = {
    onCopyProfile: () => {
      if (
        !profileSelection.copyTelnetProfile(
          t("connection.profile_copy_name", { name: selectedProfileIds.telnet })
        )
      ) {
        setError(t("connection.profile_copy_unavailable"));
        return false;
      }
      setError("");
      setSelectedHistoryIds((current) => ({ ...current, telnet: "" }));
      return true;
    },
    onSelectSource: handleSelectTelnetSource,
    onDeleteProfile: () => {
      requestProfileDeletion("telnet");
    },
    onDeleteHistory: () => {
      void handleDeleteHistory("telnet");
    },
    onProfileNameChange: (value) => {
      setError("");
      setTelnetProfileName(value);
    },
    onGroupChange: (value) => {
      setError("");
      setTelnetGroup(value);
    },
    onHostChange: (value) => {
      setError("");
      editField("telnet", "host");
      setTelnetHost(value);
    },
    onPortChange: (value) => {
      setError("");
      editField("telnet", "port");
      setTelnetPort(value);
    },
    onFieldBlur: (field) => {
      leaveField("telnet", field);
    },
    onPortEnter: handleManualConnect,
    onEncodingChange: (value) => {
      setError("");
      setTelnetEncoding(normalizeEncoding(value));
    },
    onTerminalModeChange: (value) => {
      setError("");
      setTelnetTerminalMode(normalizeTerminalMode(value));
    },
    onMemoChange: (value) => {
      setError("");
      setTelnetMemo(value);
    },
    onExternalControlEnabledChange: (value) => {
      setError("");
      setTelnetExternalControlEnabled(value);
    },
    onSaveProfile: handleSaveTelnetProfile,
  };
  const shortcutText = t("connection.shortcut_ctrl_enter");

  const connectionForm = (
    <ConnectionDialogView
      inert={profileToDelete !== null}
      tab={tab}
      setTab={(value) => {
        setError("");
        setTab(value);
      }}
      connecting={connecting}
      canSubmit={canSubmit}
      onSubmit={handleManualConnect}
      validationFocusRequest={validationFocusRequest}
      error={
        initializingFromTab && configLoadFailed && !config
          ? t("settings.load_failed")
          : error || attempt.error
      }
      historyError={
        connectionHistory.error
          ? t(
              connectionHistory.error === "delete"
                ? "connection.history_delete_failed"
                : "connection.history_load_failed"
            )
          : ""
      }
      shortcutText={shortcutText}
      sshProfiles={sshProfiles}
      sshHistoryEntries={connectionHistory.sshEntries}
      jumpProfileOptions={jumpProfileOptions}
      telnetProfiles={telnetProfiles}
      telnetHistoryEntries={connectionHistory.telnetEntries}
      getProfileDisplayName={getProfileDisplayName}
      getHistoryDisplayName={getHistoryDisplayName}
      sshFormState={sshFormState}
      sshFormActions={sshFormActions}
      telnetFormState={telnetFormState}
      telnetFormActions={telnetFormActions}
      serialFormState={{
        ports,
        portDetectionStatus,
        selectedPort,
        baudRate,
        dataBits,
        parity,
        stopBits,
        terminalMode: serialTerminalMode,
        validationErrors: visibleValidationErrors(
          formValidation.serial.errors,
          getValidationFeedback("serial")
        ),
      }}
      serialActions={{
        onRefreshPorts: () => {
          setError("");
          void serialPortDetection.refresh();
        },
        onSelectedPortChange: (value) => {
          setError("");
          if (value !== selectedPort && ports.some((port) => port.name === value)) {
            editField("serial", "selectedPort");
          }
          serialPortDetection.select(value);
        },
        onSelectedPortBlur: () => {
          leaveField("serial", "selectedPort");
        },
        onBaudRateChange: (value) => {
          setError("");
          setBaudRate(value);
        },
        onDataBitsChange: (value) => {
          setError("");
          setDataBits(value);
        },
        onParityChange: (value) => {
          setError("");
          setParity(value);
        },
        onStopBitsChange: (value) => {
          setError("");
          setStopBits(value);
        },
        onTerminalModeChange: (value) => {
          setError("");
          setSerialTerminalMode(normalizeTerminalMode(value));
        },
      }}
      diagnosticsPanelProps={diagnosticsPanelProps}
      onClose={onClose}
      onOverlayMouseDown={handleOverlayMouseDown}
      onOverlayClick={handleOverlayClick}
    />
  );

  return (
    <>
      {connectionForm}
      {profileToDelete && (
        <ProfileDeletionDialog
          name={profileToDelete.id}
          protocol={t(`connection.${profileToDelete.connectionType}`)}
          deleting={deletingProfile}
          onCancel={cancelProfileDeletion}
          onConfirm={() => void confirmProfileDeletion()}
        />
      )}
    </>
  );
}
