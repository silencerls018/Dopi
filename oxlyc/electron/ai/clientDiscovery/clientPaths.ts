import path from 'node:path'
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { WINDOWS_CLIENT_FILE_NAMES, type WindowsPathClient } from '../../shared/nativeCanvas'
import { localWindowsPath } from './windowsClients'

type PathSetting = Exclude<WindowsPathClient, 'qoder' | 'workbuddy'>

function settingsFile(client: PathSetting) {
  return path.join(getSettingsRoot(), 'client-paths', client + '.json')
}

export function isClientFilename(client: WindowsPathClient, file: string): boolean {
  return localWindowsPath(file) && WINDOWS_CLIENT_FILE_NAMES[client].some(
    name => name.toLowerCase() === path.win32.basename(file).toLowerCase())
}

/** Independent of project roots, user profiles and the last automatically detected path. */
export function readClientPath(client: PathSetting): string {
  try {
    const data = readJsonFile(settingsFile(client)) as { executablePath?: unknown }
    const file = data.executablePath
    return typeof file === 'string' && isClientFilename(client, file) ? file : ''
  } catch { return '' }
}

export function writeClientPath(client: PathSetting, file: string): void {
  if (file && !isClientFilename(client, file)) throw new Error('请选择有效的客户端程序。')
  writeJsonFileAtomic(settingsFile(client), { executablePath: file })
}
