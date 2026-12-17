import { app } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { getSettingsRoot } from '../../settings/settingsRoot'
import { readJsonFile, writeJsonFileAtomic } from '../../jsonFile'

export const audioModelFolder = (parent: string) => path.join(parent, 'Dopi', 'models', 'audio')
const preference = () => path.join(getSettingsRoot(), 'audio-model-location.json')

// Only the regular Windows profile should use LocalAppData. Tests, portable
// installations and separate user profiles must not write to a shared profile.
export function defaultAudioRoot(settings: string, roaming: string, local: string | undefined, platform: string) {
  if (platform === 'win32' && local && path.isAbsolute(local)
    && path.relative(path.join(roaming, 'oxlyc'), settings) === '') return audioModelFolder(local)
  return path.join(settings, 'models', 'audio')
}

export function audioLocation() {
  const settings = getSettingsRoot()
  const standard = defaultAudioRoot(settings, app?.getPath('appData') || settings, process.env.LOCALAPPDATA, process.platform)
  const legacy = path.join(settings, 'audio-models')
  let root = standard
  if (fs.existsSync(preference())) {
    const value = readJsonFile(preference()) as { parent: unknown }
    if (value.parent !== null) {
      if (typeof value.parent !== 'string' || !path.isAbsolute(value.parent)) throw new Error('模型保存位置无效。')
      root = audioModelFolder(value.parent)
    }
  } else if (fs.existsSync(legacy) && fs.readdirSync(legacy).some(name => /-[a-f0-9]{12}$/.test(name))) {
    // Preserve working offline installations. Changing location is an explicit user action.
    root = legacy
  }
  return { root, standard, legacy: root === legacy, custom: root !== standard }
}

export function saveAudioLocation(parent: string | null) {
  writeJsonFileAtomic(preference(), { parent })
}

export async function checkFolder(folder: string) {
  const stat = await fs.promises.lstat(folder).catch(error => {
    if (error.code !== 'ENOENT') throw error
  })
  if (stat && !stat.isDirectory()) throw new Error('模型目录无效，请更换保存位置。')
}
