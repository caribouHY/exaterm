import { useCallback } from "react";
import type { Encoding, SavedConnection, SshAuthMethod, TerminalMode } from "../../types";
import { DEFAULT_TERMINAL_MODE, normalizeTerminalMode } from "../../utils/terminalModes";
import type { ProfileSelectionState } from "./connectionDialogTypes";
import { createProfileCopy } from "./connectionProfileCopy";
import {
  normalizeEncoding,
  normalizeProfileExternalControlEnabled,
  normalizeSshAuthMethod,
} from "./connectionProfileUtils";

interface UseConnectionProfileSelectionParams {
  sshProfiles: SavedConnection[];
  telnetProfiles: SavedConnection[];
  selectedProfileIds: ProfileSelectionState;
  selectEditingProfile: (connectionType: "ssh" | "telnet", id: string) => void;
  sshSetters: {
    setProfileName: (value: string) => void;
    setGroup: (value: string) => void;
    setHost: (value: string) => void;
    setPort: (value: string) => void;
    setUsername: (value: string) => void;
    setAuthMethod: (value: SshAuthMethod) => void;
    setPrivateKeyPath: (value: string) => void;
    setJumpProfileId: (value: string) => void;
    setEncoding: (value: Encoding) => void;
    setTerminalMode: (value: TerminalMode) => void;
    setMemo: (value: string) => void;
    setExternalControlEnabled: (value: boolean) => void;
  };
  telnetSetters: {
    setProfileName: (value: string) => void;
    setGroup: (value: string) => void;
    setHost: (value: string) => void;
    setPort: (value: string) => void;
    setEncoding: (value: Encoding) => void;
    setTerminalMode: (value: TerminalMode) => void;
    setMemo: (value: string) => void;
    setExternalControlEnabled: (value: boolean) => void;
  };
}

export const useConnectionProfileSelection = ({
  sshProfiles,
  telnetProfiles,
  selectedProfileIds,
  selectEditingProfile,
  sshSetters,
  telnetSetters,
}: UseConnectionProfileSelectionParams) => {
  const applySshProfileFields = useCallback(
    (profile: SavedConnection, overridePort?: number | null) => {
      sshSetters.setProfileName(profile.id);
      sshSetters.setGroup(profile.group ?? "");
      sshSetters.setHost(profile.host ?? "");
      sshSetters.setPort(String(overridePort ?? profile.port ?? 22));
      sshSetters.setUsername(profile.username ?? "");
      sshSetters.setAuthMethod(normalizeSshAuthMethod(profile.auth_method));
      sshSetters.setPrivateKeyPath(profile.private_key_path ?? "");
      sshSetters.setJumpProfileId(profile.jump_profile_id ?? "");
      sshSetters.setEncoding(normalizeEncoding(profile.encoding));
      sshSetters.setTerminalMode(normalizeTerminalMode(profile.terminal_mode));
      sshSetters.setMemo(profile.memo ?? "");
      sshSetters.setExternalControlEnabled(
        normalizeProfileExternalControlEnabled(profile.external_control_enabled)
      );
    },
    [sshSetters]
  );

  const applyTelnetProfileFields = useCallback(
    (profile: SavedConnection, overridePort?: number | null) => {
      telnetSetters.setProfileName(profile.id);
      telnetSetters.setGroup(profile.group ?? "");
      telnetSetters.setHost(profile.host ?? "");
      telnetSetters.setPort(String(overridePort ?? profile.port ?? 23));
      telnetSetters.setEncoding(normalizeEncoding(profile.encoding));
      telnetSetters.setTerminalMode(normalizeTerminalMode(profile.terminal_mode));
      telnetSetters.setMemo(profile.memo ?? "");
      telnetSetters.setExternalControlEnabled(
        normalizeProfileExternalControlEnabled(profile.external_control_enabled)
      );
    },
    [telnetSetters]
  );

  const applySshProfile = useCallback(
    (profile: SavedConnection, overridePort?: number | null) => {
      selectEditingProfile("ssh", profile.id);
      applySshProfileFields(profile, overridePort);
    },
    [selectEditingProfile, applySshProfileFields]
  );

  const applyTelnetProfile = useCallback(
    (profile: SavedConnection, overridePort?: number | null) => {
      selectEditingProfile("telnet", profile.id);
      applyTelnetProfileFields(profile, overridePort);
    },
    [selectEditingProfile, applyTelnetProfileFields]
  );

  const copySshProfile = (baseName: string): boolean => {
    const source = sshProfiles.find((profile) => profile.id === selectedProfileIds.ssh);
    if (!source) return false;
    applySshProfileFields(createProfileCopy(source, sshProfiles, baseName));
    selectEditingProfile("ssh", "");
    return true;
  };

  const copyTelnetProfile = (baseName: string): boolean => {
    const source = telnetProfiles.find((profile) => profile.id === selectedProfileIds.telnet);
    if (!source) return false;
    applyTelnetProfileFields(createProfileCopy(source, telnetProfiles, baseName));
    selectEditingProfile("telnet", "");
    return true;
  };

  const resetSshProfileFields = useCallback(() => {
    sshSetters.setProfileName("");
    sshSetters.setGroup("");
    sshSetters.setAuthMethod("auto");
    sshSetters.setPrivateKeyPath("");
    sshSetters.setJumpProfileId("");
    sshSetters.setEncoding("utf-8");
    sshSetters.setTerminalMode(DEFAULT_TERMINAL_MODE);
    sshSetters.setMemo("");
    sshSetters.setExternalControlEnabled(true);
  }, [sshSetters]);

  const resetTelnetProfileFields = useCallback(() => {
    telnetSetters.setProfileName("");
    telnetSetters.setGroup("");
    telnetSetters.setEncoding("utf-8");
    telnetSetters.setTerminalMode(DEFAULT_TERMINAL_MODE);
    telnetSetters.setMemo("");
    telnetSetters.setExternalControlEnabled(true);
  }, [telnetSetters]);

  const handleSelectSshProfile = useCallback(
    (id: string) => {
      selectEditingProfile("ssh", id);
      if (!id) {
        resetSshProfileFields();
        return;
      }
      const profile = sshProfiles.find((entry) => entry.id === id);
      if (profile) applySshProfileFields(profile);
    },
    [applySshProfileFields, resetSshProfileFields, selectEditingProfile, sshProfiles]
  );

  const handleSelectTelnetProfile = useCallback(
    (id: string) => {
      selectEditingProfile("telnet", id);
      if (!id) {
        resetTelnetProfileFields();
        return;
      }
      const profile = telnetProfiles.find((entry) => entry.id === id);
      if (profile) applyTelnetProfileFields(profile);
    },
    [applyTelnetProfileFields, resetTelnetProfileFields, selectEditingProfile, telnetProfiles]
  );

  return {
    copySshProfile,
    copyTelnetProfile,
    applySshProfile,
    applyTelnetProfile,
    resetSshProfileFields,
    resetTelnetProfileFields,
    handleSelectSshProfile,
    handleSelectTelnetProfile,
    selectedSshProfileId: selectedProfileIds.ssh,
    selectedTelnetProfileId: selectedProfileIds.telnet,
  };
};
