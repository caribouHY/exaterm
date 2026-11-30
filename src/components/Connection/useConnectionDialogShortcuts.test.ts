import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EffectCallback } from "react";
import { useConnectionDialogShortcuts } from "./useConnectionDialogShortcuts";
import { createConnectionAttemptController } from "./connectionAttemptController";
import type { AttemptStatus } from "./connectionAttemptState";
import type { WorkspaceSnapshot } from "../../types";

const workspaceSnapshot: WorkspaceSnapshot = {
  revision: 1,
  window_id: "main",
  window: { window_id: "main", label: "main", tab_order: [] },
  tabs: [],
};

const effects = vi.hoisted(() => ({ cleanups: [] as (() => void)[] }));
vi.mock("react", () => ({
  useEffect: (effect: EffectCallback) => {
    const cleanup = effect();
    if (cleanup) effects.cleanups.push(cleanup);
  },
}));

function mount(overrides: Partial<Parameters<typeof useConnectionDialogShortcuts>[0]> = {}) {
  const params = {
    attemptStatus: "editing" as AttemptStatus,
    enabled: true,
    canSubmit: true,
    credentialPrompt: null,
    onClose: vi.fn(),
    onCloseCredentialPrompt: vi.fn(),
    onCancelConnection: vi.fn(),
    onEndUnregistered: vi.fn(),
    onConnect: vi.fn(),
    ...overrides,
  };
  useConnectionDialogShortcuts(params);
  return params;
}

function keydown(
  key = "Escape",
  options: {
    repeat?: boolean;
    ctrlKey?: boolean;
    metaKey?: boolean;
    consumed?: boolean;
    isComposing?: boolean;
    keyCode?: number;
  } = {}
) {
  const event = new Event("keydown", { cancelable: true });
  Object.assign(event, { key, repeat: false, ctrlKey: false, metaKey: false, ...options });
  if (options.consumed) event.preventDefault();
  window.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.stubGlobal("window", new EventTarget());
});

afterEach(() => {
  for (const cleanup of effects.cleanups.splice(0)) cleanup();
  vi.unstubAllGlobals();
});

