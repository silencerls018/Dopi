import { uiText } from '../i18n/uiText'
import { runLibtvCli, resolveLibtvBin } from './libtvCli'
import { mutateCatalog, readCatalog } from './catalogStore'
import { archetypeFromLibtvSchema } from './libtvSchema'

export type LibtvSyncResult = { ok: boolean; updated: number; skipped: number; message: string }
let inFlight: Promise<LibtvSyncResult> | undefined
let lastSuccess = 0
let lastResult: LibtvSyncResult | undefined

export function syncLibtvModels(force = false): Promise<LibtvSyncResult> {
  if (inFlight) return inFlight
  if (!force && lastResult && Date.now() - lastSuccess < 6 * 60 * 60 * 1000) return Promise.resolve(lastResult)
  inFlight = synchronize().finally(() => { inFlight = undefined })
  return inFlight
}

async function cli(args: string[]): Promise<Record<string, unknown>> {
  const result = await runLibtvCli(args, { timeoutMs: 20_000, bin: resolveLibtvBin() })
  if (result.code !== 0) throw new Error('无法读取 LibTV 模型目录，请检查连接后重试。')
  return JSON.parse(result.stdout)
}

async function synchronize(): Promise<LibtvSyncResult> {
  try {
    const directories = await Promise.all(['image', 'video'].map(kind => cli(['model', 'search', '--type', kind])))
    const rows = directories.flatMap(directory => Array.isArray(directory.matches) ? directory.matches : [])
      .filter((row): row is { modelKey: string; modelName: string } => Boolean(row && typeof row.modelKey === 'string' && typeof row.modelName === 'string'))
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
    if (!ready.length) return { ok: false, updated: 0, skipped, message: uiText('noUsableModelParametersWereFoundExistingModels') }
    const existing = readCatalog().models
    mutateCatalog(tx => {
      for (const row of ready) {
        const previous = existing.find(model => model.vendorKey === 'libtv-live' && model.modelKey === row.modelKey)
        tx.upsertModel({ ...previous, modelKey: row.modelKey, vendorKey: 'libtv-live', labelZh: previous?.labelZh || `LibTV · ${row.modelName}`, kind: row.kind, enabled: previous?.enabled ?? true,
          meta: { ...(previous?.meta && typeof previous.meta === 'object' ? previous.meta : {}), modelName: row.modelName, libtvSchema: row.schema } })
      }
    })
    lastSuccess = Date.now()
    lastResult = { ok: true, updated: ready.length, skipped, message: skipped ? uiText('syncedModelsModelsAreUnsupportedOrUnreadableTheir', { value1: ready.length, value2: skipped }) : uiText('syncedModels', { value1: ready.length }) }
    return lastResult
  } catch (error) {
    return { ok: false, updated: 0, skipped: 0, message: error instanceof Error ? error.message : uiText('modelSyncFailed') }
  }
}
