import { useEffect } from "react";
import type { SshCredentialPrompt } from "./connectionDialogTypes";
import type { AttemptStatus } from "./connectionAttemptState";

interface UseConnectionDialogShortcutsParams {
  attemptStatus: AttemptStatus;
  enabled: boolean;
  canSubmit: boolean;
  credentialPrompt: SshCredentialPrompt | null;
  onClose: () => void;
  onCloseCredentialPrompt: () => void;
  onCancelConnection: () => void;
  onEndUnregistered: () => void;
  onConnect: () => void;
}

export const useConnectionDialogShortcuts = ({
  attemptStatus,
  enabled,
  canSubmit,
  credentialPrompt,
  onClose,
  onCloseCredentialPrompt,
  onCancelConnection,
  onEndUnregistered,
  onConnect,
}: UseConnectionDialogShortcutsParams) => {
  useEffect(() => {
    if (!enabled) return;

    const handleEscape = (event: KeyboardEvent) => {
      event.preventDefault();
      if (event.repeat) return;
      if (credentialPrompt) {
        onCloseCredentialPrompt();
        return;
      }
      if (attemptStatus === "editing") {
        onClose();
      } else if (attemptStatus === "preparing" || attemptStatus === "connecting") {
        onCancelConnection();
      } else if (attemptStatus === "finalization_failed" || attemptStatus === "end_failed") {
        onEndUnregistered();
      }
    };

    const handleSubmitShortcut = (event: KeyboardEvent) => {
      event.preventDefault();
      if (event.repeat || attemptStatus !== "editing" || credentialPrompt || !canSubmit) return;
      onConnect();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape") {
        handleEscape(event);
        return;
      }
      if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
        handleSubmitShortcut(event);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    attemptStatus,
    enabled,
    canSubmit,
    credentialPrompt,
    onClose,
    onCloseCredentialPrompt,
    onCancelConnection,
    onEndUnregistered,
    onConnect,
  ]);
};
