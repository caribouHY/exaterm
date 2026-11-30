import { describe, expect, it } from "vitest";
import {
  validateSerialConnectionForm,
  validateSshConnectionForm,
  validateTelnetConnectionForm,
  type ConnectionFormValidationState,
} from "./connectionFormValidation";
import {
  editValidationField,
  emptyValidationFeedback,
  leaveValidationField,
  visibleValidationErrors,
} from "./connectionValidationFeedback";

const sshDefaults = {
  host: "",
  port: "22",
  username: "",
  authMethod: "auto" as const,
  privateKeyPath: "",
};

describe("connection validation feedback", () => {
  it("keeps early errors hidden, then shows only the edited field after leaving it", () => {
    const initial = emptyValidationFeedback<keyof ConnectionFormValidationState["ssh"]["errors"]>();
    const { isValid, errors } = validateSshConnectionForm(sshDefaults);
    expect(isValid).toBe(false);
    expect(visibleValidationErrors(errors, initial)).toEqual({});
    expect(leaveValidationField(initial, "host")).toBe(initial);

    const edited = editValidationField(initial, "host");
    expect(visibleValidationErrors(errors, edited)).toEqual({});

    const left = leaveValidationField(edited, "host");
    expect(visibleValidationErrors(errors, left)).toEqual({ host: "required" });
    const repaired = validateSshConnectionForm({ ...sshDefaults, host: "example.invalid" });
    expect(visibleValidationErrors(repaired.errors, left)).toEqual({});
  });

  it("reveals the current errors after submit, including a newly required private key", () => {
    const { errors } = validateSshConnectionForm({ ...sshDefaults, authMethod: "public_key" });
    const initial = emptyValidationFeedback<keyof typeof errors>();
    expect(visibleValidationErrors(errors, initial)).toEqual({});
    expect(visibleValidationErrors(errors, { ...initial, attempted: true })).toEqual({
      host: "required",
      username: "required",
      privateKeyPath: "required",
    });
  });

  it("uses the current port errors for Telnet and Serial", () => {
    const telnet = validateTelnetConnectionForm({ host: "example.invalid", port: "65536" });
    const telnetFeedback = emptyValidationFeedback<keyof typeof telnet.errors>();
    expect(visibleValidationErrors(telnet.errors, telnetFeedback)).toEqual({});
    expect(visibleValidationErrors(telnet.errors, { ...telnetFeedback, attempted: true })).toEqual({
      port: "port_range",
    });

    const ports = [{ name: "COM2", port_type: "Unknown" }];
    const serial = validateSerialConnectionForm({ selectedPort: "COM1", ports });
    const serialFeedback = emptyValidationFeedback<keyof typeof serial.errors>();
    const edited = editValidationField(serialFeedback, "selectedPort");
    expect(visibleValidationErrors(serial.errors, edited)).toEqual({});
    const left = leaveValidationField(edited, "selectedPort");
    expect(visibleValidationErrors(serial.errors, left)).toEqual({
      selectedPort: "serial_port_required",
    });
    const unavailable = validateSerialConnectionForm({ selectedPort: "", ports: [] });
    expect(unavailable.isValid).toBe(false);
    expect(visibleValidationErrors(unavailable.errors, left)).toEqual({});
  });
});
