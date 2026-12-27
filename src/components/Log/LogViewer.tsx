import { useState, useEffect, useId, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { message } from "@tauri-apps/plugin-dialog";
import { FileText, FolderOpen, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { LogBulkDeleteResult, LogSession } from "../../types";
import { EmptyState, FeedbackMessage, PopoverMenu } from "../Common";
import {
  createLogViewerLoadController,
  createLogViewerLoadState,
  getLogViewerPresentation,
} from "./logViewerLoadController";
import "./LogViewer.css";

interface LogContextMenu {
  row: HTMLTableRowElement;
  filePath: string;
  x: number;
  y: number;
}

export default function LogViewer() {
  const { t, i18n } = useTranslation();
  const headingId = useId();
  const [loadState, setLoadState] = useState(createLogViewerLoadState);
  const controllerRef = useRef<ReturnType<typeof createLogViewerLoadController> | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteStatus, setDeleteStatus] = useState("");
  const [isOpeningLogDir, setIsOpeningLogDir] = useState(false);
  const [openLogDirFailed, setOpenLogDirFailed] = useState(false);
  const [contextMenu, setContextMenu] = useState<LogContextMenu | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const [copyStatus, setCopyStatus] = useState<"success" | "error" | null>(null);
  const copyRequestId = useRef(0);

  useEffect(() => {
    const controller = createLogViewerLoadController(
      {
        getSessions: () => invoke<LogSession[]>("logger_get_sessions"),
        getLogDir: () => invoke<string>("logger_get_log_dir"),
      },
      setLoadState
    );
    controllerRef.current = controller;
    void controller.load();
    return () => {
      controller.dispose();
      controllerRef.current = null;
    };
  }, []);

  const presentation = getLogViewerPresentation(loadState, isDeleting);
  const { sessions } = presentation;

  useLayoutEffect(() => {
    const menu = contextMenuRef.current;
    if (!contextMenu || !menu) return;

    const viewportMargin = 8;
    const { width, height } = menu.getBoundingClientRect();
    const clamp = (position: number, available: number, size: number) =>
      Math.max(viewportMargin, Math.min(position, available - size - viewportMargin));
    menu.style.left = `${clamp(contextMenu.x, window.innerWidth, width)}px`;
    menu.style.top = `${clamp(contextMenu.y, window.innerHeight, height)}px`;

    const closeMenu = () => {
      setContextMenu(null);
    };
    const handlePointerDown = (event: PointerEvent) => {
      if (!menu.contains(event.target as Node)) closeMenu();
    };
    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", closeMenu);
    window.addEventListener("blur", closeMenu);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("blur", closeMenu);
    };
  }, [contextMenu]);

  const dismissContextMenu = () => {
    setContextMenu(null);
    contextMenu?.row.focus({ preventScroll: true });
  };

  const copyPath = async (filePath: string) => {
    const requestId = ++copyRequestId.current;
    setCopyStatus(null);
    let status: "success" | "error" = "success";
    try {
      await writeText(filePath);
    } catch {
      status = "error";
    }
    if (requestId === copyRequestId.current) setCopyStatus(status);
  };

  const handleOpenLogDir = async () => {
    setIsOpeningLogDir(true);
    setOpenLogDirFailed(false);
    try {
      await invoke("logger_open_log_dir");
    } catch {
      setOpenLogDirFailed(true);
    } finally {
      setIsOpeningLogDir(false);
    }
  };

  const handleBulkDelete = async () => {
    const controller = controllerRef.current;
    if (!controller || presentation.deleteDisabled) return;
    setIsDeleting(true);
    try {
      const deleteAutoFilesLabel = t("logs.delete_dialog_include_files");
      const historyOnlyLabel = t("logs.delete_dialog_history_only");
      const dialogResult = await message(t("logs.delete_dialog_message"), {
        title: t("logs.delete_confirm_title"),
        kind: "warning",
        buttons: {
          yes: deleteAutoFilesLabel,
          no: historyOnlyLabel,
          cancel: t("logs.delete_dialog_cancel"),
        },
      });

      if (controllerRef.current !== controller) return;
      if (dialogResult !== deleteAutoFilesLabel && dialogResult !== historyOnlyLabel) return;

      const deleteAutoFiles = dialogResult === deleteAutoFilesLabel;

      if (deleteAutoFiles) {
        const confirmed = await message(t("logs.delete_confirm_files"), {
          title: t("logs.delete_confirm_title"),
          kind: "warning",
          buttons: {
            ok: t("logs.delete_dialog_confirm_files"),
            cancel: t("logs.delete_dialog_cancel"),
          },
        });
        if (confirmed !== t("logs.delete_dialog_confirm_files")) return;
      }

      if (controllerRef.current !== controller) return;
      setDeleteStatus("");
      const result = await invoke<LogBulkDeleteResult>("logger_bulk_delete_sessions", {
        deleteAutoFiles,
      });
      if (controllerRef.current !== controller) return;
      setDeleteStatus(
        t("logs.delete_result", {
          history: result.removed_history_count,
          files: result.removed_auto_file_count,
          active: result.skipped_active_count,
          manual: result.skipped_manual_file_count,
          missing: result.skipped_missing_file_count,
          unsafe: result.skipped_unsafe_path_count,
        })
      );
      void controller.load();
    } catch {
      if (controllerRef.current === controller) setDeleteStatus(t("logs.delete_failed"));
    } finally {
      if (controllerRef.current === controller) setIsDeleting(false);
    }
  };

  return (
    <div className="log-viewer" onWheel={contextMenu ? dismissContextMenu : undefined}>
      <div className="log-viewer__header">
        <div className="log-viewer__heading">
          <h2 id={headingId}>{t("logs.title")}</h2>
          <div className="log-viewer__directory">
            {loadState.logDir.data !== null && (
              <div className="log-viewer__subtitle">{loadState.logDir.data}</div>
            )}
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => void handleOpenLogDir()}
              disabled={!presentation.canOpenLogDir || isOpeningLogDir}
            >
              <FolderOpen size={14} aria-hidden="true" />
              <span>{t("logs.open_folder")}</span>
            </button>
          </div>
          {loadState.logDir.phase === "loading" && (
            <div className="log-viewer__subtitle" role="status">
              {t("logs.directory_loading")}
            </div>
          )}
        </div>
        <div className="log-viewer__actions">
          <button
            type="button"
            className="btn btn-ghost btn-sm log-viewer__refresh-button"
            onClick={() => void controllerRef.current?.load()}
            disabled={presentation.refreshDisabled}
          >
            <RefreshCw size={14} aria-hidden="true" />
            <span>{t(presentation.refreshLabelKey)}</span>
          </button>
          <button
            className="log-viewer__delete-button"
            onClick={handleBulkDelete}
            disabled={presentation.deleteDisabled}
          >
            <Trash2 size={14} />
            <span>{isDeleting ? t("logs.deleting") : t("logs.delete_all")}</span>
          </button>
        </div>
      </div>
      {presentation.sessionsErrorKey && (
        <div role="alert">
          <FeedbackMessage tone="error" className="log-viewer__status">
            {t(presentation.sessionsErrorKey)}
          </FeedbackMessage>
        </div>
      )}
      {presentation.logDirErrorKey && (
        <div role="alert">
          <FeedbackMessage tone="error" className="log-viewer__status">
            {t(presentation.logDirErrorKey)}
          </FeedbackMessage>
        </div>
      )}
      {openLogDirFailed && (
        <div role="alert">
          <FeedbackMessage tone="error" className="log-viewer__status">
            {t("logs.open_folder_failed")}
          </FeedbackMessage>
        </div>
      )}
      {deleteStatus && (
        <FeedbackMessage tone="info" className="log-viewer__status">
          {deleteStatus}
        </FeedbackMessage>
      )}
      {copyStatus && (
        <div role={copyStatus === "error" ? "alert" : "status"}>
          <FeedbackMessage tone={copyStatus} className="log-viewer__status">
            {t(copyStatus === "success" ? "logs.path_copied" : "logs.copy_path_failed")}
          </FeedbackMessage>
        </div>
      )}

      {loadState.sessions.phase === "loading" && (
        <div role="status" className="log-viewer__status">
          {t("logs.loading")}
        </div>
      )}
      {presentation.showEmpty && (
        <EmptyState
          icon={<FileText size={32} />}
          title={t("logs.no_logs")}
          className="log-viewer__empty"
        />
      )}
      {presentation.showTable && (
        <table className="log-table">
          <thead>
            <tr>
              <th>{t("logs.type")}</th>
              <th>{t("logs.mode")}</th>
              <th>{t("logs.target")}</th>
              <th>{t("logs.started_at")}</th>
              <th>{t("logs.file")}</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr
                key={`${s.session_id}-${s.log_mode}-${s.started_at}-${s.file_path}`}
                className="log-table__row"
                tabIndex={0}
                aria-haspopup="menu"
                aria-keyshortcuts="Shift+F10 ContextMenu"
                onContextMenu={(event) => {
                  event.preventDefault();
                  setContextMenu({
                    row: event.currentTarget,
                    filePath: s.file_path,
                    x: event.clientX,
                    y: event.clientY,
                  });
                }}
                onKeyDown={(event) => {
                  if (event.key !== "ContextMenu" && !(event.shiftKey && event.key === "F10"))
                    return;
                  event.preventDefault();
                  event.stopPropagation();
                  const { left, bottom } = event.currentTarget.getBoundingClientRect();
                  setContextMenu({
                    row: event.currentTarget,
                    filePath: s.file_path,
                    x: left,
                    y: bottom,
                  });
                }}
              >
                <td>
                  <span className={`log-table__type log-table__type--${s.connection_type}`}>
                    {s.connection_type}
                  </span>
                </td>
                <td>{t(`logs.mode_${s.log_mode}`)}</td>
                <td>{s.target}</td>
                <td>
                  {new Date(s.started_at).toLocaleString(
                    i18n.language === "ja" ? "ja-JP" : "en-US"
                  )}
                </td>
                <td className="log-table__path" title={s.file_path}>
                  {s.file_path.split(/[\\/]/).pop()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {contextMenu &&
        presentation.showTable &&
        createPortal(
          <div
            className="log-viewer__context-menu"
            ref={contextMenuRef}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget)) setContextMenu(null);
            }}
          >
            <PopoverMenu
              items={[
                {
                  key: "copy-path",
                  label: t("logs.copy_path"),
                  action: () => void copyPath(contextMenu.filePath),
                },
              ]}
              autoFocus
              ariaLabelledBy={headingId}
              onClose={dismissContextMenu}
              onAction={(action) => {
                dismissContextMenu();
                action();
              }}
            />
          </div>,
          document.body
        )}
    </div>
  );
}
