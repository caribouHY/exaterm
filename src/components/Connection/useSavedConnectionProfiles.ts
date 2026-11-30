import { invoke } from "@tauri-apps/api/core";
import { useCallback, useRef } from "react";
import type { AppConfig, SavedConnection } from "../../types";
import { getConnectionErrorMessage } from "./connectionProfileUtils";

interface UseSavedConnectionProfilesParams {
  setConfig: (config: AppConfig) => void;
  setError: (value: string) => void;
  t: (key: string) => string;
}

export const useSavedConnectionProfiles = ({
  setConfig,
  setError,
  t,
}: UseSavedConnectionProfilesParams) => {
  const editVersions = useRef(new Map<SavedConnection["connection_type"], number>());
  const markEditingTargetChanged = useCallback(
    (connectionType: SavedConnection["connection_type"]) => {
      editVersions.current.set(connectionType, (editVersions.current.get(connectionType) ?? 0) + 1);
    },
    []
  );
  const saveProfile = async (
    selectedProfileId: string,
    createProfile: () => SavedConnection,
    onSaved: (profile: SavedConnection) => void,
    reportError = setError
  ) => {
    reportError("");
    try {
      const nextProfile = createProfile();
      if (Number.isNaN(nextProfile.port)) {
        throw new Error(t("connection.error"));
      }
      if (!nextProfile.id) {
        throw new Error(t("connection.profile_name_required"));
      }
      if (nextProfile.connection_type === "ssh" && nextProfile.jump_profile_id === nextProfile.id) {
        throw new Error(t("connection.jump_profile_self"));
      }

      const connectionType = nextProfile.connection_type;
      const version = editVersions.current.get(connectionType) ?? 0;

      const savedConfig = await invoke<AppConfig>("config_saved_connection_upsert", {
        previousId: selectedProfileId || null,
        profile: nextProfile,
      });
      setConfig(savedConfig);
      // A save still belongs in the list after the form has moved to another editing target.
      if ((editVersions.current.get(connectionType) ?? 0) === version) {
        if (nextProfile.id !== selectedProfileId) markEditingTargetChanged(connectionType);
        onSaved(nextProfile);
      }
    } catch (caught: unknown) {
      reportError(getConnectionErrorMessage(caught, t, t("connection.error")));
    }
  };

  return { saveProfile, markEditingTargetChanged };
};
