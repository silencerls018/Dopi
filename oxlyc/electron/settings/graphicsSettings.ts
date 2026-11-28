import path from "node:path";

import { readJsonFile, writeJsonFileAtomic } from "../jsonFile";
import { getSettingsRoot } from "./settingsRoot";

export type GraphicsSettings = { hardwareAccelerationEnabled: boolean };

export function graphicsSettingsPath(): string {
  return path.join(getSettingsRoot(), "graphics.json");
}

export function normalizeGraphicsSettings(value: unknown): GraphicsSettings {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  if (typeof input.hardwareAccelerationEnabled === "boolean") {
    return { hardwareAccelerationEnabled: input.hardwareAccelerationEnabled };
  }
  // The previous switch only selected a GPU. Carry an explicit "off" choice
  // into the replacement switch so existing users do not regain the stutter.
  if (typeof input.preferDiscreteGpu === "boolean") {
    return { hardwareAccelerationEnabled: input.preferDiscreteGpu };
  }
  return { hardwareAccelerationEnabled: true };
}

export function readGraphicsSettings(): GraphicsSettings {
  try {
    return normalizeGraphicsSettings(readJsonFile(graphicsSettingsPath()));
  } catch {
    return { hardwareAccelerationEnabled: true };
  }
}

export function writeGraphicsSettings(value: unknown): GraphicsSettings {
  const settings = normalizeGraphicsSettings(value);
  writeJsonFileAtomic(graphicsSettingsPath(), settings);
  return settings;
}
