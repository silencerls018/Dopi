import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as jsonFile from "../jsonFile";
import { notificationSettingsPath, readNotificationSettings, writeNotificationSettings } from "./notificationSettings";
import { DEFAULT_NOTIFICATION_SETTINGS, normalizeNotificationSettings } from "./notificationSettingsContract";

let root = "";
const previousSettingsRoot = process.env.OXLYC_SETTINGS_DIR;
const legacyPath = () => path.join(root, "automation-policy.json");
const oldSettings = { schemaVersion: 1, mode: "guided", trustedHosts: ["codex"], minimizeUploads: false, systemNotifications: false, notificationSound: false };

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "oxlyc-notification-settings-"));
  process.env.OXLYC_SETTINGS_DIR = root;
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
  if (previousSettingsRoot === undefined) delete process.env.OXLYC_SETTINGS_DIR;
  else process.env.OXLYC_SETTINGS_DIR = previousSettingsRoot;
});

describe("notification settings", () => {
  it("uses defaults for missing or corrupt files without overwriting unreadable data", () => {
    expect(readNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    fs.writeFileSync(notificationSettingsPath(), "{broken");
    fs.writeFileSync(legacyPath(), "{old-broken");
    expect(readNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(fs.readFileSync(legacyPath(), "utf8")).toBe("{old-broken");
  });

  it("accepts only the two working boolean preferences", () => {
    expect(normalizeNotificationSettings(oldSettings)).toEqual({ systemNotifications: false, notificationSound: false });
    expect(normalizeNotificationSettings({ systemNotifications: "false", notificationSound: 0 })).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(normalizeNotificationSettings(null)).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
  });

  it("migrates muted preferences durably before removing obsolete settings and leaves other data intact", () => {
    fs.writeFileSync(legacyPath(), JSON.stringify(oldSettings));
    const unrelated = path.join(root, "collaboration.json");
    fs.writeFileSync(unrelated, '{"sessionSearchEnabled":true}');
    const migrated = readNotificationSettings();
    expect(migrated).toEqual({ systemNotifications: false, notificationSound: false });
    expect(JSON.parse(fs.readFileSync(notificationSettingsPath(), "utf8"))).toEqual(migrated);
    expect(fs.existsSync(legacyPath())).toBe(false);
    expect(fs.readFileSync(unrelated, "utf8")).toBe('{"sessionSearchEnabled":true}');
    expect(readNotificationSettings()).toEqual(migrated);
  });

  it("prefers current settings over a leftover legacy file", () => {
    fs.writeFileSync(legacyPath(), JSON.stringify(oldSettings));
    fs.writeFileSync(notificationSettingsPath(), JSON.stringify(DEFAULT_NOTIFICATION_SETTINGS));
    expect(readNotificationSettings()).toEqual(DEFAULT_NOTIFICATION_SETTINGS);
    expect(fs.existsSync(legacyPath())).toBe(false);
  });

  it("keeps the original file and effective preferences if migration cannot be persisted", () => {
    fs.writeFileSync(legacyPath(), JSON.stringify(oldSettings));
    vi.spyOn(jsonFile, "writeJsonFileAtomic").mockImplementation(() => { throw new Error("read-only"); });
    expect(readNotificationSettings()).toEqual({ systemNotifications: false, notificationSound: false });
    expect(JSON.parse(fs.readFileSync(legacyPath(), "utf8"))).toEqual(oldSettings);
    expect(fs.existsSync(notificationSettingsPath())).toBe(false);
  });

  it("retries legacy cleanup after a file lock without losing migrated preferences", () => {
    fs.writeFileSync(legacyPath(), JSON.stringify(oldSettings));
    const unlink = vi.spyOn(fs, "unlinkSync").mockImplementationOnce(() => { throw new Error("locked"); });
    expect(readNotificationSettings()).toEqual({ systemNotifications: false, notificationSound: false });
    expect(fs.existsSync(legacyPath())).toBe(true);
    unlink.mockRestore();
    expect(readNotificationSettings()).toEqual({ systemNotifications: false, notificationSound: false });
    expect(fs.existsSync(legacyPath())).toBe(false);
  });

  it("persists only active preferences and removes legacy fields", () => {
    fs.writeFileSync(legacyPath(), JSON.stringify(oldSettings));
    const written = writeNotificationSettings({ ...oldSettings, notificationSound: true });
    expect(written).toEqual({ systemNotifications: false, notificationSound: true });
    expect(JSON.parse(fs.readFileSync(notificationSettingsPath(), "utf8"))).toEqual(written);
    expect(fs.readdirSync(root)).toEqual(["notifications.json"]);
  });
});
