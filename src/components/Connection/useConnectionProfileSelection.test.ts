import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import type { AppConfig, SavedConnection } from "../../types";
import type { ProfileSelectionState } from "./connectionDialogTypes";
import { useConnectionProfileSelection } from "./useConnectionProfileSelection";
import { useSavedConnectionProfiles } from "./useSavedConnectionProfiles";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("react", () => ({
  useCallback: (callback: unknown) => callback,
  useRef: (value: unknown) => ({ current: value }),
}));

function mount(
  selectedProfileIds: ProfileSelectionState = { ssh: "", telnet: "" },
  selectEditingProfile = vi.fn<(protocol: "ssh" | "telnet", id: string) => void>()
) {
  const shared = () => ({
    setProfileName: vi.fn(),
    setGroup: vi.fn(),
    setHost: vi.fn(),
    setPort: vi.fn(),
    setEncoding: vi.fn(),
    setTerminalMode: vi.fn(),
    setMemo: vi.fn(),
    setExternalControlEnabled: vi.fn(),
  });
  const sshSetters = {
    ...shared(),
    setUsername: vi.fn(),
    setAuthMethod: vi.fn(),
    setPrivateKeyPath: vi.fn(),
    setJumpProfileId: vi.fn(),
  };
  const telnetSetters = shared();
  const params = {
    sshProfiles: [
      {
        id: "router",
        connection_type: "ssh",
        group: "Site A",
        jump_profile_id: "bastion",
        host: "stored.example",
        port: 2222,
        username: "operator",
        auth_method: "public_key",
        private_key_path: "stored-key",
        memo: "stored memo",
        external_control_enabled: false,
      },
      { id: "legacy", connection_type: "ssh", host: "legacy.example" },
    ] as SavedConnection[],
    telnetProfiles: [
      { id: "switch", connection_type: "telnet", group: "Lab", host: "switch.example" },
      { id: "backup", connection_type: "telnet", host: "backup.example" },
    ] as SavedConnection[],
    selectedProfileIds,
    selectEditingProfile,
    sshSetters,
    telnetSetters,
  };
  return {
    ...useConnectionProfileSelection(params),
    sshSetters,
    telnetSetters,
    selectEditingProfile,
  };
}

describe("saved profile group selection", () => {
  it("loads the group with the selected profile and clears it for legacy and manual sources", () => {
    const selection = mount();
    selection.handleSelectSshProfile("router");
    expect(selection.sshSetters.setGroup).toHaveBeenLastCalledWith("Site A");
    expect(selection.sshSetters.setProfileName).toHaveBeenLastCalledWith("router");
    expect(selection.sshSetters.setJumpProfileId).toHaveBeenLastCalledWith("bastion");
    selection.handleSelectSshProfile("legacy");
    expect(selection.sshSetters.setGroup).toHaveBeenLastCalledWith("");
    selection.handleSelectSshProfile("router");
    selection.handleSelectSshProfile("");
    expect(selection.sshSetters.setGroup).toHaveBeenLastCalledWith("");
    expect(selection.telnetSetters.setGroup).not.toHaveBeenCalled();
  });

  it("keeps Telnet group selection and reset separate from SSH", () => {
    const selection = mount();
    selection.handleSelectTelnetProfile("switch");
    expect(selection.telnetSetters.setGroup).toHaveBeenLastCalledWith("Lab");
    selection.resetTelnetProfileFields();
    expect(selection.telnetSetters.setGroup).toHaveBeenLastCalledWith("");
    expect(selection.sshSetters.setGroup).not.toHaveBeenCalled();
  });
});

