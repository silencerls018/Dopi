import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from './settingsRoot'

const settingsPath = () => path.join(getSettingsRoot(), 'hermes-account-compatibility.json')
export type NativeTextCompatibility = { enabled: boolean; warnings?: string[] }

/** Explicit opt-in only. Missing or malformed preferences keep compatibility disabled. */
export function readNativeTextCompatibility(): NativeTextCompatibility {
  try {
    const raw = readJsonFile(settingsPath()) as { enabled?: unknown } | null
    return { enabled: raw?.enabled === true }
  } catch { return { enabled: false } }
}
export const isNativeTextBridgeEnabled = () => readNativeTextCompatibility().enabled
export function writeNativeTextCompatibility(enabled: boolean): NativeTextCompatibility {
  if (typeof enabled !== 'boolean') throw new Error('兼容接入开关无效')
  writeJsonFileAtomic(settingsPath(), { enabled })
  return { enabled }
}
export function assertNativeTextCompatibility(): void {
  if (!isNativeTextBridgeEnabled()) throw new Error('Hermes 账号兼容接入未开启。请使用正式 API，或在“模型与服务 → 高级 → Hermes 账号兼容接入”中打开开关。原账号和配置已保留。')
}
