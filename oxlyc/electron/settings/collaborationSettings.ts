import path from "node:path";

import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { getSettingsRoot } from "./settingsRoot";

export type CollaborationSettings = {
  a2aEnabled: boolean;
  /** 保存始终开启；本开关只控制角色能否主动检索已保存的历史会话。 */
  sessionSearchEnabled: boolean;
};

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
