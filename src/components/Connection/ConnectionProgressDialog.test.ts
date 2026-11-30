import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConnectionProgressDialog } from "./ConnectionProgressDialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function renderProgress({
  onRetry,
  endAction,
}: Pick<Parameters<typeof ConnectionProgressDialog>[0], "onRetry" | "endAction">) {
  return renderToStaticMarkup(
    createElement(ConnectionProgressDialog, {
      connectionType: "ssh",
      target: "example.invalid",
      statusLabel: "Connection status",
      cancelling: false,
      cancelError: "",
      onCancel: vi.fn(),
      onRetry,
      endAction,
    })
  );
}

describe("connection progress actions", () => {
  it("offers both registration retry and ending after registration fails", () => {
    const markup = renderProgress({
      onRetry: vi.fn(),
      endAction: { label: "End connection and go back", pending: false, run: vi.fn() },
    });
    expect(markup).toContain(">connection.retry_registration</button>");
    expect(markup).toContain(">End connection and go back</button>");
    expect(markup).not.toContain("disabled");
  });

  it("disables ending while waiting and offers only ending after cleanup fails", () => {
    const pending = renderProgress({
      endAction: { label: "End connection and go back", pending: true, run: vi.fn() },
    });
    expect(pending).toContain('disabled="">End connection and go back</button>');
    expect(pending).not.toContain("connection.retry_registration");

    const failed = renderProgress({
      endAction: { label: "Retry ending the connection", pending: false, run: vi.fn() },
    });
    expect(failed).toContain(">Retry ending the connection</button>");
    expect(failed).not.toContain("connection.retry_registration");
    expect(failed).not.toContain("disabled");
  });
});
