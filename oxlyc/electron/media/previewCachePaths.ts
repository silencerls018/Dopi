import path from 'node:path'
import crypto from 'node:crypto'
import { readJsonFile, writeJsonFileAtomic } from '../jsonFile'
import { getSettingsRoot } from '../settings/settingsRoot'
import { projectDirById } from '../projects/repository'
import type { PreviewCacheSettings } from './previewCacheContract'

const served = new Map<string, string>()
export function relocateProjectPreviews(previousRoot: string, root: string): void {
  for (const [token, file] of served) {
    const relative = path.relative(previousRoot, file)
    if (relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) {
      served.set(token, path.join(root, relative))
    }
  }
}
export function readPreviewSettings(): PreviewCacheSettings {
  let value: Partial<PreviewCacheSettings> | null = null
  try { value = readJsonFile(path.join(getSettingsRoot(), 'preview-cache.json')) as Partial<PreviewCacheSettings> | null } catch { /* First launch or invalid settings: use defaults. */ }
  return { directory: typeof value?.directory === 'string' && path.isAbsolute(value.directory) ? value.directory : null, retainOnDisable: value?.retainOnDisable !== false }
}
export function writePreviewSettings(value: PreviewCacheSettings): void {
  writeJsonFileAtomic(path.join(getSettingsRoot(), 'preview-cache.json'), value)
}
export function previewDirectory(projectId: string): string {
  const project = projectDirById(projectId)
  if (!project) throw new Error('Project not found')
  const root = readPreviewSettings().directory
  return root
    ? path.join(root, 'oxlyc-preview-cache', crypto.createHash('sha256').update(projectId).digest('hex').slice(0, 16))
    : path.join(project, '.oxlyc', 'cache', 'previews')
}
export function servePreview(file: string): string {
  const token = crypto.createHash('sha256').update(file).digest('hex')
  served.set(token, file)
  return `oxlyc-local://preview/${token}`
}
export function previewPathFromUrl(raw: string): string | null {
  try {
    const url = new URL(raw)
    return url.protocol === 'oxlyc-local:' && url.hostname === 'preview' ? served.get(url.pathname.slice(1)) || null : null
  } catch { return null }
}
