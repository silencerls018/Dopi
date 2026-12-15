import { constants } from 'node:fs'
import { copyFile, lstat, readFile, realpath, utimes } from 'node:fs/promises'
import path from 'node:path'
import { parseDocument } from 'yaml'
import { hermesRoot } from '../ai/hermes/hermesHome'

const filename = 'models_dev_cache.json'

async function usesPublicCatalog(home: string) {
  const config = path.join(home, 'config.yaml')
  const info = await lstat(config)
  if (!info.isFile() || info.size > 1024 * 1024) return false
  const doc = parseDocument(await readFile(config, 'utf8'))
  const section = doc.get('models_dev')
  return !doc.errors.length && (!section || (doc.hasIn(['models_dev', 'url']) && !doc.getIn(['models_dev', 'url'])))
}

/** Hermes serves even an expired registry immediately while refreshing it in
 * the background. Keep its age and let the project own all later updates. */
export async function seedBotModelCatalog(home: string, profile: string, installation = hermesRoot()): Promise<void> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(profile)) return
  try {
    const target = profile === 'default' ? home : path.join(home, 'profiles', profile)
    const destination = path.join(target, filename)
    if (await lstat(destination).catch(() => undefined)) return
    const source = path.join(installation, filename)
    const info = await lstat(source)
    if (!info.isFile() || info.size < 3 || info.size > 32 * 1024 * 1024) return
    if (path.relative(await realpath(home), await realpath(target)) !== path.relative(home, target)) return
    if (!await usesPublicCatalog(installation) || !await usesPublicCatalog(target)) return
    // Only the public registry, never any account, model selection or project data.
    await copyFile(source, destination, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE)
    await utimes(destination, info.atime, info.mtime)
  } catch {
    // An absent/locked cache or unreadable config leaves native discovery in charge.
  }
}
