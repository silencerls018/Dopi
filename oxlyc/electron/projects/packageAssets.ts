import { promises as fs } from 'node:fs'
import path from 'node:path'
import { stableAssetId } from '../assets/assetPaths'
import { mediaKindFromExtension } from '../assets/mediaTypes'
import { checkedPackagePath, type PackageAsset } from './projectArchive'

export type Fields = Record<string, unknown>
export function fields(value: unknown): Fields {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Fields : {}
}

function missing(error: unknown) {
  return (error as NodeJS.ErrnoException).code === 'ENOENT'
}

export async function readPackageJson(root: string, relative: string, optional = false): Promise<Fields | undefined> {
  try {
    const file = await checkedPackagePath(root, relative)
    if (!(await fs.lstat(file)).isFile()) throw new Error('Invalid project file')
    return fields(JSON.parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, '')))
  } catch (error) {
    if (missing(error) || (optional && error instanceof SyntaxError)) return undefined
    throw error
  }
}

const hidden = (part: string) => !part || part.startsWith('.') || /^(node_modules|__MACOSX|\$RECYCLE\.BIN)$/i.test(part)
const roots = new Set(['assets', '素材', '成果'])
function eligible(relative: string) {
  const parts = relative.split('/')
  if (parts.some(hidden) || /[\\:]/.test(relative)) return false
  const ext = path.posix.extname(relative)
  return !!ext && (!!mediaKindFromExtension(ext) || /^\.(bin|mkv|tif|heif|m4b|srt|vtt|gltf|obj|fbx)$/i.test(ext))
}

export type CatalogItem = PackageAsset & { key: string; meta: Fields }

// Only rebuild fields needed for library classification and resolving managed media.
// Original sidecars can contain signed provider URLs, browser history and raw requests.
function publicMetadata(meta: Fields, key: string | undefined) {
  const clean: Fields = {}
  if (key) clean.mediaKey = key
  for (const field of ['width', 'height', 'durationSeconds', 'duration']) {
    if (typeof meta[field] === 'number') clean[field] = meta[field]
  }
  for (const field of ['visualTag', 'kind', 'mediaType', 'ownerNodeId']) {
    const value = meta[field]
    if (typeof value === 'string' && /^[a-z0-9_-]{1,120}$/i.test(value)) clean[field] = value
  }
  return clean
}

export async function packageCatalog(root: string, id: string, requested: Set<string>) {
  const files = new Map<string, CatalogItem>()
  const byKey = new Map<string, CatalogItem>()
  const byId = new Map<string, CatalogItem>()

  async function add(relative: string, hasSidecar = true) {
    if (files.has(relative) || !eligible(relative)) return
    let stat
    try { stat = await fs.lstat(await checkedPackagePath(root, relative)) }
    catch (error) { if (missing(error)) return; throw error }
    if (!stat.isFile()) return
    const meta = hasSidecar ? await readPackageJson(root, relative + '.meta', true) ?? {} : {}
    // JSON is also used for settings. Include it only as an explicit asset.
    if (/\.json$/i.test(relative) && !meta.kind && !meta.mediaKey && !requested.has(relative)) return
    if (/^project\.json$/i.test(relative)) return
    const mediaKey = typeof meta.mediaKey === 'string' && (/^\.oxlyc\/media\/[^/\\:]+$/i.test(meta.mediaKey)
      || eligible(meta.mediaKey)) ? meta.mediaKey : undefined
    const key = mediaKey ?? relative
    const item = { relative, size: stat.size, mtimeMs: stat.mtimeMs, key, meta: publicMetadata(meta, mediaKey) }
    if (byKey.has(key)) throw new Error('素材索引冲突：' + relative)
    files.set(relative, item)
    byKey.set(key, item)
    byId.set(stableAssetId(id, key), item)
  }

  async function scan(dir: string) {
    const folder = await checkedPackagePath(root, dir)
    const entries = await fs.readdir(folder, { withFileTypes: true })
    if (entries.some(entry => entry.name === '.oxlyc' && entry.isDirectory())) return
    const names = new Set(entries.map(entry => entry.name))
    const pending: Promise<void>[] = []
    for (const entry of entries) {
      if (!entry.isFile() || hidden(entry.name) || entry.name.endsWith('.meta')) continue
      pending.push(add(dir + '/' + entry.name, names.has(entry.name + '.meta')))
      if (pending.length === 8) await Promise.all(pending.splice(0))
    }
    await Promise.all(pending)
    for (const entry of entries) {
      if (entry.isDirectory() && !hidden(entry.name)) await scan(dir + '/' + entry.name)
    }
  }

  // A workspace may be the Desktop. Never walk arbitrary siblings named by
  // a canvas. Older scene folders are explicitly marked by ensureSceneFolder.
  for (const dir of await fs.readdir(root, { withFileTypes: true })) {
    if (!dir.isDirectory() || hidden(dir.name)) continue
    if (roots.has(dir.name)) await scan(dir.name)
    else {
      const marker = await fs.lstat(path.join(root, dir.name, '.oxlyc-scene.json')).catch(error => {
        if (!missing(error) && error.code !== 'EACCES' && error.code !== 'EPERM') throw error
      })
      if (marker?.isFile()) await scan(dir.name)
    }
  }
  // Files dragged directly from the workspace need not be in the asset library.
  for (const relative of requested) {
    if (!byKey.has(relative) && !roots.has(relative.split('/')[0])) await add(relative)
  }
  return { files, byId, lookup: (key: string) => byKey.get(key) ?? files.get(key) }
}