describe("saved profile copy selection", () => {
  it("loads the saved SSH snapshot and clears only the copied profile identity", () => {
    const selection = mount({ ssh: "router", telnet: "switch" });
    selection.sshSetters.setHost("unsaved.example");
    expect(selection.copySshProfile("router copy")).toBe(true);
    expect(selection.sshSetters.setProfileName).toHaveBeenLastCalledWith("router copy");
    expect(selection.sshSetters.setHost).toHaveBeenLastCalledWith("stored.example");
    expect(selection.sshSetters.setPort).toHaveBeenLastCalledWith("2222");
    expect(selection.sshSetters.setUsername).toHaveBeenLastCalledWith("operator");
    expect(selection.sshSetters.setAuthMethod).toHaveBeenLastCalledWith("public_key");
    expect(selection.sshSetters.setPrivateKeyPath).toHaveBeenLastCalledWith("stored-key");
    expect(selection.sshSetters.setJumpProfileId).toHaveBeenLastCalledWith("bastion");
    expect(selection.sshSetters.setGroup).toHaveBeenLastCalledWith("Site A");
    expect(selection.sshSetters.setMemo).toHaveBeenLastCalledWith("stored memo");
    expect(selection.sshSetters.setExternalControlEnabled).toHaveBeenLastCalledWith(false);
    expect(selection.selectEditingProfile).toHaveBeenCalledExactlyOnceWith("ssh", "");
    expect(selection.telnetSetters.setProfileName).not.toHaveBeenCalled();
  });

  it("creates a Telnet draft without changing the SSH selection", () => {
    const selection = mount({ ssh: "router", telnet: "switch" });
    expect(selection.copyTelnetProfile("switch copy")).toBe(true);
    expect(selection.telnetSetters.setProfileName).toHaveBeenLastCalledWith("switch copy");
    expect(selection.telnetSetters.setGroup).toHaveBeenLastCalledWith("Lab");
    expect(selection.selectEditingProfile).toHaveBeenCalledExactlyOnceWith("telnet", "");
    expect(selection.sshSetters.setProfileName).not.toHaveBeenCalled();
  });

  it("does not alter form values when the selected saved source is missing", () => {
    const selection = mount({ ssh: "missing", telnet: "missing" });
    expect(selection.copySshProfile("missing copy")).toBe(false);
    expect(selection.copyTelnetProfile("missing copy")).toBe(false);
    expect(selection.selectEditingProfile).not.toHaveBeenCalled();
    expect(selection.sshSetters.setProfileName).not.toHaveBeenCalled();
    expect(selection.telnetSetters.setProfileName).not.toHaveBeenCalled();
  });
});

describe("switching profiles while saving", () => {
  it.each([
    { protocol: "ssh", firstId: "router", nextId: "legacy", nextHost: "legacy.example" },
    { protocol: "telnet", firstId: "switch", nextId: "backup", nextHost: "backup.example" },
  ] as const)(
    "keeps the newly selected $protocol profile as the update target",
    async ({ protocol, firstId, nextId, nextHost }) => {
      vi.mocked(invoke).mockClear();
      const setConfig = vi.fn();
      const controller = useSavedConnectionProfiles({
        setConfig,
        setError: vi.fn(),
        t: (key) => key,
      });
      let selectedId: string = firstId;
      const selection = mount(
        { ssh: "", telnet: "", [protocol]: firstId },
        vi.fn((connectionType, id) => {
          controller.markEditingTargetChanged(connectionType);
          selectedId = id;
        })
      );
      const [selectProfile, fields] =
        protocol === "ssh"
          ? [selection.handleSelectSshProfile, selection.sshSetters]
          : [selection.handleSelectTelnetProfile, selection.telnetSetters];
      const onSaved = vi.fn((profile: SavedConnection) => {
        selectedId = profile.id;
        fields.setProfileName(profile.id);
      });
      const savedProfile = { id: "renamed", connection_type: protocol, port: 23 };
      const savedConfig = { saved_connections: [savedProfile] } as AppConfig;
      let completeSave: (config: AppConfig) => void = () => {
        throw new Error("Save did not start");
      };
      vi.mocked(invoke).mockReturnValueOnce(
        new Promise<AppConfig>((resolve) => {
          completeSave = resolve;
        })
      );

      const pending = controller.saveProfile(selectedId, () => savedProfile, onSaved);
      selectProfile(nextId);
      completeSave(savedConfig);
      await pending;

      expect(setConfig).toHaveBeenCalledExactlyOnceWith(savedConfig);
      expect(onSaved).not.toHaveBeenCalled();
      expect(selectedId).toBe(nextId);
      expect(fields.setProfileName).toHaveBeenLastCalledWith(nextId);
      expect(fields.setHost).toHaveBeenLastCalledWith(nextHost);

      const nextProfile = { id: nextId, connection_type: protocol, host: nextHost, port: 23 };
      vi.mocked(invoke).mockResolvedValueOnce({ saved_connections: [savedProfile, nextProfile] });
      await controller.saveProfile(selectedId, () => nextProfile, onSaved);
      expect(invoke).toHaveBeenNthCalledWith(2, "config_saved_connection_upsert", {
        previousId: nextId,
        profile: nextProfile,
      });
      expect(onSaved).toHaveBeenCalledExactlyOnceWith(nextProfile);
    }
  );
});
