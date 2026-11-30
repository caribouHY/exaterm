import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ConnectionProgressDialog } from "./ConnectionProgressDialog";

vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

function renderProgressButtons({
  onRetry,
  endAction,
}: Pick<Parameters<typeof ConnectionProgressDialog>[0], "onRetry" | "endAction">) {
  const markup = renderToStaticMarkup(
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
  return Array.from(markup.matchAll(/<button\b([^>]*)>([^<]*)<\/button>/g), (match) => ({
    label: match[2],
    disabled: /\sdisabled=""/.test(match[1]),
  }));
}

describe("connection progress actions", () => {
  it("offers both registration retry and ending after registration fails", () => {
    const buttons = renderProgressButtons({
      onRetry: vi.fn(),
      endAction: { label: "End connection and go back", pending: false, run: vi.fn() },
    });
    expect(buttons).toEqual([
      { label: "connection.retry_registration", disabled: false },
      { label: "End connection and go back", disabled: false },
    ]);
  });

  it("disables ending while waiting and offers only ending after cleanup fails", () => {
    const pending = renderProgressButtons({
      endAction: { label: "End connection and go back", pending: true, run: vi.fn() },
    });
    expect(pending).toEqual([{ label: "End connection and go back", disabled: true }]);

    const failed = renderProgressButtons({
      endAction: { label: "Retry ending the connection", pending: false, run: vi.fn() },
    });
    expect(failed).toEqual([{ label: "Retry ending the connection", disabled: false }]);
  });
});
