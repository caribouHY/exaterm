import {
  lazy,
  Suspense,
  useState,
  useRef,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
} from "react";
import TitleBar from "./components/TitleBar/TitleBar";
import TerminalTabs from "./components/Terminal/TerminalTabs";
import type { SettingsPanelHandle } from "./components/Settings/SettingsPanel";
import type { TerminalViewHandle } from "./components/Terminal/TerminalView";
import TerminalEmptyState from "./components/Terminal/TerminalEmptyState";
import StatusBar from "./components/StatusBar/StatusBar";
import StatusBarPalette from "./components/StatusBar/StatusBarPalette";
import type { StatusBarPaletteCloseReason } from "./components/StatusBar/StatusBarPalette";
import type { StatusBarMenuKind } from "./components/StatusBar/statusBarMenuModel";
import type {
  TabInfo,
  ViewMode,
  ConnectionType,
  Encoding,
  ChatMessage,
  TerminalMode,
  StartupCliRequest,
  SshAuthMethod,
  ManualLogWriteMode,
  WorkspaceConnectionInfo,
} from "./types";
import type { ConnectionDialogInitialValues } from "./components/Connection/connectionDialogTypes";
import {
  connectionLogTarget,
  type ConnectionLogState,
} from "./features/terminal-logging/connectionLogModel";
import { DEFAULT_TERMINAL_MODE } from "./utils/terminalModes";
import { invoke } from "@tauri-apps/api/core";
import { translateBackendCommandError } from "./features/backend-errors/backendCommandError";
import { listen } from "@tauri-apps/api/event";
import { save } from "@tauri-apps/plugin-dialog";
import { useTranslation } from "react-i18next";
import {
  FeedbackMessage,
  ModalBody,
  ModalBusy,
  ModalDescription,
  ModalFooter,
  ModalFrame,
  ModalHeader,
  ModalTarget,
  ModalTitle,
} from "./components/Common";
import { useWindowTabs } from "./features/workspace-tabs/useWindowTabs";
import { useExternalSessionFocus } from "./features/workspace-tabs/useExternalSessionFocus";
import { focusTerminalUnlessModal } from "./components/Terminal/terminalFocus";
import { useTerminalTabLifecycle } from "./features/workspace-tabs/useTerminalTabLifecycle";
import { useWorkspaceTabMovement } from "./features/workspace-tabs/useWorkspaceTabMovement";
import { DEFAULT_SHORTCUT_CONFIG, findShortcutAction } from "./features/shortcuts/shortcutModel";
import type { TerminalLogShortcutAction } from "./features/shortcuts/shortcutModel";
import {
  canPauseManualLog,
  canResumeManualLog,
} from "./features/terminal-logging/terminalLoggingModel";
import {
  createManualLogController,
  manualLogOperationCause,
  ManualLogOperationError,
} from "./features/terminal-logging/manualLogController";
import {
  createExternalLogControlHandlers,
  subscribeExternalLogControl,
} from "./features/terminal-logging/externalLogControl";
import { AppUpdateDialog } from "./features/app-update/AppUpdateDialog";
import { useAppUpdate } from "./features/app-update/useAppUpdate";
import { AppExitDialog } from "./features/app-exit/AppExitDialog";
import { useAppExit } from "./features/app-exit/useAppExit";
import { SshAuthenticationPromptDialog } from "./features/ssh-authentication/SshAuthenticationPromptDialog";
import { SshHostKeyPromptDialog } from "./features/ssh-authentication/SshHostKeyPromptDialog";
import { useSshPrompts } from "./features/ssh-authentication/useSshPrompts";
import { useAppConfig } from "./features/language/LanguageCoordinator";
import { startupCliClient } from "./features/startup-cli/startupCliClient";
import { createStartupCliRequestCoordinator } from "./features/startup-cli/startupCliRequestCoordinator";
import { createManualLogBackendClient } from "./features/terminal-logging/manualLogBackendClient";
import "./App.css";

const loadConnectionDialog = () => import("./components/Connection/ConnectionDialog");
const loadAIChatPanel = () => import("./components/AI/AIChatPanel");
const loadSettingsPanel = () => import("./components/Settings/SettingsPanel");
const loadLogViewer = () => import("./components/Log/LogViewer");
const loadTerminalView = () => import("./components/Terminal/TerminalView");

const ConnectionDialog = lazy(loadConnectionDialog);
const AIChatPanel = lazy(loadAIChatPanel);
const SettingsPanel = lazy(loadSettingsPanel);
const LogViewer = lazy(loadLogViewer);
const TerminalView = lazy(loadTerminalView);

const AI_PANEL_DEFAULT_WIDTH = 340;
const AI_PANEL_MIN_WIDTH = 200;
const AI_PANEL_VIEWPORT_MARGIN = 40;

function clampAiPanelWidth(width: number, viewportWidth: number) {
  const maxWidth = Math.max(AI_PANEL_MIN_WIDTH, viewportWidth - AI_PANEL_VIEWPORT_MARGIN);
  return Math.min(Math.max(width, AI_PANEL_MIN_WIDTH), maxWidth);
}

interface McpCredentialRequestPayload {
  profile_name?: string | null;
  request_id: string;
  profile_id: string;
  host: string;
  port: number;
  username: string;
  auth_method: SshAuthMethod;
  target: string;
  title: string;
}

interface McpCredentialPromptState extends McpCredentialRequestPayload {
  value: string;
  error: string;
  submitting: boolean;
}

