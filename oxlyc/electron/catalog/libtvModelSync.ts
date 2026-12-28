import { uiText } from '../i18n/uiText'
import { isJsonRecord } from '../jsonUtils'
import { runLibtvCli, resolveLibtvBin } from './libtvCli'
import { mutateCatalog, readCatalog } from './catalogStore'
import { archetypeFromLibtvSchema } from './libtvSchema'
import { filterLibtvImageDirectory, libtvConnectionEpoch } from './libtvImageDirectory'

export type LibtvSyncResult = { ok: boolean; updated: number; skipped: number; message: string }
let inFlight: { epoch: string; promise: Promise<LibtvSyncResult> } | undefined
let cached: { epoch: string; at: number; result: LibtvSyncResult } | undefined

export function syncLibtvModels(force = false): Promise<LibtvSyncResult> {
  const epoch = libtvConnectionEpoch(readCatalog())
  if (!epoch) return Promise.resolve({ ok: false, updated: 0, skipped: 0, message:'请先连接 LibTV。' })
  if (inFlight?.epoch === epoch) return inFlight.promise
  if (!force && cached?.epoch === epoch && Date.now() - cached.at < 6 * 60 * 60 * 1000) return Promise.resolve(cached.result)
  // A failed manual refresh must not make the next attempt reuse an older success.
  cached = undefined
  const promise = synchronize(epoch).finally(() => { if (inFlight?.promise === promise) inFlight = undefined })
  inFlight = { epoch, promise }
  return promise
}

async function cli(args: string[]): Promise<Record<string, unknown>> {
  try {
    const result = await runLibtvCli(args, { timeoutMs: 20_000, bin: resolveLibtvBin() })
    const reply: unknown = result.code === 0 ? JSON.parse(result.stdout) : null
    if (isJsonRecord(reply) && reply.ok !== false) return reply
  } catch { /* Never display raw CLI output or parser errors in settings. */ }
  throw new Error('无法读取 LibTV 模型目录，请检查连接后重试。')
}

async function directory(kind: 'image' | 'video'): Promise<{ modelKey: string; modelName: string }[]> {
  const result = await cli(['model', 'search', '--type', kind])
  const valid = (row: unknown): row is { modelKey: string; modelName: string } => isJsonRecord(row) &&
    typeof row.modelKey === 'string' && !!row.modelKey.trim() && typeof row.modelName === 'string' && !!row.modelName.trim()
  if (!Array.isArray(result.matches) || !result.matches.every(valid)) {
    throw new Error('无法读取 LibTV 模型目录，请检查连接后重试。')
  }
  return result.matches
}

async function synchronize(epoch: string): Promise<LibtvSyncResult> {
  try {
    const [images, videos] = await Promise.all([directory('image'), directory('video')])
    const listed = {
      image: new Set(images.map(row => row.modelKey)),
      video: new Set(videos.map(row => row.modelKey)),
    }
    const rows = [...images, ...videos]
    const unique = [...new Map(rows.map(row => [row.modelKey, row])).values()]
    const ready: { modelKey: string; modelName: string; schema: unknown; kind: 'image' | 'video' }[] = []
    let skipped = 0
    let cursor = 0
    // Bounded metadata reads; no canvas/task creation and no paid generation.
    await Promise.all(Array.from({ length: 3 }, async () => {
      while (cursor < unique.length) {
        const row = unique[cursor++]
        try {
          const detail = await cli(['model', row.modelKey])
          if (!isJsonRecord(detail.schema)) { skipped++; continue }
          const imageOnly = listed.image.has(row.modelKey) && !listed.video.has(row.modelKey)
          const modality = detail.modality ?? detail.schema.modality ?? (imageOnly ? 'image' : undefined)
          const schema = { ...detail.schema, modality }
          const archetype = archetypeFromLibtvSchema(row.modelKey, schema)
          if (!archetype || !listed[archetype.kind].has(row.modelKey)) { skipped++; continue }
          ready.push({ ...row, schema, kind: archetype.kind })
        } catch { skipped++ }
      }
    }))
    const catalog = readCatalog()
    const vendor = catalog.vendors.find(v => v.key === 'libtv-live')
    if (!vendor || libtvConnectionEpoch(catalog) !== epoch) throw new Error('LibTV 连接已变更，请重新同步。')
    if (skipped && !ready.length) {
      return { ok: false, updated: 0, skipped, message: uiText('noUsableModelParametersWereFoundExistingModels') }
    }

    // A complete listing (including []) can retire choices. On a partial read only
    // add verified images to the choices already visible for this connection.
    const verified = new Set(ready.filter(row => row.kind === 'image').map(row => row.modelKey))
    const visible = new Set([...listed.image].filter(key => verified.has(key)))
    if (visible.size < listed.image.size) {
      for (const model of filterLibtvImageDirectory(catalog.models, catalog)) {
        if (model.vendorKey === vendor.key && model.kind === 'image') visible.add(model.modelKey)
      }
    }
    mutateCatalog(tx => {
      tx.upsertVendor({ key: vendor.key, meta: { ...(isJsonRecord(vendor.meta) ? vendor.meta : {}),
        libtvImageDirectoryEpoch: epoch, libtvImageModelKeys: [...visible] } })
      for (const row of ready) {
        const previous = catalog.models.find(model => model.vendorKey === 'libtv-live' && model.modelKey === row.modelKey)
        tx.upsertModel({ ...previous, modelKey: row.modelKey, vendorKey: 'libtv-live', labelZh: previous?.labelZh || `LibTV · ${row.modelName}`, kind: row.kind, enabled: previous?.enabled ?? true,
          meta: { ...(previous?.meta && typeof previous.meta === 'object' ? previous.meta : {}), modelName: row.modelName, libtvSchema: row.schema } })
      }
    })
    const result = { ok: true, updated: ready.length, skipped, message: skipped ? uiText('syncedModelsModelsAreUnsupportedOrUnreadableTheir', { value1: ready.length, value2: skipped }) : uiText('syncedModels', { value1: ready.length }) }
    if (!skipped) cached = { epoch, at: Date.now(), result }
    return result
  } catch (error) {
    return { ok: false, updated: 0, skipped: 0, message: error instanceof Error ? error.message : uiText('modelSyncFailed') }
  }
}
