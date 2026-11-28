import { uiText } from '../i18n/uiText'
import { hardenedFetch } from '../hardenedFetch'
import { mutateCatalog, readCatalog } from './catalogStore'
import { compileRunningHubEndpoint, rhRecord, type RunningHubEndpoint, type RunningHubSchema, type RunningHubSyncResult } from './runninghubSchema'
import { RUNNINGHUB_QUERY_OP, RUNNINGHUB_STATUS_MAPPING, RUNNINGHUB_VENDOR_SEED } from './runninghub3d'
import type { CatalogState } from './types'
import { runningHubCredentialIdentity, RUNNINGHUB_ACCESS_MESSAGE } from './runninghubAccess'
import { checkRunningHubStandardAccess } from './runninghubAccessCheck'
import { decryptApiKeyRecord } from './secrets'

export const RUNNINGHUB_REGISTRY_URL = 'https://raw.githubusercontent.com/HM-RunningHub/ComfyUI_RH_OpenAPI/main/models_registry.json'
let pending: Promise<RunningHubSyncResult> | undefined

/** Use current saved state AFTER network I/O; refreshing never writes credentials. */
export function planRunningHubCatalog(raw: unknown, state: CatalogState) {
  if (!Array.isArray(raw) || !raw.length || raw.length > 10000) throw new Error('RunningHub 官方目录格式异常，保留原模型。')
  const groups = new Map<string, RunningHubEndpoint[]>(), seen = new Set<string>()
  let skipped = 0
  for (const item of raw) {
    const compiled = compileRunningHubEndpoint(item)
    if (!compiled || seen.has(compiled.endpoint)) { skipped++; continue }
    seen.add(compiled.endpoint)
    const existing = state.mappings.find(m => m.vendorKey === 'runninghub' && m.create.path === compiled.create.path && m.modelKey)
    let modelKey = existing?.modelKey || compiled.endpoint.split('/').slice(0, -1).join('/') || compiled.endpoint
    const old = state.models.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey)
    // Never reinterpret a user-written call script or a manually configured transport.
    if (old?.customCall || (existing && !existing.id.startsWith('seed-') && existing.create.catalogSource !== 'runninghub-registry')) { skipped++; continue }
    const group = groups.get(modelKey)
    if (group?.some(e => e.mode.transportTaskKind === compiled.mode.transportTaskKind || e.kind !== compiled.kind)) modelKey = compiled.endpoint
    const target = state.models.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey)
    const targetMapping = state.mappings.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey && m.taskKind === compiled.mode.transportTaskKind)
    if (target?.customCall || (targetMapping && !targetMapping.id.startsWith('seed-') && targetMapping.create.catalogSource !== 'runninghub-registry')) { skipped++; continue }
    if (target && !rhRecord(target.meta).runninghubSchema && !existing) { skipped++; continue }
    groups.set(modelKey, [...(groups.get(modelKey) || []), compiled])
  }
  if (!groups.size) throw new Error('没有获取到画布支持的模型参数，保留原模型。')
  return { groups, skipped }
}

function connection(state: CatalogState) {
  const vendor = state.vendors.find(v => v.key === 'runninghub'), credential = state.apiKeysByVendor.runninghub
  if (!credential?.apiKey || credential.enabled === false) throw new Error('请先保存 RunningHub API Key。')
  if (vendor?.baseUrlHint?.replace(/\/+$/, '') !== RUNNINGHUB_VENDOR_SEED.baseUrl) throw new Error('模型刷新只适用于 RunningHub 官方接入地址。')
  return JSON.stringify([vendor.baseUrlHint, credential])
}

export function syncRunningHubModels(): Promise<RunningHubSyncResult> {
  if (pending) return pending
  pending = synchronize().finally(() => { pending = undefined })
  return pending
}
async function synchronize(): Promise<RunningHubSyncResult> {
  try {
    const current = readCatalog()
    const identity = connection(current)
    const access = await checkRunningHubStandardAccess(decryptApiKeyRecord(current.apiKeysByVendor.runninghub))
    const checked = readCatalog()
    if (connection(checked) !== identity) throw new Error('连接配置已更改，请重新刷新模型。')
    const vendor = checked.vendors.find(v => v.key === 'runninghub')!
    const accessMeta = { ...rhRecord(vendor.meta), runninghubStandardAccess: { ...access, credentialIdentity: runningHubCredentialIdentity(checked) } }
    if (access.status === 'denied') {
      mutateCatalog(tx => tx.upsertVendor({ key: vendor.key, meta: accessMeta }))
      throw new Error(RUNNINGHUB_ACCESS_MESSAGE)
    }
    // Public schema only: no API key goes to GitHub and no generation request is made.
    const response = await hardenedFetch(RUNNINGHUB_REGISTRY_URL, { timeoutMs: 25000, maxBytes: 12 * 1024 * 1024,
      allowContentTypes: ['text/plain', 'application/json', 'application/octet-stream'], allowRedirect: false })
    const state = readCatalog()
    if (connection(state) !== identity) throw new Error('连接配置已更改，请重新刷新模型。')
    const { groups, skipped } = planRunningHubCatalog(JSON.parse(response.bytes.toString('utf8')), state)
    const syncedAt = new Date().toISOString()
    let added = 0, updated = 0
    mutateCatalog(tx => {
      tx.upsertVendor({ key: vendor.key, meta: { ...rhRecord(state.vendors.find(v => v.key === 'runninghub')?.meta), runninghubStandardAccess: accessMeta.runninghubStandardAccess } })
      for (const [modelKey, endpoints] of groups) {
        const old = state.models.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey)
        const oldSchema = rhRecord(old?.meta).runninghubSchema as RunningHubSchema | undefined
        const merged = [...endpoints, ...(oldSchema?.endpoints || []).filter(e => !endpoints.some(n => n.endpoint === e.endpoint || n.mode.transportTaskKind === e.mode.transportTaskKind))]
        tx.upsertModel({ ...old, vendorKey: 'runninghub', modelKey, kind: endpoints[0].kind, enabled: old?.enabled ?? false,
          labelZh: old?.labelZh || endpoints[0].label,
          meta: { ...rhRecord(old?.meta), archetypeId: `runninghub-schema:${modelKey}`, runninghubSchema: { version: 1, modelKey, endpoints: merged }, runninghubSyncedAt: syncedAt } })
        for (const e of endpoints) {
          const mapping = state.mappings.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey && m.taskKind === e.mode.transportTaskKind)
            || state.mappings.find(m => m.vendorKey === 'runninghub' && m.modelKey === modelKey && m.create.catalogSource === 'runninghub-registry' && m.create.path === e.create.path)
          tx.upsertMapping({ ...mapping, vendorKey: 'runninghub', modelKey, taskKind: e.mode.transportTaskKind,
            name: mapping?.name || e.label, enabled: mapping?.enabled ?? true, create: e.create,
            query: { ...RUNNINGHUB_QUERY_OP, response_mapping: { ...RUNNINGHUB_QUERY_OP.response_mapping, assets: ['results[*].url', 'results[*].fileUrl'] } }, statusMapping: RUNNINGHUB_STATUS_MAPPING })
        }
        if (old) updated++; else added++
      }
    })
    return { ok: true, added, updated, skipped, syncedAt, message: '' }
  } catch (error) {
    return { ok: false, added: 0, updated: 0, skipped: 0, message: error instanceof Error ? error.message : uiText('couldNotRefreshRunninghubModelsExistingModelsAre') }
  }
}
