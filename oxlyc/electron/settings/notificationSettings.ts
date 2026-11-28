import fs from "node:fs";
import path from "node:path";
import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { DEFAULT_NOTIFICATION_SETTINGS, normalizeNotificationSettings, type NotificationSettings } from "./notificationSettingsContract";
import { getSettingsRoot } from "./settingsRoot";

export function notificationSettingsPath(): string {
  return path.join(getSettingsRoot(), "notifications.json");
}

function legacySettingsPath(): string {
  return path.join(getSettingsRoot(), "automation-policy.json");
}

function removeLegacySettings(): void {
  try {
    fs.unlinkSync(legacySettingsPath());
  } catch {
    // Missing or temporarily locked: retry on the next read, after durable migration.
  }
}

export function readNotificationSettings(): NotificationSettings {
  try {
    const settings = normalizeNotificationSettings(readJsonFile(notificationSettingsPath()));
    removeLegacySettings();
    return settings;
  } catch {
    // Only the notification switches had runtime consumers in the old policy file.
  }
  let migrated: NotificationSettings;
  try {
    migrated = normalizeNotificationSettings(readJsonFile(legacySettingsPath()));
  } catch {
    return { ...DEFAULT_NOTIFICATION_SETTINGS };
  }
  try {
    writeJsonFileAtomic(notificationSettingsPath(), migrated);
    removeLegacySettings();
  } catch {
    // Preserve the original file and its effective preferences if writing fails.
  }
  return migrated;
}

export function writeNotificationSettings(value: unknown): NotificationSettings {
  const settings = normalizeNotificationSettings(value);
  writeJsonFileAtomic(notificationSettingsPath(), settings);
  removeLegacySettings();
  return settings;
}
