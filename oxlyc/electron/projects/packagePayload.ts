import { createHash } from 'node:crypto'
import { parseDataUrl } from '../assets/assetBytes'
import { localAssetUrl, extensionFromMime } from '../assets/assetPaths'
import { parseOxlycLocalAssetUrl } from '../shared/oxlycLocalAssetUrl'
import { fields, type CatalogItem, type Fields } from './packageAssets'

const privateFields = /^(raw|providerurl|originalurl|pageurl|absolutePath|rootPath|localPath|filePath|lastKnownRootPath|request|response|headers|env|.*messages|chats?|conversations?|.*chatHistory|bot|bots|logs?|runs|progress|error|downloadError|downloadStatus|taskId|agentRunId|vendorRequestId|sessionId|authorization|credentials?|accounts?|cookies?|password|.*secret|.*apiKey|.*token|constructor|prototype)$/i
const snapshotFields = ['nodes', 'edges', 'groups', 'generationDefaults']
const projectFields = ['workbenchDocument', 'timeline', 'storyboardPlan', 'storyboardPlanCommitted', 'directorPromptArchive']

function references() {
  return { paths: new Set<string>(), ids: new Set<string>(), unavailable: new Set<string>(), embedded: new Map<string, CatalogItem>() }
}

function pick(source: Fields, keys: string[]) {
  return Object.fromEntries(keys.filter(key => Object.hasOwn(source, key)).map(key => [key, source[key]]))
}

function scopedSnapshot(value: unknown, all: boolean) {
  const snapshot = pick(fields(value), snapshotFields)
  if (!Array.isArray(snapshot.nodes)) throw new Error('无法读取画布，请先打开并保存项目')
  if (!all) snapshot.nodes = snapshot.nodes.map(node => {
    const copy = { ...fields(node) }
    delete copy.history
    delete copy.batchResults
    return copy
  })
  return snapshot
}

function cleanPayload(input: Fields, id: string, refs: ReturnType<typeof references>) {
  function local(url: string) {
    const target = parseOxlycLocalAssetUrl(url)
    if (target?.relativePath.startsWith('.oxlyc/cache/')) return ''
    if (!target || target.projectId !== id ||
        (target.relativePath.startsWith('.') && !target.relativePath.startsWith('.oxlyc/media/'))) {
      refs.unavailable.add(url)
      return ''
    }
    refs.paths.add(target.relativePath)
    return localAssetUrl(id, target.relativePath)
  }

  function clean(value: unknown, key = ''): unknown {
    if (typeof value === 'string') {
      if (/^data:(image|audio|video)\//i.test(value)) {
        // Older projects may still carry inline originals. Materialize inside
        // the ZIP only, without running the on-open migration on the sender.
        let item = refs.embedded.get(value)
        if (!item) {
          const { bytes, contentType } = parseDataUrl(value)
          const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 24)
          const relative = 'assets/generated/inline-' + hash + '.' + extensionFromMime(contentType)
          item = { relative, key: relative, embedded: bytes, size: bytes.length, mtimeMs: 0, meta: {} }
          refs.embedded.set(value, item)
        }
        return localAssetUrl(id, item.relative)
      }
      if (value.startsWith('oxlyc-local://asset/') && !/\s/.test(value)) return local(value) || undefined
      if (/^asset-[a-f0-9]{20}$/.test(value)) refs.ids.add(value)
      if (/^(https?:|blob:|file:|oxlyc-local:|[a-z]:[\\/]|\\\\)/i.test(value)
          && /url|src|path|^references$|^poster$|^thumbnail$/i.test(key)) {
        if (!/thumbnail|poster|preview/i.test(key)) refs.unavailable.add(value)
        return undefined
      }
      if (value.includes('oxlyc-local://asset/')) {
        return value.replace(/oxlyc-local:\/\/asset\/[^\s"'<>\\)\]}]+/g, local)
      }
      return value
    }
    if (Array.isArray(value)) return value.map(item => clean(item, key)).filter(item => item !== undefined)
    if (!value || typeof value !== 'object') return value
    const entries: [string, unknown][] = []
    for (const [name, item] of Object.entries(value)) {
      if (privateFields.test(name.replace(/[-_]/g, '')) || name === '__proto__') continue
      const field = name.startsWith('oxlyc-local://asset/') ? local(name) : name
      if (!field || /^https?:\/\//i.test(field)) continue
      const next = clean(item, name)
      if (next !== undefined) entries.push([field, next])
    }
    return Object.fromEntries(entries)
  }
  return clean(input) as Fields
}

/** Follow the same active-id/first-canvas fallback as hydrateProjectCanvases.
 * Categories, including hidden ones, share the document's complete node array.
 * Never reintroduce a stale generationCanvas mirror or another scene's data. */
export function packagePayload(payload: Fields, projectId: string, all: boolean) {
  const canvases = Array.isArray(payload.generationCanvases) ? payload.generationCanvases.map(fields) : []
  const active = canvases.find(canvas => canvas.id === payload.activeGenerationCanvasId) ?? canvases[0]
  const selected = active ? (all ? canvases : [active]) : []
  const entries = selected.map(canvas => ({
    ...pick(canvas, ['id', 'name', 'sceneSummary', 'createdAt', 'updatedAt']),
    snapshot: scopedSnapshot(canvas.snapshot, all),
  }))
  const scoped: Fields = {
    ...pick(payload, all ? ['categories', ...projectFields] : ['categories']),
    ...(active ? { generationCanvases: entries, activeGenerationCanvasId: active.id }
      : { generationCanvas: scopedSnapshot(payload.generationCanvas ?? { nodes: [] }, all) }),
  }
  const refs = references()
  const clean = cleanPayload(scoped, projectId, refs)
  if (active) {
    const stored = clean.generationCanvases as Fields[]
    clean.generationCanvas = stored[selected.indexOf(active)].snapshot
  }
  const labels = Object.entries(fields(payload.audioAssetNames)).filter(([url, label]) => {
    const target = parseOxlycLocalAssetUrl(url)
    return typeof label === 'string' && target?.projectId === projectId && (all || refs.paths.has(target.relativePath))
  })
  if (labels.length) clean.audioAssetNames = Object.fromEntries(labels)
  return { clean, refs, canvasName: String(active?.name ?? '1-1') }
}
