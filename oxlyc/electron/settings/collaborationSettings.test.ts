import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ipcMain, type IpcMainInvokeEvent } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerCollaborationSettingsIpc } from "./collaborationSettingsIpc";

import {
  collaborationSettingsPath,
  patchCollaborationSettings,
  readCollaborationSettings,
  readEditableCollaborationSettings,
  writeCollaborationSettings,
} from "./collaborationSettings";

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-collaboration-settings-"));
  process.env.OXLYC_SETTINGS_DIR = root;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.OXLYC_SETTINGS_DIR;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("collaboration settings", () => {
  it("defaults A2A to off", () => {
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: false, sessionSearchEnabled: false });
  });

  it("persists only an explicit boolean true", () => {
    expect(writeCollaborationSettings({ a2aEnabled: true, sessionSearchEnabled: true })).toEqual({
      a2aEnabled: true,
      sessionSearchEnabled: true,
    });
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: true, sessionSearchEnabled: true });
    expect(writeCollaborationSettings({ a2aEnabled: "true", sessionSearchEnabled: "true" })).toEqual({
      a2aEnabled: false,
      sessionSearchEnabled: false,
    });
  });

  it("does not create a file or request a runtime restart for a no-op", () => {
    const settings = readEditableCollaborationSettings();
    expect(settings).toEqual({ a2aEnabled: false, sessionSearchEnabled: false });
    expect(patchCollaborationSettings({ a2aEnabled: false })).toEqual({ settings, changed: false });
    expect(fs.existsSync(collaborationSettingsPath())).toBe(false);
  });

  it("notifies the runtime via IPC only for a persisted change and never grants legacy access", async () => {
    const handle = vi.spyOn(ipcMain, "handle");
    const onChanged = vi.fn();
    registerCollaborationSettingsIpc({ onChanged });
    const set = handle.mock.calls.find(([channel]) => channel === "oxlyc:settings:collaboration-set")![1];
    const event = {} as IpcMainInvokeEvent;
    const updated = { a2aEnabled: true, sessionSearchEnabled: false };
    await expect(set(event, { a2aEnabled: true })).resolves.toEqual(updated);
    await expect(set(event, { a2aEnabled: true })).resolves.toEqual(updated);
    await expect(set(event, { sessionSearchEnabled: true })).rejects.toThrow();
    expect(onChanged).toHaveBeenCalledExactlyOnceWith(updated);
  });

  it("keeps legacy permission and unrelated fields when editing A2A, then permits only revocation", () => {
    const file = collaborationSettingsPath();
    fs.writeFileSync(file, JSON.stringify({ sessionSearchEnabled: true, other: "preserve" }));
    expect(readEditableCollaborationSettings()).toEqual({ a2aEnabled: false, sessionSearchEnabled: true });
    const settings = { a2aEnabled: true, sessionSearchEnabled: true };
    expect(patchCollaborationSettings({ a2aEnabled: true })).toEqual({ settings, changed: true });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({ ...settings, other: "preserve" });
    expect(patchCollaborationSettings({ sessionSearchEnabled: false }).changed).toBe(true);
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: true, sessionSearchEnabled: false });
    expect(() => patchCollaborationSettings({ sessionSearchEnabled: true })).toThrow();
    expect(readEditableCollaborationSettings()).toEqual({ a2aEnabled: true, sessionSearchEnabled: false });
  });

  it("merges against the latest file and rejects malformed, mixed or stale full-form updates", () => {
    writeCollaborationSettings({ a2aEnabled: false, sessionSearchEnabled: true });
    const stale = readEditableCollaborationSettings();
    patchCollaborationSettings({ sessionSearchEnabled: false });
    expect(patchCollaborationSettings({ a2aEnabled: true }).settings.sessionSearchEnabled).toBe(false);
    for (const payload of [null, [], {}, stale, { extra: true }, { a2aEnabled: "false" }, { a2aEnabled: false, sessionSearchEnabled: false }]) {
      expect(() => patchCollaborationSettings(payload)).toThrow();
    }
    expect(readEditableCollaborationSettings()).toEqual({ a2aEnabled: true, sessionSearchEnabled: false });
  });

  it.each(["{", "null", "[]", '{"sessionSearchEnabled":"true"}'])("fails closed without overwriting a damaged settings file (%s)", (raw) => {
    const file = collaborationSettingsPath();
    fs.writeFileSync(file, raw);
    expect(() => readEditableCollaborationSettings()).toThrow();
    expect(() => patchCollaborationSettings({ a2aEnabled: true })).toThrow();
    expect(fs.readFileSync(file, "utf8")).toBe(raw);
    expect(readCollaborationSettings()).toEqual({ a2aEnabled: false, sessionSearchEnabled: false });
  });
});