export default function App() {
  const { t } = useTranslation();
  const config = useAppConfig();
  const windowTabs = useWindowTabs();
  const sshPrompts = useSshPrompts(windowTabs.windowId);
  const {
    tabs,
    utilityTabs,
    appTabs,
    activeTabId,
    activeTab,
    activeView,
    closingTabIds,
    dragPreview: workspaceDragPreview,
  } = windowTabs;
  const getCurrentWindowTabsState = windowTabs.getCurrentState;
  const openUtilityTab = windowTabs.openUtilityTab;
  const updateWorkspaceTabMetadata = windowTabs.updateTabMetadata;
  const [showConnection, setShowConnection] = useState(false);
  const [connectionInitialValues, setConnectionInitialValues] =
    useState<ConnectionDialogInitialValues | null>(null);
  const [startupCliRequest, setStartupCliRequest] = useState<StartupCliRequest | null>(null);
  const connectionReturnFocusRef = useRef<HTMLElement | null>(null);
  const connectedSessionToFocusRef = useRef<string | null>(null);
  const showConnectionDialog = useCallback(
    (initialValues: ConnectionDialogInitialValues | null) => {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && focused !== document.body) {
        const menuTriggerId = focused.closest('[role="menu"]')?.getAttribute("aria-labelledby");
        connectionReturnFocusRef.current =
          (menuTriggerId && document.getElementById(menuTriggerId)) || focused;
      }
      void loadConnectionDialog();
      setConnectionInitialValues(initialValues);
      setShowConnection(true);
    },
    []
  );

  useLayoutEffect(() => {
    if (showConnection) return;
    const returnFocus = connectionReturnFocusRef.current;
    connectionReturnFocusRef.current = null;
    if (returnFocus?.isConnected) returnFocus.focus();
  }, [showConnection]);

  const startupCliRequestCoordinator = useMemo(
    () =>
      createStartupCliRequestCoordinator({
        takeNext: () => startupCliClient.takeNext(windowTabs.windowId),
        onRequest: (request) => {
          setStartupCliRequest(request);
          showConnectionDialog(null);
        },
        onError: (error) => {
          console.error("Failed to load startup CLI request:", error);
        },
      }),
    [showConnectionDialog, windowTabs.windowId]
  );
  const [showAiPanel, setShowAiPanel] = useState(false);
  const [aiPanelWidth, setAiPanelWidth] = useState(AI_PANEL_DEFAULT_WIDTH);
  const [isDragging, setIsDragging] = useState(false);
  const [manualLogBusySessionIds, setManualLogBusySessionIds] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [logStatusMessage, setLogStatusMessage] = useState("");
  const logStatusTimer = useRef<number | undefined>(undefined);
  const showTemporaryLogStatus = useCallback((message: string) => {
    window.clearTimeout(logStatusTimer.current);
    setLogStatusMessage(message);
    logStatusTimer.current = window.setTimeout(() => {
      logStatusTimer.current = undefined;
      setLogStatusMessage("");
    }, 3000);
  }, []);
  useEffect(
    () => () => {
      window.clearTimeout(logStatusTimer.current);
    },
    []
  );
  const [openStatusBarMenu, setOpenStatusBarMenu] = useState<StatusBarMenuKind | null>(null);
  const [aiMessages, setAiMessages] = useState<ChatMessage[]>([]);
  const [aiSelectedProvider, setAiSelectedProvider] = useState("");
  const [aiSelectedModel, setAiSelectedModel] = useState("");
  const [mcpCredentialPrompts, setMcpCredentialPrompts] = useState<McpCredentialPromptState[]>([]);
  const [terminalSelectionByTab, setTerminalSelectionByTab] = useState<
    ReadonlyMap<string, boolean>
  >(new Map());
  const activeTerminalBuffer = useRef("");
  const terminalBuffers = useRef<Map<string, string>>(new Map());
  const terminalViewRefs = useRef<Map<string, TerminalViewHandle>>(new Map());
  useEffect(() => {
    if (showConnection || !activeTabId || !connectedSessionToFocusRef.current) return;
    const sessionId = connectedSessionToFocusRef.current;
    connectedSessionToFocusRef.current = null;
    if (activeView === "terminal" && activeTab?.sessionId === sessionId) {
      focusTerminalUnlessModal(() => terminalViewRefs.current.get(activeTabId)?.focus());
    }
  }, [activeTab?.sessionId, activeTabId, activeView, showConnection]);
  useExternalSessionFocus(windowTabs, (tabId) => {
    focusTerminalUnlessModal(() => terminalViewRefs.current.get(tabId)?.focus());
  });
  const restoreTerminalFocusAfterPaletteRef = useRef(false);
  const manualLogController = useMemo(
    () =>
      createManualLogController({
        getTabBySessionId: (sessionId) =>
          getCurrentWindowTabsState().tabs.find((tab) => tab.sessionId === sessionId) ?? null,
        ...createManualLogBackendClient(invoke, windowTabs.applyWorkspaceSnapshot),
        onBusyChange: setManualLogBusySessionIds,
      }),
    [getCurrentWindowTabsState, windowTabs.applyWorkspaceSnapshot]
  );
  const activeMcpCredentialPrompt = mcpCredentialPrompts.length ? mcpCredentialPrompts[0] : null;
  const connectionCovered = Boolean(sshPrompts.activePrompt || activeMcpCredentialPrompt);
  const shortcuts = config?.shortcuts ?? DEFAULT_SHORTCUT_CONFIG;
  const appUpdate = useAppUpdate({
    windowId: windowTabs.windowId,
    checkOnStartup: config ? config.updates.check_on_startup : null,
  });
  const appExit = useAppExit();

  const handleStatusBarMenuToggle = useCallback(
    (kind: StatusBarMenuKind, pointerActivated: boolean) => {
      if (!pointerActivated) {
        restoreTerminalFocusAfterPaletteRef.current = false;
      }
      setOpenStatusBarMenu((current) => {
        if (current === kind) {
          restoreTerminalFocusAfterPaletteRef.current = false;
          return null;
        }
        return kind;
      });
    },
    []
  );

  const handleStatusBarMenuTriggerPointerDown = useCallback(() => {
    restoreTerminalFocusAfterPaletteRef.current = Boolean(
      activeTabId && terminalViewRefs.current.get(activeTabId)?.isFocused()
    );
  }, [activeTabId]);

  const handleStatusBarPaletteClose = useCallback(
    (reason: StatusBarPaletteCloseReason) => {
      const menuToRestore = openStatusBarMenu;
      const shouldRestoreTerminalFocus = restoreTerminalFocusAfterPaletteRef.current;
      restoreTerminalFocusAfterPaletteRef.current = false;
      if (reason === "tab" && menuToRestore) {
        document.getElementById(`statusbar-menu-trigger-${menuToRestore}`)?.focus();
      }
      setOpenStatusBarMenu(null);
      if (reason === "confirm" || reason === "escape") {
        window.requestAnimationFrame(() => {
          if (shouldRestoreTerminalFocus && activeTabId) {
            terminalViewRefs.current.get(activeTabId)?.focus();
          } else if (menuToRestore) {
            document.getElementById(`statusbar-menu-trigger-${menuToRestore}`)?.focus();
          }
        });
      } else if (reason === "action" && menuToRestore) {
        window.requestAnimationFrame(() => {
          document.getElementById(`statusbar-menu-trigger-${menuToRestore}`)?.focus();
        });
      }
    },
    [activeTabId, openStatusBarMenu]
  );

  useEffect(() => {
    restoreTerminalFocusAfterPaletteRef.current = false;
    setOpenStatusBarMenu(null);
  }, [activeTabId, activeView]);

  useEffect(() => {
    if (
      openStatusBarMenu === "log" &&
      (!activeTab?.isConnected || manualLogBusySessionIds.has(activeTab.sessionId))
    ) {
      setOpenStatusBarMenu(null);
    }
  }, [activeTab, manualLogBusySessionIds, openStatusBarMenu]);

  const removeTerminalFromState = useCallback(
    (tabId: string) => {
      terminalBuffers.current.delete(tabId);
      setTerminalSelectionByTab((current) => {
        if (!current.has(tabId)) return current;
        const next = new Map(current);
        next.delete(tabId);
        return next;
      });
      if (getCurrentWindowTabsState().activeTabId === tabId) {
        activeTerminalBuffer.current = "";
      }
    },
    [getCurrentWindowTabsState]
  );

  useEffect(() => {
    const tabIds = new Set(tabs.map((tab) => tab.id));
    for (const tabId of terminalBuffers.current.keys()) {
      if (!tabIds.has(tabId)) terminalBuffers.current.delete(tabId);
    }
    setTerminalSelectionByTab((current) => {
      if ([...current.keys()].every((tabId) => tabIds.has(tabId))) return current;
      return new Map([...current].filter(([tabId]) => tabIds.has(tabId)));
    });
  }, [tabs]);

  const clearActiveTerminalViewport = useCallback(() => {
    if (!activeTabId) return;
    terminalViewRefs.current.get(activeTabId)?.clearViewport();
  }, [activeTabId]);

  const clearActiveTerminalBuffer = useCallback(() => {
    if (!activeTabId) return;
    terminalViewRefs.current.get(activeTabId)?.clearBuffer();
  }, [activeTabId]);

  const selectAllActiveTerminal = useCallback(() => {
    if (!activeTabId) return;
    terminalViewRefs.current.get(activeTabId)?.selectAll();
  }, [activeTabId]);

  const copyActiveTerminalSelection = useCallback(() => {
    if (!activeTabId) return;
    terminalViewRefs.current.get(activeTabId)?.copySelection();
  }, [activeTabId]);

  const pasteIntoActiveTerminal = useCallback(() => {
    if (!activeTabId) return;
    terminalViewRefs.current.get(activeTabId)?.paste();
  }, [activeTabId]);

  const handleTerminalSelectionChange = useCallback((tabId: string, hasSelection: boolean) => {
    setTerminalSelectionByTab((current) => {
      if (Boolean(current.get(tabId)) === hasSelection) return current;
      const next = new Map(current);
      if (hasSelection) {
        next.set(tabId, true);
      } else {
        next.delete(tabId);
      }
      return next;
    });
  }, []);

  const settingsPanelRef = useRef<SettingsPanelHandle>(null);
  const getSettingsCloseStatus = useCallback(
    () => settingsPanelRef.current?.getCloseStatus() ?? "clean",
    []
  );
  const terminalTabLifecycle = useTerminalTabLifecycle({
    tabs: windowTabs,
    onTerminalRemoved: removeTerminalFromState,
    getSettingsCloseStatus,
  });
  const { isConfirmingSettingsClose, resolveSettingsClose } = terminalTabLifecycle;
  const workspaceTabMovement = useWorkspaceTabMovement({
    tabs: windowTabs,
  });

  const handleConnect = useCallback(
    async (
      type: ConnectionType,
      sessionId: string,
      title: string,
      logState: ConnectionLogState,
      encoding: Encoding = "utf-8",
      terminalMode: TerminalMode = DEFAULT_TERMINAL_MODE,
      connectionInfo?: WorkspaceConnectionInfo
    ) => {
      const registeredHere = await terminalTabLifecycle.registerTerminalTab({
        connectionType: type,
        sessionId,
        title,
        isManualLogging: logState.isLogging,
        manualLogFilePath: logState.filePath,
        encoding,
        terminalMode,
        connectionInfo,
      });
      if (registeredHere) {
        connectionReturnFocusRef.current = null;
        // The workspace update may have activated the tab while the dialog was still open.
        connectedSessionToFocusRef.current = sessionId;
      }
      setConnectionInitialValues(null);
      setShowConnection(false);
      if (logState.startFailed) {
        showTemporaryLogStatus("statusbar.log_start_failed");
      }
    },
    [showTemporaryLogStatus, terminalTabLifecycle]
  );

  const handleViewChange = useCallback(
    (view: ViewMode) => {
      if (view === "settings" || view === "logs") {
        void (view === "settings" ? loadSettingsPanel() : loadLogViewer());
        windowTabs.openUtilityTab(view);
        return;
      }
      windowTabs.showTerminalView();
    },
    [windowTabs]
  );

  useEffect(() => {
    activeTerminalBuffer.current = activeTabId
      ? terminalBuffers.current.get(activeTabId) || ""
      : "";
  }, [activeTabId]);

  useEffect(() => {
    const unlistenCredential = listen<McpCredentialRequestPayload>(
      "external-control://credential-request",
      (event) => {
        setMcpCredentialPrompts((prev) => [
          ...prev,
          {
            ...event.payload,
            value: "",
            error: "",
            submitting: false,
          },
        ]);
      }
    );

    return () => {
      unlistenCredential.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    const waitForUiUpdate = () =>
      new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => {
          window.setTimeout(() => {
            resolve();
          }, 0);
        });
      });
    const handlers = createExternalLogControlHandlers({
      controller: manualLogController,
      waitForUiUpdate,
      submit: ({ requestId, filePath, error }) =>
        invoke("external_control_log_control_submit", { requestId, filePath, error }),
      onSubmitError: (error) => {
        console.error("Failed to submit MCP log control response:", error);
      },
    });

    return subscribeExternalLogControl(listen, windowTabs.windowId, handlers, (error) => {
      console.error("Failed to register an external log control listener:", error);
    });
  }, [manualLogController, windowTabs.windowId]);

  const handleTerminalData = useCallback(
    (tabId: string, data: string) => {
      // Keep last 2000 chars per tab for AI context.
      const nextBuffer = ((terminalBuffers.current.get(tabId) || "") + data).slice(-2000);
      terminalBuffers.current.set(tabId, nextBuffer);
      if (getCurrentWindowTabsState().activeTabId === tabId) {
        activeTerminalBuffer.current = nextBuffer;
      }
    },
    [getCurrentWindowTabsState]
  );

  const updateActiveMcpCredentialPrompt = useCallback(
    (patch: Partial<McpCredentialPromptState>) => {
      setMcpCredentialPrompts((prev) => {
        if (prev.length === 0) return prev;
        return [{ ...prev[0], ...patch }, ...prev.slice(1)];
      });
    },
    []
  );

  const resolveMcpCredentialPrompt = useCallback(
    async (credential: string | null) => {
      if (!activeMcpCredentialPrompt || activeMcpCredentialPrompt.submitting) return;

      updateActiveMcpCredentialPrompt({ error: "", submitting: true });
      try {
        await invoke("external_control_credential_submit", {
          requestId: activeMcpCredentialPrompt.request_id,
          credential,
        });
        setMcpCredentialPrompts((prev) => prev.slice(1));
      } catch (error) {
        updateActiveMcpCredentialPrompt({
          error: translateBackendCommandError(error, t, t("mcp.credential_submit_failed")),
          submitting: false,
        });
      }
    },
    [activeMcpCredentialPrompt, t, updateActiveMcpCredentialPrompt]
  );

  const handleInsertCommand = useCallback(
    (command: string) => {
      if (!activeTab || !activeTab.isConnected) return;
      terminalViewRefs.current.get(activeTab.id)?.insertText(command);
    },
    [activeTab]
  );

  const handleEncodingChange = useCallback(
    (id: string, encoding: Encoding) => {
      invoke("terminal_encoding_set", { sessionId: id, encoding }).catch(console.error);
      updateWorkspaceTabMetadata(id, { encoding }).catch(console.error);
    },
    [updateWorkspaceTabMetadata]
  );

  const handleTerminalModeChange = useCallback(
    (id: string, terminalMode: TerminalMode) => {
      updateWorkspaceTabMetadata(id, { terminalMode }).catch(console.error);
    },
    [updateWorkspaceTabMetadata]
  );

  const handleTerminalModeShortcut = useCallback(
    (tabId: string) => {
      if (!activeTab || activeTab.id !== tabId) return;
      restoreTerminalFocusAfterPaletteRef.current = true;
      setOpenStatusBarMenu("terminalMode");
    },
    [activeTab]
  );

  const buildManualLogFileName = useCallback((tab: TabInfo) => {
    const now = new Date();
    const stamp = [
      now.getFullYear(),
      String(now.getMonth() + 1).padStart(2, "0"),
      String(now.getDate()).padStart(2, "0"),
      "_",
      String(now.getHours()).padStart(2, "0"),
      String(now.getMinutes()).padStart(2, "0"),
      String(now.getSeconds()).padStart(2, "0"),
    ].join("");
    const sessionPrefix = (tab.sessionId ?? tab.id).slice(0, 8);
    return `exaterm_${stamp}_${sessionPrefix}.log`;
  }, []);

  const handleStartManualLog = useCallback(
    async (writeMode: ManualLogWriteMode) => {
      if (!activeTab?.sessionId || !activeTab.isConnected || activeTab.isManualLogging) return;

      const target = {
        sessionId: activeTab.sessionId,
        expectedTabId: activeTab.id,
        connectionType: activeTab.connectionType,
        target: connectionLogTarget(activeTab),
      };
      let operation;
      try {
        operation = manualLogController.beginStart(target);
      } catch (error) {
        if (!(error instanceof ManualLogOperationError && error.code === "operation_in_progress")) {
          console.error("Failed to prepare the log operation:", manualLogOperationCause(error));
          showTemporaryLogStatus("statusbar.log_start_failed");
        }
        return;
      }

      try {
        const selectedPath = await save({
          title: "Save ExaTerm Log",
          defaultPath: buildManualLogFileName(activeTab),
          filters: [{ name: "Log", extensions: ["log", "txt"] }],
        });
        if (!selectedPath) return;

        await operation.commit({ filePath: selectedPath, writeMode });
      } catch (error) {
        console.error("Failed to start the log:", manualLogOperationCause(error));
        showTemporaryLogStatus("statusbar.log_start_failed");
      } finally {
        operation.release();
      }
    },
    [activeTab, buildManualLogFileName, manualLogController, showTemporaryLogStatus]
  );

  const handleStopManualLog = useCallback(async () => {
    if (!activeTab?.sessionId || !activeTab.isManualLogging) return;

    try {
      await manualLogController.stop({
        sessionId: activeTab.sessionId,
        expectedTabId: activeTab.id,
      });
    } catch (error) {
      if (error instanceof ManualLogOperationError && error.code === "operation_in_progress") {
        return;
      }
      console.error("Failed to stop the log:", manualLogOperationCause(error));
      showTemporaryLogStatus("statusbar.log_stop_failed");
    }
  }, [activeTab, manualLogController, showTemporaryLogStatus]);

  const handleSetManualLoggingPaused = useCallback(
    (paused: boolean) => {
      if (!activeTab?.isConnected || !activeTab.isManualLogging) return;
      void manualLogController
        .setPaused({ sessionId: activeTab.sessionId, expectedTabId: activeTab.id }, paused)
        .catch((error) => {
          if (
            !(error instanceof ManualLogOperationError && error.code === "operation_in_progress")
          ) {
            console.error(
              "Failed to update manual log pause state:",
              manualLogOperationCause(error)
            );
            showTemporaryLogStatus(
              paused ? "statusbar.log_pause_failed" : "statusbar.log_resume_failed"
            );
          }
        });
    },
    [activeTab, manualLogController, showTemporaryLogStatus]
  );

  const handleTerminalLogShortcut = useCallback(
    (tabId: string, action: TerminalLogShortcutAction) => {
      if (
        !activeTab ||
        activeTab.id !== tabId ||
        !activeTab.isConnected ||
        manualLogBusySessionIds.has(activeTab.sessionId)
      ) {
        return;
      }

      switch (action) {
        case "terminal_log_start_overwrite":
          if (!activeTab.isManualLogging) {
            void handleStartManualLog("overwrite");
          }
          break;
        case "terminal_log_start_append":
          if (!activeTab.isManualLogging) {
            void handleStartManualLog("append");
          }
          break;
        case "terminal_log_stop":
          if (activeTab.isManualLogging) {
            void handleStopManualLog();
          }
          break;
        case "terminal_log_pause":
          if (
            canPauseManualLog(
              Boolean(activeTab.isManualLogging),
              Boolean(activeTab.isManualLoggingPaused)
            )
          ) {
            handleSetManualLoggingPaused(true);
          }
          break;
        case "terminal_log_resume":
          if (
            canResumeManualLog(
              Boolean(activeTab.isManualLogging),
              Boolean(activeTab.isManualLoggingPaused)
            )
          ) {
            handleSetManualLoggingPaused(false);
          }
          break;
      }
    },
    [
      activeTab,
      handleSetManualLoggingPaused,
      handleStartManualLog,
      handleStopManualLog,
      manualLogBusySessionIds,
    ]
  );

  const openConnection = useCallback(() => {
    startupCliRequestCoordinator.setBlocked(true);
    showConnectionDialog(null);
  }, [showConnectionDialog, startupCliRequestCoordinator]);

  const openSameDestination = useCallback(
    (tab: TabInfo) => {
      if (!tab.connectionInfo || tab.connectionType === "serial") return;
      startupCliRequestCoordinator.setBlocked(true);
      showConnectionDialog({
        connectionInfo: tab.connectionInfo,
        profileId: tab.profileId,
        encoding: tab.encoding,
        terminalMode: tab.terminalMode,
      });
    },
    [showConnectionDialog, startupCliRequestCoordinator]
  );

  const openWindow = windowTabs.createWorkspaceWindow;

  const activeTerminalTab =
    activeView === "terminal" && activeTab?.kind === "terminal" ? activeTab : null;
  const canAccessActiveTerminal = Boolean(activeTerminalTab?.sessionId);
  const canCopyActiveTerminal =
    canAccessActiveTerminal && Boolean(activeTabId && terminalSelectionByTab.get(activeTabId));
  const canPasteActiveTerminal = Boolean(
    activeTerminalTab?.sessionId && activeTerminalTab.isConnected
  );

  const toggleAiPanel = useCallback(() => {
    setShowAiPanel((current) => {
      if (!current) {
        void loadAIChatPanel();
      }
      return !current;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("[data-shortcut-recorder='true']")) {
        return;
      }

      const action = findShortcutAction(shortcuts, e, "application");
      if (!action) return;

      e.preventDefault();
      if (showConnection || connectionCovered || isConfirmingSettingsClose) return;
      switch (action) {
        case "new_window":
          openWindow();
          break;
        case "new_connection":
          openConnection();
          break;
        case "open_settings":
          void loadSettingsPanel();
          openUtilityTab("settings");
          break;
        case "exit":
          appExit.requestExit();
          break;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    appExit.requestExit,
    connectionCovered,
    isConfirmingSettingsClose,
    openConnection,
    openUtilityTab,
    openWindow,
    shortcuts,
    showConnection,
  ]);

  useEffect(() => {
    startupCliRequestCoordinator.setBlocked(showConnection);
  }, [showConnection, startupCliRequestCoordinator]);

  useEffect(() => {
    const unlisten = startupCliClient.listenRequestAvailable(() => {
      startupCliRequestCoordinator.check();
    });
    void unlisten
      .then(() => {
        startupCliRequestCoordinator.check();
      })
      .catch((error) => {
        console.error("Failed to listen for startup CLI requests:", error);
      });
    return () => {
      void unlisten.then((stopListening) => stopListening()).catch(() => {});
    };
  }, [startupCliRequestCoordinator]);

  const handleMouseDown = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setAiPanelWidth((width) => clampAiPanelWidth(width, window.innerWidth));
    };

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => {
      window.removeEventListener("resize", handleResize);
    };
  }, []);

  useEffect(() => {
    if (!isDragging) return;

    const handleMouseMove = (e: MouseEvent) => {
      // AI panel is on the right, so width is (window width - mouse X)
      const newWidth = window.innerWidth - e.clientX;
      setAiPanelWidth(clampAiPanelWidth(newWidth, window.innerWidth));
    };

    const handleMouseUp = () => {
      setIsDragging(false);
    };

    document.addEventListener("mousemove", handleMouseMove);
    document.addEventListener("mouseup", handleMouseUp);
    return () => {
      document.removeEventListener("mousemove", handleMouseMove);
      document.removeEventListener("mouseup", handleMouseUp);
    };
  }, [isDragging]);

  return (
    <div className="app">
      <TitleBar
        inert={showConnection || isConfirmingSettingsClose}
        activeView={activeView}
        showAiPanel={showAiPanel}
        shortcuts={shortcuts}
        onViewChange={handleViewChange}
        onOpenConnection={openConnection}
        onOpenWindow={openWindow}
        canAccessTerminal={canAccessActiveTerminal}
        canCopyTerminal={canCopyActiveTerminal}
        canPasteTerminal={canPasteActiveTerminal}
        onSelectAllTerminal={selectAllActiveTerminal}
        onCopyTerminal={copyActiveTerminalSelection}
        onPasteTerminal={pasteIntoActiveTerminal}
        onClearTerminalViewport={clearActiveTerminalViewport}
        onClearTerminalBuffer={clearActiveTerminalBuffer}
        onToggleAiPanel={toggleAiPanel}
        onCheckForUpdates={appUpdate.checkManually}
        onExit={appExit.requestExit}
      />
      <AppUpdateDialog controller={appUpdate} />
      <AppExitDialog controller={appExit} />
      <div className="app__body" inert={showConnection || isConfirmingSettingsClose}>
        <div className="app__main">
          <div className="app__content">
            <div className="app__workspace">
              <TerminalTabs
                tabs={appTabs}
                activeTabId={activeTabId}
                closingTabIds={closingTabIds}
                onSelectTab={windowTabs.selectTab}
                onCloseTab={terminalTabLifecycle.closeTab}
                onCloseDisconnectedTabs={terminalTabLifecycle.closeDisconnectedTabs}
                isClosingDisconnectedTabs={terminalTabLifecycle.isClosingDisconnectedTabs}
                onMoveTabToNewWindow={workspaceTabMovement.moveTabToNewWindow}
                onOpenSameDestination={openSameDestination}
                onAddTab={openConnection}
                onReorderTabs={workspaceTabMovement.reorderTabs}
                windowId={windowTabs.windowId}
                dragPreview={workspaceDragPreview}
                onCrossWindowDragStart={workspaceTabMovement.startCrossWindowDrag}
                onCrossWindowDragUpdate={workspaceTabMovement.updateCrossWindowDrag}
                onCrossWindowDragDrop={(tabId, pointerScreenPosition) => {
                  void workspaceTabMovement.dropCrossWindowDrag(tabId, pointerScreenPosition);
                }}
                onCrossWindowDragCancel={workspaceTabMovement.cancelCrossWindowDrag}
                onCrossWindowDragHover={workspaceTabMovement.hoverCrossWindowDrag}
              />
              <div
                className={`app__terminal-area ${activeView !== "terminal" ? "app__hidden" : ""}`}
              >
                {openStatusBarMenu && activeTab && (
                  <StatusBarPalette
                    key={openStatusBarMenu}
                    kind={openStatusBarMenu}
                    activeTab={activeTab}
                    shortcuts={shortcuts}
                    onEncodingChange={(encoding) => {
                      handleEncodingChange(activeTab.id, encoding);
                    }}
                    onTerminalModeChange={(terminalMode) => {
                      handleTerminalModeChange(activeTab.id, terminalMode);
                    }}
                    onStartManualLog={(writeMode) => {
                      void handleStartManualLog(writeMode);
                    }}
                    onStopManualLog={() => {
                      void handleStopManualLog();
                    }}
                    onSetManualLoggingPaused={handleSetManualLoggingPaused}
                    onClose={handleStatusBarPaletteClose}
                  />
                )}
                {tabs.length === 0 ? (
                  <TerminalEmptyState
                    isActive={activeView === "terminal"}
                    onOpenConnection={openConnection}
                    shortcuts={shortcuts}
                  />
                ) : (
                  <Suspense
                    fallback={
                      <div
                        className={`terminal-view ${activeView !== "terminal" ? "terminal-view--hidden" : ""}`}
                        aria-busy="true"
                      />
                    }
                  >
                    {tabs.map((tab) => (
                      <TerminalView
                        key={tab.id}
                        ref={(handle) => {
                          if (handle) {
                            terminalViewRefs.current.set(tab.id, handle);
                          } else {
                            terminalViewRefs.current.delete(tab.id);
                          }
                        }}
                        sessionId={tab.sessionId}
                        connectionType={tab.connectionType}
                        isConnected={tab.isConnected}
                        isActive={activeView === "terminal" && tab.id === activeTabId}
                        isManualLogging={Boolean(tab.isManualLogging)}
                        isManualLoggingPaused={Boolean(tab.isManualLoggingPaused)}
                        onTerminalData={(data) => {
                          handleTerminalData(tab.id, data);
                        }}
                        onTerminalModeShortcut={() => {
                          handleTerminalModeShortcut(tab.id);
                        }}
                        onTerminalLogShortcut={(action) => {
                          handleTerminalLogShortcut(tab.id, action);
                        }}
                        onTerminalSelectionChange={(hasSelection) => {
                          handleTerminalSelectionChange(tab.id, hasSelection);
                        }}
                        encoding={tab.encoding}
                        terminalMode={tab.terminalMode}
                        terminalConfig={config?.terminal}
                        shortcuts={shortcuts}
                      />
                    ))}
                  </Suspense>
                )}
              </div>
              {utilityTabs.includes("settings") && (
                <div
                  className={`app__utility-area ${activeView !== "settings" ? "app__hidden" : ""}`}
                >
                  <Suspense fallback={<div aria-hidden="true" />}>
                    <SettingsPanel ref={settingsPanelRef} />
                  </Suspense>
                </div>
              )}
              {activeView === "logs" && (
                <Suspense fallback={<div aria-hidden="true" />}>
                  <LogViewer />
                </Suspense>
              )}
            </div>
            {showAiPanel && (
              <>
                <div
                  className={`app__resizer ${isDragging ? "app__resizer--dragging" : ""}`}
                  onMouseDown={handleMouseDown}
                />
                <div
                  className="app__ai-panel"
                  style={{ width: clampAiPanelWidth(aiPanelWidth, window.innerWidth) }}
                >
                  <Suspense fallback={<div aria-hidden="true" />}>
                    <AIChatPanel
                      onClose={() => {
                        setShowAiPanel(false);
                      }}
                      config={config}
                      terminalBuffer={activeTerminalBuffer}
                      messages={aiMessages}
                      setMessages={setAiMessages}
                      selectedProvider={aiSelectedProvider}
                      setSelectedProvider={setAiSelectedProvider}
                      selectedModel={aiSelectedModel}
                      setSelectedModel={setAiSelectedModel}
                      onInsertCommand={handleInsertCommand}
                      canInsertCommand={Boolean(activeTab?.isConnected)}
                      activeTerminalMode={activeTab?.terminalMode ?? DEFAULT_TERMINAL_MODE}
                    />
                  </Suspense>
                </div>
              </>
            )}
          </div>
          <StatusBar
            activeTab={activeTab}
            showConnectionStatus={activeView === "terminal"}
            openMenu={openStatusBarMenu}
            onMenuToggle={handleStatusBarMenuToggle}
            onMenuTriggerPointerDown={handleStatusBarMenuTriggerPointerDown}
            manualLogBusy={Boolean(activeTab && manualLogBusySessionIds.has(activeTab.sessionId))}
            logStatusMessage={logStatusMessage}
          />
        </div>
      </div>
      {isConfirmingSettingsClose && (
        <div
          className="ui-overlay app__settings-close-overlay"
          inert={
            showConnection ||
            connectionCovered ||
            appExit.activeSessionCount !== null ||
            appUpdate.state.phase !== "closed"
          }
        >
          <ModalFrame
            className="app__settings-close-dialog"
            role="alertdialog"
            ariaModal
            ariaLabelledBy="settings-close-title"
            ariaDescribedBy="settings-close-description"
            focusTarget="#settings-close-cancel"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              resolveSettingsClose(false);
            }}
          >
            <ModalHeader>
              <ModalTitle id="settings-close-title">{t("settings.unsaved_changes")}</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <ModalDescription id="settings-close-description">
                {t("settings.close_unsaved_description")}
              </ModalDescription>
            </ModalBody>
            <ModalFooter>
              <button
                id="settings-close-cancel"
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  resolveSettingsClose(false);
                }}
              >
                {t("settings.cancel")}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => {
                  resolveSettingsClose(true);
                }}
              >
                {t("settings.close_without_saving")}
              </button>
            </ModalFooter>
          </ModalFrame>
        </div>
      )}
      {showConnection && (
        <div inert={connectionCovered}>
          <Suspense fallback={<div className="ui-overlay" aria-hidden="true" />}>
            <ConnectionDialog
              shortcutsEnabled={!connectionCovered}
              initialValues={connectionInitialValues}
              startupRequest={startupCliRequest}
              onStartupRequestHandled={() => {
                setStartupCliRequest(null);
              }}
              onClose={() => {
                setConnectionInitialValues(null);
                setShowConnection(false);
              }}
              onConnect={handleConnect}
              onWorkspaceSnapshot={windowTabs.applyWorkspaceSnapshot}
            />
          </Suspense>
        </div>
      )}
      {!activeMcpCredentialPrompt && sshPrompts.activePrompt?.kind === "authentication" && (
        <SshAuthenticationPromptDialog
          key={sshPrompts.activePrompt.value.requestId}
          prompt={sshPrompts.activePrompt.value}
          onResponseChange={sshPrompts.updateResponse}
          onRememberPasswordChange={sshPrompts.updateRememberPassword}
          onSubmit={() => {
            void sshPrompts.submit();
          }}
          onCancel={() => {
            void sshPrompts.cancel();
          }}
        />
      )}
      {!activeMcpCredentialPrompt && sshPrompts.activePrompt?.kind === "host_key" && (
        <SshHostKeyPromptDialog
          key={sshPrompts.activePrompt.value.requestId}
          prompt={sshPrompts.activePrompt.value}
          onAccept={() => {
            void sshPrompts.submit();
          }}
          onCancel={() => {
            void sshPrompts.cancel();
          }}
        />
      )}
      {activeMcpCredentialPrompt && (
        <div className="ui-overlay app-credential-overlay">
          <ModalFrame
            key={activeMcpCredentialPrompt.request_id}
            className="app-credential-modal"
            role="dialog"
            ariaModal
            ariaLabelledBy="mcp-credential-title"
            ariaDescribedBy="mcp-credential-description"
            focusTarget="#mcp-credential-input"
            onKeyDown={(event) => {
              if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (!event.repeat) void resolveMcpCredentialPrompt(null);
            }}
          >
            <ModalHeader className="app-credential-modal__header">
              <div>
                <div className="app-credential-modal__eyebrow">
                  {t("mcp.credential_request_title")}
                </div>
                <ModalTitle className="app-credential-modal__title" id="mcp-credential-title">
                  {activeMcpCredentialPrompt.auth_method === "public_key" ||
                  activeMcpCredentialPrompt.auth_method === "auto"
                    ? t("connection.key_passphrase_prompt_title")
                    : t("connection.password_prompt_title")}
                </ModalTitle>
              </div>
            </ModalHeader>
            <ModalBody className="app-credential-modal__body">
              <ModalTarget className="app-credential-modal__target">
                {activeMcpCredentialPrompt.profile_name && (
                  <div>{activeMcpCredentialPrompt.profile_name}</div>
                )}
                {activeMcpCredentialPrompt.target}
              </ModalTarget>
              <ModalDescription
                className="app-credential-modal__description"
                id="mcp-credential-description"
              >
                {t("mcp.credential_request_desc")}
              </ModalDescription>
              <label className="label" htmlFor="mcp-credential-input">
                {activeMcpCredentialPrompt.auth_method === "public_key" ||
                activeMcpCredentialPrompt.auth_method === "auto"
                  ? t("connection.key_passphrase")
                  : t("connection.password")}
              </label>
              <input
                id="mcp-credential-input"
                className="input"
                type="password"
                value={activeMcpCredentialPrompt.value}
                disabled={activeMcpCredentialPrompt.submitting}
                onChange={(event) => {
                  updateActiveMcpCredentialPrompt({ value: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    void resolveMcpCredentialPrompt(activeMcpCredentialPrompt.value);
                  }
                }}
              />
              {activeMcpCredentialPrompt.error && (
                <FeedbackMessage tone="error" className="app-credential-modal__error">
                  {activeMcpCredentialPrompt.error}
                </FeedbackMessage>
              )}
            </ModalBody>
            <ModalFooter className="app-credential-modal__footer">
              {activeMcpCredentialPrompt.submitting ? (
                <ModalBusy className="app-credential-modal__submitting">
                  {t("connection.connecting")}
                </ModalBusy>
              ) : (
                <>
                  <button
                    className="btn btn-ghost"
                    onClick={() => void resolveMcpCredentialPrompt(null)}
                  >
                    {t("connection.cancel")}
                  </button>
                  <button
                    className="btn btn-primary"
                    onClick={() => void resolveMcpCredentialPrompt(activeMcpCredentialPrompt.value)}
                  >
                    {t("connection.connect")}
                  </button>
                </>
              )}
            </ModalFooter>
          </ModalFrame>
        </div>
      )}
    </div>
  );
}