describe("connection dialog shortcuts", () => {
  it("closes the editing dialog without cancelling a connection", () => {
    const params = mount();
    expect(keydown().defaultPrevented).toBe(true);
    expect(params.onClose).toHaveBeenCalledOnce();
    expect(params.onCancelConnection).not.toHaveBeenCalled();
  });

  it.each(["preparing", "connecting"] as const)(
    "cancels %s without closing the dialog",
    (attemptStatus) => {
      const params = mount({ attemptStatus });
      keydown();
      expect(params.onCancelConnection).toHaveBeenCalledOnce();
      expect(params.onClose).not.toHaveBeenCalled();
    }
  );

  it("prioritizes the pre-connection credential prompt", () => {
    const params = mount({
      attemptStatus: "credential",
      credentialPrompt: {
        phase: "target",
        host: "example.invalid",
        port: 22,
        username: "test",
        authMethod: "password",
        privateKeyPath: "",
        requestId: "request",
        promptId: "prompt",
      },
    });
    keydown();
    expect(params.onCloseCredentialPrompt).toHaveBeenCalledOnce();
    expect(params.onCancelConnection).not.toHaveBeenCalled();
    expect(params.onClose).not.toHaveBeenCalled();
  });

  it.each(["cancelling", "finalizing", "ending", "complete"] as const)(
    "ignores Escape during %s",
    (attemptStatus) => {
      const params = mount({ attemptStatus });
      keydown();
      expect(params.onClose).not.toHaveBeenCalled();
      expect(params.onCancelConnection).not.toHaveBeenCalled();
      expect(params.onEndUnregistered).not.toHaveBeenCalled();
    }
  );

  it.each(["finalization_failed", "end_failed"] as const)(
    "requests ending instead of closing the dialog during %s",
    (attemptStatus) => {
      const params = mount({ attemptStatus });
      keydown();
      expect(params.onEndUnregistered).toHaveBeenCalledOnce();
      expect(params.onCancelConnection).not.toHaveBeenCalled();
      expect(params.onClose).not.toHaveBeenCalled();
    }
  );

  it.each(["editing", "preparing", "connecting", "finalization_failed", "end_failed"] as const)(
    "ignores held Escape during %s",
    (attemptStatus) => {
      const params = mount({ attemptStatus });
      keydown("Escape", { repeat: true });
      expect(params.onClose).not.toHaveBeenCalled();
      expect(params.onCancelConnection).not.toHaveBeenCalled();
      expect(params.onEndUnregistered).not.toHaveBeenCalled();
    }
  );

  it("leaves Escape and submit to the foreground SSH prompt", () => {
    const params = mount({ enabled: false });
    expect(keydown().defaultPrevented).toBe(false);
    expect(keydown("Enter", { ctrlKey: true }).defaultPrevented).toBe(false);
    expect(params.onClose).not.toHaveBeenCalled();
    expect(params.onCancelConnection).not.toHaveBeenCalled();
    expect(params.onConnect).not.toHaveBeenCalled();
  });

  it("ignores a key already consumed by another control", () => {
    const params = mount();
    keydown("Escape", { consumed: true });
    expect(params.onClose).not.toHaveBeenCalled();
  });

  it.each([{ ctrlKey: true }, { metaKey: true }])(
    "routes a manual submit shortcut to the editing form",
    (modifiers) => {
      const params = mount();
      keydown("Enter", modifiers);
      expect(params.onConnect).toHaveBeenCalledOnce();
    }
  );

  it("does not submit when a blocking dialog or initialization prevents it", () => {
    const params = mount({ canSubmit: false });
    keydown("Enter", { ctrlKey: true });
    expect(params.onConnect).not.toHaveBeenCalled();
  });

  it("does not resubmit an active connection attempt", () => {
    const params = mount({ attemptStatus: "connecting" });
    keydown("Enter", { ctrlKey: true });
    expect(params.onConnect).not.toHaveBeenCalled();
  });

  it.each([{ isComposing: true }, { keyCode: 229 }, { repeat: true }])(
    "ignores submit during IME composition or key repeat",
    (options) => {
      const params = mount();
      keydown("Enter", { ctrlKey: true, ...options });
      expect(params.onConnect).not.toHaveBeenCalled();
    }
  );

  it("removes the listener on disposal", () => {
    const params = mount();
    for (const cleanup of effects.cleanups.splice(0)) cleanup();
    keydown();
    expect(params.onClose).not.toHaveBeenCalled();
  });

  it("routes rapid Escape presses through the real controller once before React updates", async () => {
    let rejectConnection!: (error: unknown) => void;
    const connection = new Promise<string>((_resolve, reject) => {
      rejectConnection = reject;
    });
    const cancel = vi.fn(async () => true);
    const register = vi.fn(async () => {});
    const endUnregistered = vi.fn(async () => workspaceSnapshot);
    const controller = createConnectionAttemptController({
      createRequestId: () => "request",
      prepare: async () => ({
        type: "ssh" as const,
        connect: () => connection,
        startLog: async () => ({ isLogging: false, filePath: null, startFailed: false }),
        register,
        recordHistory: async () => {},
      }),
      cancel,
      endUnregistered,
      stopDiagnostics: () => {},
      errorMessage: () => "safe error",
      isCancellation: () => true,
    });
    const pending = controller.start("ssh", {});
    await Promise.resolve();
    expect(controller.getSnapshot().status).toBe("connecting");
    const params = mount({
      attemptStatus: "connecting",
      onCancelConnection: () => {
        void controller.cancel();
      },
    });
    keydown();
    keydown();
    expect(cancel).toHaveBeenCalledOnce();
    expect(controller.getSnapshot().status).toBe("cancelling");
    rejectConnection(new Error("cancelled"));
    await pending;
    expect(controller.getSnapshot().status).toBe("editing");
    expect(params.onClose).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(endUnregistered).not.toHaveBeenCalled();
  });

  it("shares the end action across rapid Escape and button interactions", async () => {
    let resolveCleanup!: (snapshot: WorkspaceSnapshot) => void;
    const cleanup = new Promise<WorkspaceSnapshot>((resolve) => {
      resolveCleanup = resolve;
    });
    const endUnregistered = vi.fn(() => cleanup);
    const controller = createConnectionAttemptController({
      createRequestId: () => "request",
      prepare: async () => ({
        type: "ssh" as const,
        connect: async () => "session",
        startLog: async () => ({ isLogging: false, filePath: null, startFailed: false }),
        register: async () => {
          throw new Error("registration failed");
        },
        recordHistory: async () => {},
      }),
      cancel: vi.fn(async () => true),
      endUnregistered,
      stopDiagnostics: () => {},
      errorMessage: () => "safe error",
      isCancellation: () => false,
    });
    await controller.start("ssh", {});
    const onReturn = vi.fn();
    const onEndUnregistered = async () => {
      const snapshot = await controller.endUnregistered();
      if (snapshot) onReturn(snapshot);
    };
    mount({
      attemptStatus: controller.getSnapshot().status,
      onEndUnregistered: () => {
        void onEndUnregistered();
      },
    });

    const clicked = onEndUnregistered();
    keydown();
    keydown();
    expect(endUnregistered).toHaveBeenCalledExactlyOnceWith("session");
    expect(onReturn).not.toHaveBeenCalled();
    resolveCleanup(workspaceSnapshot);
    await clicked;
    expect(onReturn).toHaveBeenCalledExactlyOnceWith(workspaceSnapshot);
  });
});
