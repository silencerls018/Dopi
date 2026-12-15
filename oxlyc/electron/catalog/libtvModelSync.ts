import { uiText } from '../i18n/uiText'
import { isJsonRecord } from '../jsonUtils'
import { runLibtvCli, resolveLibtvBin } from './libtvCli'
import { mutateCatalog, readCatalog } from './catalogStore'
import { archetypeFromLibtvSchema } from './libtvSchema'
import { libtvConnectionEpoch } from './libtvImageDirectory'

export type LibtvSyncResult = { ok: boolean; updated: number; skipped: number; message: string }
let inFlight: { epoch: string; promise: Promise<LibtvSyncResult> } | undefined
let cached: { epoch: string; at: number; result: LibtvSyncResult } | undefined

export function syncLibtvModels(force = false): Promise<LibtvSyncResult> {
  const epoch = libtvConnectionEpoch(readCatalog())
  if (!epoch) return Promise.resolve({ ok: false, updated: 0, skipped: 0, message:'请先连接 LibTV。' })
  if (inFlight?.epoch === epoch) return inFlight.promise
  if (!force && cached?.epoch === epoch && Date.now() - cached.at < 6 * 60 * 60 * 1000) return Promise.resolve(cached.result)
  const promise = synchronize(epoch).finally(() => { if (inFlight?.promise === promise) inFlight = undefined })
  inFlight = { epoch, promise }
  return promise
}

async function cli(args: string[]): Promise<Record<string, unknown>> {
  const result = await runLibtvCli(args, { timeoutMs: 20_000, bin: resolveLibtvBin() })
  if (result.code !== 0) throw new Error('无法读取 LibTV 模型目录，请检查连接后重试。')
  return JSON.parse(result.stdout)
}

async function directory(kind: 'image' | 'video'): Promise<{ modelKey: string; modelName: string }[]> {
  const result = await cli(['model', 'search', '--type', kind])
  const valid = (row: unknown): row is { modelKey: string; modelName: string } => isJsonRecord(row) &&
    typeof row.modelKey === 'string' && !!row.modelKey.trim() && typeof row.modelName === 'string' && !!row.modelName.trim()
  if (result.ok === false || !Array.isArray(result.matches) || !result.matches.every(valid)) {
    throw new Error('无法读取 LibTV 模型目录，请检查连接后重试。')
  }
  return result.matches
}

async function synchronize(epoch: string): Promise<LibtvSyncResult> {
  try {
    const [images, videos] = await Promise.all([directory('image'), directory('video')])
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
          const schema = { ...(detail.schema as Record<string, unknown>), modality: detail.modality }
          const archetype = archetypeFromLibtvSchema(row.modelKey, schema)
          if (!archetype || (archetype.kind !== 'image' && archetype.kind !== 'video')) { skipped++; continue }
          ready.push({ ...row, schema, kind: archetype.kind })
        } catch { skipped++ }
      }
    }))
    const catalog = readCatalog()
    const vendor = catalog.vendors.find(v => v.key === 'libtv-live')
    if (!vendor || libtvConnectionEpoch(catalog) !== epoch) throw new Error('LibTV 连接已变更，请重新同步。')
    mutateCatalog(tx => {
      tx.upsertVendor({ key: vendor.key, meta: { ...(isJsonRecord(vendor.meta) ? vendor.meta : {}),
        libtvImageDirectoryEpoch: epoch, libtvImageModelKeys: [...new Set(images.map(row => row.modelKey))] } })
      for (const row of ready) {
        const previous = catalog.models.find(model => model.vendorKey === 'libtv-live' && model.modelKey === row.modelKey)
        tx.upsertModel({ ...previous, modelKey: row.modelKey, vendorKey: 'libtv-live', labelZh: previous?.labelZh || `LibTV · ${row.modelName}`, kind: row.kind, enabled: previous?.enabled ?? true,
          meta: { ...(previous?.meta && typeof previous.meta === 'object' ? previous.meta : {}), modelName: row.modelName, libtvSchema: row.schema } })
      }
    })
    const result = { ok: true, updated: ready.length, skipped, message: skipped ? uiText('syncedModelsModelsAreUnsupportedOrUnreadableTheir', { value1: ready.length, value2: skipped }) : uiText('syncedModels', { value1: ready.length }) }
    cached = { epoch, at: Date.now(), result }
    return result
  } catch (error) {
    return { ok: false, updated: 0, skipped: 0, message: error instanceof Error ? error.message : uiText('modelSyncFailed') }
  }
}
