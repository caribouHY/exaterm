import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import type { TabInfo, WorkspaceSnapshot } from "../../types";
import { useTerminalTabLifecycle } from "./useTerminalTabLifecycle";
import { workspaceClient } from "./workspaceClient";

function terminalTab(id: string, isConnected = false): TabInfo {
  return {
    kind: "terminal",
    id,
    sessionId: id,
    title: id,
    connectionType: "telnet",
    isConnected,
    encoding: "utf-8",
    terminalMode: "general",
  };
}

afterEach(() => vi.restoreAllMocks());

it("continues past a failed close, rechecks queued targets, and closes the initial selection last", async () => {
  const activeTab = terminalTab("active");
  const firstTab = terminalTab("first");
  const movedTab = terminalTab("moved");
  const closingTab = terminalTab("closing");
  const lastTab = terminalTab("last");
  const connectedTab = terminalTab("connected", true);
  let tabs = [activeTab, firstTab, movedTab, closingTab, lastTab, connectedTab];
  let closingTabIds: string[] = [];
  const captureRemovalFocus = vi.fn((tabId: string) => ({
    tabId,
    wasActive: tabId === activeTab.id,
    selectionEpoch: 0,
    leftId: null,
    rightId: null,
  }));
  const windowTabs = {
    windowId: "main",
    getCurrentState: () => ({
      tabs,
      appTabs: tabs,
      activeTabId: activeTab.id,
      closingTabIds,
      utilityTabs: [],
      tabOrder: tabs.map((tab) => tab.id),
      dragPreview: null,
    }),
    captureRemovalFocus,
    restoreFocusAfterRemoval: vi.fn(),
    beginClosingTab: vi.fn(),
    endClosingTab: vi.fn(),
    applyWorkspaceSnapshot: vi.fn(),
    closeUtilityTab: vi.fn(),
  };
  const snapshot: WorkspaceSnapshot = {
    revision: 1,
    window_id: "main",
    window: { window_id: "main", label: "main", tab_order: [] },
    tabs: [],
  };
  let rejectFirstClose!: (reason: Error) => void;
  const firstClose = new Promise<WorkspaceSnapshot>((_, reject) => {
    rejectFirstClose = reject;
  });
  const closeTab = vi
    .spyOn(workspaceClient, "closeTab")
    .mockReturnValueOnce(firstClose)
    .mockResolvedValue(snapshot);
  vi.spyOn(console, "error").mockImplementation(() => {});
  const onTerminalRemoved = vi.fn();
  let lifecycle!: ReturnType<typeof useTerminalTabLifecycle>;
  function Harness() {
    lifecycle = useTerminalTabLifecycle({
      tabs: windowTabs,
      onTerminalRemoved,
      getSettingsCloseStatus: () => "clean",
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));

  const batchClose = lifecycle.closeDisconnectedTabs();
  await lifecycle.closeDisconnectedTabs();
  expect(closeTab.mock.calls).toEqual([["first"]]);

  tabs = [activeTab, firstTab, closingTab, lastTab, { ...connectedTab, isConnected: false }];
  closingTabIds = [closingTab.id];
  rejectFirstClose(new Error("synthetic close failure"));
  await batchClose;

  expect(closeTab.mock.calls).toEqual([["first"], ["last"], ["active"]]);
  expect(onTerminalRemoved.mock.calls).toEqual([["last"], ["active"]]);
});

function settingsCloseHarness(status: "clean" | "unsaved" | "saving") {
  let utilityTabs: ("settings" | "logs")[] = ["settings", "logs"];
  const closeUtilityTab = vi.fn((tabId: "settings" | "logs") => {
    utilityTabs = utilityTabs.filter((id) => id !== tabId);
  });
  const tabs = {
    windowId: "main",
    getCurrentState: () => ({
      tabs: [],
      appTabs: [],
      activeTabId: "settings",
      closingTabIds: [],
      utilityTabs,
      tabOrder: utilityTabs,
      dragPreview: null,
    }),
    captureRemovalFocus: vi.fn((tabId: string) => ({
      tabId,
      wasActive: tabId === "settings",
      selectionEpoch: 0,
      leftId: null,
      rightId: "logs",
    })),
    restoreFocusAfterRemoval: vi.fn(),
    beginClosingTab: vi.fn(),
    endClosingTab: vi.fn(),
    applyWorkspaceSnapshot: vi.fn(),
    closeUtilityTab,
  };
  const getSettingsCloseStatus = vi.fn(() => status);
  let lifecycle!: ReturnType<typeof useTerminalTabLifecycle>;
  function Harness() {
    lifecycle = useTerminalTabLifecycle({
      tabs,
      onTerminalRemoved: vi.fn(),
      getSettingsCloseStatus,
    });
    return null;
  }
  renderToStaticMarkup(createElement(Harness));
  return { lifecycle, tabs, closeUtilityTab, getSettingsCloseStatus };
}

it("keeps settings open on cancellation and removes the tab only after discarding changes", async () => {
  const { lifecycle, closeUtilityTab, tabs } = settingsCloseHarness("unsaved");
  const firstResult = vi.fn();
  const duplicateResult = vi.fn();
  await lifecycle.closeTab("settings", firstResult);
  await lifecycle.closeTab("settings", duplicateResult);
  expect(closeUtilityTab).not.toHaveBeenCalled();

  lifecycle.resolveSettingsClose(false);
  expect(firstResult).toHaveBeenCalledWith(false);
  expect(duplicateResult).not.toHaveBeenCalled();
  expect(closeUtilityTab).not.toHaveBeenCalled();
  expect(tabs.captureRemovalFocus).not.toHaveBeenCalled();

  const nextResult = vi.fn();
  await lifecycle.closeTab("settings", nextResult);
  lifecycle.resolveSettingsClose(true);
  lifecycle.resolveSettingsClose(true);
  expect(closeUtilityTab.mock.calls).toEqual([["settings"]]);
  expect(tabs.restoreFocusAfterRemoval).toHaveBeenCalledOnce();
  expect(nextResult).toHaveBeenCalledWith(true);
});

it("closes clean settings immediately", async () => {
  const { lifecycle, closeUtilityTab } = settingsCloseHarness("clean");
  const onResult = vi.fn();
  await lifecycle.closeTab("settings", onResult);
  expect(closeUtilityTab).toHaveBeenCalledWith("settings");
  expect(onResult).toHaveBeenCalledWith(true);
});

it("keeps settings open while changes are saving and still allows closing Logs", async () => {
  const { lifecycle, closeUtilityTab, getSettingsCloseStatus } = settingsCloseHarness("saving");
  const onResult = vi.fn();
  await lifecycle.closeTab("settings", onResult);
  expect(onResult).toHaveBeenCalledWith(false);
  expect(closeUtilityTab).not.toHaveBeenCalled();

  getSettingsCloseStatus.mockReturnValue("unsaved");
  await lifecycle.closeTab("settings", onResult);
  getSettingsCloseStatus.mockReturnValue("saving");
  lifecycle.resolveSettingsClose(true);
  expect(closeUtilityTab).not.toHaveBeenCalled();
  expect(onResult.mock.calls).toEqual([[false], [false]]);

  getSettingsCloseStatus.mockClear();
  await lifecycle.closeTab("logs");
  expect(closeUtilityTab.mock.calls).toEqual([["logs"]]);
  expect(getSettingsCloseStatus).not.toHaveBeenCalled();
});
