import os from 'node:os';
import path from 'node:path';

import { readJsonFile, writeJsonFileAtomic } from '../jsonFile';

/** Hermes 共享根上的剧组验收开关（默认开启）。 */
export type CrewAcceptanceSettings = {
  enabled: boolean;
};

/** 设置页用的完整状态：文件值 + env 覆盖后的生效值。 */
export type CrewAcceptanceState = {
  /** 文件中保存的开关（设置 UI 读写此值） */
  enabled: boolean;
  /** 经 OXLYC_CREW_ACCEPTANCE_ENABLED 覆盖后的实际生效值 */
  effectiveEnabled: boolean;
  /** env 是否覆盖：null 表示未覆盖，true/false 为强制值 */
  envOverride: boolean | null;
};

export const DEFAULT_CREW_ACCEPTANCE_SETTINGS: CrewAcceptanceSettings = {
  enabled: true,
};

/**
 * 解析 crew-acceptance.json 所在的 Hermes 共享根。
 * 不是 Electron userData；若 HERMES_HOME 指向 profiles/<role>，向上收拢到共享根。
 */
export function resolveCrewAcceptanceSharedRoot(env: NodeJS.ProcessEnv = process.env): string {
  let root = env.HERMES_HOME?.trim() || (process.platform === 'win32'
    ? path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'hermes')
    : path.join(os.homedir(), '.hermes'));
  if (path.basename(path.dirname(root)) === 'profiles') {
    root = path.dirname(path.dirname(root));
  }
  return root;
}

export function crewAcceptanceSettingsPath(env: NodeJS.ProcessEnv = process.env): string {
  return path.join(resolveCrewAcceptanceSharedRoot(env), 'crew-acceptance.json');
}

/** env 覆盖：'0' → false，'1' → true，未设 → null。 */
export function crewAcceptanceEnvOverride(env: NodeJS.ProcessEnv = process.env): boolean | null {
  if (env.OXLYC_CREW_ACCEPTANCE_ENABLED === '0') return false;
  if (env.OXLYC_CREW_ACCEPTANCE_ENABLED === '1') return true;
  return null;
}

export function normalizeCrewAcceptanceSettings(value: unknown): CrewAcceptanceSettings {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  // 与历史 crewAcceptanceEnabled 一致：缺省 / 非 false → 开启
  return { enabled: input.enabled !== false };
}

export function readCrewAcceptanceSettings(env: NodeJS.ProcessEnv = process.env): CrewAcceptanceSettings {
  try {
    return normalizeCrewAcceptanceSettings(readJsonFile(crewAcceptanceSettingsPath(env)));
  } catch {
    return { ...DEFAULT_CREW_ACCEPTANCE_SETTINGS };
  }
}

/** 原子写入 Hermes 共享根 crew-acceptance.json。 */
export function writeCrewAcceptanceSettings(
  value: unknown,
  env: NodeJS.ProcessEnv = process.env,
): CrewAcceptanceSettings {
  const next = normalizeCrewAcceptanceSettings(value);
  writeJsonFileAtomic(crewAcceptanceSettingsPath(env), next);
  return next;
}

export function getCrewAcceptanceState(env: NodeJS.ProcessEnv = process.env): CrewAcceptanceState {
  const stored = readCrewAcceptanceSettings(env);
  const envOverride = crewAcceptanceEnvOverride(env);
  return {
    enabled: stored.enabled,
    effectiveEnabled: envOverride === null ? stored.enabled : envOverride,
    envOverride,
  };
}

/** Local, reversible operator switch. Read on every delivery, never cached. */
export function crewAcceptanceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  const override = crewAcceptanceEnvOverride(env);
  if (override !== null) return override;
  return readCrewAcceptanceSettings(env).enabled;
}
