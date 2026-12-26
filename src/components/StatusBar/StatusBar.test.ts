import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { TabInfo } from "../../types";
import StatusBar from "./StatusBar";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

const connectedTab: TabInfo = {
  kind: "terminal",
  id: "terminal",
  title: "Test terminal",
  connectionType: "ssh",
  sessionId: "test-session",
  isConnected: true,
  encoding: "utf-8",
  terminalMode: "general",
};

function render(activeTab: TabInfo | null, showConnectionStatus = true) {
  return renderToStaticMarkup(
    createElement(StatusBar, {
      activeTab,
      showConnectionStatus,
      openMenu: null,
      onMenuToggle: vi.fn(),
      onMenuTriggerPointerDown: vi.fn(),
      manualLogBusy: false,
      logStatusMessage: "",
    })
  );
}

it("hides the connection indicator when no terminal tab is active", () => {
  const markup = render(null);
  expect(markup).not.toContain("statusbar__connection-status");
  expect(markup).toContain("ExaTerm v");
});

it.each([
  [true, "connected"],
  [false, "disconnected"],
])("shows the active terminal status when isConnected is %s", (isConnected, status) => {
  const markup = render({ ...connectedTab, isConnected });
  expect(markup).toContain(`statusbar__dot--${status}`);
  expect(markup).toContain(`statusbar.${status}`);
});

it("respects the view's visibility setting even with an active terminal tab", () => {
  expect(render(connectedTab, false)).not.toContain("statusbar__connection-status");
});
