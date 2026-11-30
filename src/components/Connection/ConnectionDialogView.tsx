import { X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { ConnectionHistoryEntry, ConnectionType, SavedConnection } from "../../types";
import {
  FeedbackMessage,
  ModalBody,
  ModalBusy,
  ModalFooter,
  ModalFrame,
  ModalHeader,
  ModalTitle,
} from "../Common";
import { groupSavedProfiles } from "./connectionProfileGroups";
import { SerialConnectionForm } from "./SerialConnectionForm";
import { SshConnectionForm } from "./SshConnectionForm";
import { SshDiagnosticsPanel } from "./SshDiagnosticsPanel";
import { TelnetConnectionForm } from "./TelnetConnectionForm";
import type {
  SerialFormActions,
  SerialFormState,
  SshFormActions,
  SshFormState,
  TelnetFormActions,
  TelnetFormState,
} from "./connectionDialogTypes";
import type { useSshDiagnostics } from "./useSshDiagnostics";

interface ConnectionDialogViewProps {
  inert: boolean;
  tab: ConnectionType;
  setTab: (value: ConnectionType) => void;
  connecting: boolean;
  canSubmit: boolean;
  onSubmit: () => void;
  validationFocusRequest: number;
  error: string;
  historyError: string;
  shortcutText: string;
  sshProfiles: SavedConnection[];
  sshHistoryEntries: ConnectionHistoryEntry[];
  jumpProfileOptions: SavedConnection[];
  telnetProfiles: SavedConnection[];
  telnetHistoryEntries: ConnectionHistoryEntry[];
  getProfileDisplayName: (profile: SavedConnection) => string;
  getHistoryDisplayName: (entry: ConnectionHistoryEntry) => string;
  sshFormState: SshFormState;
  sshFormActions: SshFormActions;
  telnetFormState: TelnetFormState;
  telnetFormActions: TelnetFormActions;
  serialFormState: SerialFormState;
  serialActions: SerialFormActions;
  diagnosticsPanelProps: {
    logs: ReturnType<typeof useSshDiagnostics>["logs"];
    expanded: boolean;
    copied: boolean;
    onToggleExpanded: () => void;
    onCopy: () => void;
  };
  onClose: () => void;
  onOverlayMouseDown: (event: React.MouseEvent<HTMLDivElement>) => void;
  onOverlayClick: (event: React.MouseEvent<HTMLDivElement>) => void;
}

export function ConnectionDialogView({
  inert,
  tab,
  setTab,
  connecting,
  canSubmit,
  onSubmit,
  validationFocusRequest,
  error,
  historyError,
  shortcutText,
  sshProfiles,
  sshHistoryEntries,
  jumpProfileOptions,
  telnetProfiles,
  telnetHistoryEntries,
  getProfileDisplayName,
  getHistoryDisplayName,
  sshFormState,
  sshFormActions,
  telnetFormState,
  telnetFormActions,
  serialFormState,
  serialActions,
  diagnosticsPanelProps,
  onClose,
  onOverlayMouseDown,
  onOverlayClick,
}: ConnectionDialogViewProps) {
  const { t } = useTranslation();
  const isNetworkConnection = tab !== "serial";
  const overlayRef = useRef<HTMLDivElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const previousValidationFocusRequest = useRef(validationFocusRequest);
  const groupNames = groupSavedProfiles([...sshProfiles, ...telnetProfiles]).flatMap(({ name }) =>
    name === null ? [] : [name]
  );

  useEffect(() => {
    if (error) errorRef.current?.focus();
  }, [error]);

  useLayoutEffect(() => {
    if (previousValidationFocusRequest.current === validationFocusRequest) return;
    previousValidationFocusRequest.current = validationFocusRequest;
    const overlay = overlayRef.current;
    if (!overlay || overlay.closest("[inert]")) return;
    const target =
      overlay.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      overlay.querySelector<HTMLElement>("#connection-serial-port");
    target?.focus();
  }, [validationFocusRequest]);

  return (
    <div
      ref={overlayRef}
      className="ui-overlay connection-overlay"
      inert={inert}
      onMouseDown={onOverlayMouseDown}
      onClick={onOverlayClick}
    >
      <ModalFrame
        className={`connection-dialog${isNetworkConnection ? " connection-dialog--network" : ""}`}
        role="dialog"
        ariaModal
        ariaLabelledBy="connection-dialog-title"
        focusTarget={tab === "serial" ? "#connection-serial-port" : "#connection-source"}
        onClick={(event) => {
          event.stopPropagation();
        }}
      >
        <ModalHeader className="connection-dialog__header">
          <ModalTitle className="connection-dialog__title" id="connection-dialog-title">
            {t("connection.new")}
          </ModalTitle>
          <button className="btn-icon" onClick={onClose} aria-label={t("connection.cancel")}>
            <X size={16} />
          </button>
        </ModalHeader>

        <div className="connection-dialog__tabs">
          <button
            className={`connection-dialog__tab ${tab === "ssh" ? "connection-dialog__tab--active" : ""}`}
            aria-pressed={tab === "ssh"}
            onClick={() => {
              setTab("ssh");
            }}
          >
            {t("connection.ssh")}
          </button>
          <button
            className={`connection-dialog__tab ${tab === "telnet" ? "connection-dialog__tab--active" : ""}`}
            aria-pressed={tab === "telnet"}
            onClick={() => {
              setTab("telnet");
            }}
          >
            {t("connection.telnet")}
          </button>
          <button
            className={`connection-dialog__tab ${tab === "serial" ? "connection-dialog__tab--active" : ""}`}
            aria-pressed={tab === "serial"}
            onClick={() => {
              setTab("serial");
            }}
          >
            {t("connection.serial")}
          </button>
        </div>

        {error && (
          <div
            ref={errorRef}
            className="connection-dialog__error-banner"
            role="alert"
            tabIndex={-1}
          >
            <FeedbackMessage tone="error">{error}</FeedbackMessage>
          </div>
        )}

        <ModalBody
          className={`connection-dialog__body${isNetworkConnection ? " connection-dialog__body--network" : ""}`}
        >
          {tab === "ssh" ? (
            <SshConnectionForm
              formState={sshFormState}
              formActions={sshFormActions}
              profileOptions={{
                profiles: sshProfiles,
                groupNames,
                historyEntries: sshHistoryEntries,
                jumpProfiles: jumpProfileOptions,
                getDisplayName: getProfileDisplayName,
                getHistoryDisplayName,
              }}
            />
          ) : tab === "telnet" ? (
            <TelnetConnectionForm
              formState={telnetFormState}
              formActions={telnetFormActions}
              profileOptions={{
                profiles: telnetProfiles,
                groupNames,
                historyEntries: telnetHistoryEntries,
                getDisplayName: getProfileDisplayName,
                getHistoryDisplayName,
              }}
            />
          ) : (
            <SerialConnectionForm formState={serialFormState} formActions={serialActions} />
          )}
          {tab !== "serial" && historyError && (
            <FeedbackMessage tone="error" className="connection-dialog__error">
              {historyError}
            </FeedbackMessage>
          )}
          {tab === "ssh" && <SshDiagnosticsPanel {...diagnosticsPanelProps} />}
        </ModalBody>

        <ModalFooter className="connection-dialog__footer">
          {connecting ? (
            <ModalBusy className="connection-dialog__connecting">
              {t("connection.connecting")}
            </ModalBusy>
          ) : (
            <>
              <button className="btn btn-ghost" onClick={onClose}>
                {t("connection.cancel")}
              </button>
              <button
                className="btn btn-primary connection-dialog__connect"
                disabled={!canSubmit}
                onClick={onSubmit}
              >
                {t("connection.connect")}{" "}
                <span className="connection-dialog__shortcut">{shortcutText}</span>
              </button>
            </>
          )}
        </ModalFooter>
      </ModalFrame>
    </div>
  );
}
