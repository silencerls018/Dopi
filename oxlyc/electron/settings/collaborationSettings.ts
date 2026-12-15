import path from "node:path";

import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { getSettingsRoot } from "./settingsRoot";

export type CollaborationSettings = {
  a2aEnabled: boolean;
  /** Legacy role permission only. It never governs chat storage or manual browsing. */
  sessionSearchEnabled: boolean;
};

export type CollaborationSettingsPatch =
  | { a2aEnabled: boolean; sessionSearchEnabled?: never }
  | { sessionSearchEnabled: false; a2aEnabled?: never };

export const DEFAULT_COLLABORATION_SETTINGS: CollaborationSettings = {
  a2aEnabled: false,
  sessionSearchEnabled: false,
};

export function collaborationSettingsPath(): string {
  return path.join(getSettingsRoot(), "collaboration.json");
}

export function normalizeCollaborationSettings(value: unknown): CollaborationSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    a2aEnabled: input.a2aEnabled === true,
    sessionSearchEnabled: input.sessionSearchEnabled === true,
  };
}

export function readCollaborationSettings(): CollaborationSettings {
  try {
    return normalizeCollaborationSettings(readJsonFile(collaborationSettingsPath()));
  } catch {
    return { ...DEFAULT_COLLABORATION_SETTINGS };
  }
}

export function writeCollaborationSettings(value: unknown): CollaborationSettings {
  const next = normalizeCollaborationSettings(value);
  writeJsonFileAtomic(collaborationSettingsPath(), next);
  return next;
}

// Background role provisioning can use safe defaults, but the editor must not
// mistake a failed read for a fresh install and overwrite the user's choices.
function readEditableRecord(): Record<string, unknown> {
  let value: unknown;
  try {
    value = readJsonFile(collaborationSettingsPath());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid collaboration settings");
  }
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_COLLABORATION_SETTINGS)) {
    if (Object.hasOwn(record, key) && typeof record[key] !== "boolean") {
      throw new Error("Invalid collaboration setting: " + key);
    }
  }
  return record;
}

export function readEditableCollaborationSettings(): CollaborationSettings {
  return normalizeCollaborationSettings(readEditableRecord());
}

/** Only the changed field crosses IPC. Older search permissions may be revoked, never granted. */
export function patchCollaborationSettings(payload: unknown): { settings: CollaborationSettings; changed: boolean } {
  if (!payload || typeof payload !== "object" || Array.isArray(payload) || Object.keys(payload).length !== 1) {
    throw new TypeError("Expected one collaboration setting");
  }
  const [key, value] = Object.entries(payload)[0];
  if (!(key === "a2aEnabled" && typeof value === "boolean") && !(key === "sessionSearchEnabled" && value === false)) {
    throw new TypeError("Invalid collaboration settings update");
  }
  const record = readEditableRecord();
  const settings = normalizeCollaborationSettings(record);
  if (settings[key] === value) return { settings, changed: false };
  const next = { ...record, [key]: value };
  writeJsonFileAtomic(collaborationSettingsPath(), next);
  return { settings: normalizeCollaborationSettings(next), changed: true };
}
