import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { clearModelCatalogVendorApiKey, mutateCatalog, prepareCatalogApiKey, readCatalog } from './catalogStore'
import { decryptApiKeyRecord } from './secrets'
import type { HttpOperation } from './types'
import { cliRecord as rec } from './mediaCliContract'
import { validProject } from './mediaCliService'
import { safeMediaCliError } from './mediaCliProcess'
import { creativeRoot, flovaCredentialScope, flovaInstallation, FLOVA_VERSION, installFlova, runFlova } from './flovaCli'
import { CREATIVE_NAMES, creativeModelKey, type CreativeProvider, type CreativeStatus, type CreativeProject, type CreativeProjects, type CreativeSelection } from './creativeMediaContract'
import { fixedCreativeCapabilities, flovaModel, flovaModelId, flovaModelRows } from './creativeMediaSchema'
import { canvasCreationName, createCanvasOnce, type CanvasCreationInput } from './canvasCreation'
import { flovaProjectWebUrl } from './mediaCanvasUrls'
import { hasAttemptedModelSync, markModelSyncAttempt } from './mediaModelSyncState'

export function creativeApiKey(p: CreativeProvider) {
  const record = readCatalog().apiKeysByVendor[p]
  return record?.enabled !== false ? decryptApiKeyRecord(record) : ''
}
export function creativeKeyForScope(p: 'seko' | 'skywork', scope: string) {
  const key = creativeApiKey(p)
  if (!key || createHash('sha256').update(`${p}:${key}`).digest('hex') !== scope) throw new Error('API Key 已变更，原任务不会切换到其他账号。')
  return key
}
export async function creativeStatus(p: CreativeProvider): Promise<CreativeStatus> {
  const base = { installed: p !== 'flova' || Boolean(flovaInstallation()), connected: false, scope: '', version: p === 'flova' ? flovaInstallation()?.version || '' : '', message: '', modelsInitialized: false }
  const initialized = (scope: string) => hasAttemptedModelSync(creativeRoot(p), scope) || readCatalog().models.some(m => m.vendorKey === p && rec(m.meta).creativeScope === scope)
  try {
    if (p !== 'flova') {
      const key = creativeApiKey(p)
      const scope = key ? createHash('sha256').update(`${p}:${key}`).digest('hex') : ''
      return { ...base, connected: Boolean(key), scope, modelsInitialized: Boolean(scope && initialized(scope)) }
    }
    if (!base.installed) return base
    const auth = await runFlova(['auth', 'status'])
    if (auth.token_stored !== true) { clearModelCatalogVendorApiKey(p); return base }
    if (auth.api_base !== 'https://service.flova.ai/api/agent/v3' || auth.auth_mode !== 'normal') throw new Error('当前适配只支持 Flova 官方 V3 普通账号项目。')
    const scope = flovaCredentialScope()
    if (readCatalog().models.some(m => m.vendorKey === p && m.enabled && rec(m.meta).creativeScope !== scope)) clearModelCatalogVendorApiKey(p)
    return { ...base, connected: true, scope, modelsInitialized: initialized(scope) }
  } catch (e) { if (p === 'flova') clearModelCatalogVendorApiKey(p); return { ...base, message: safeMediaCliError(e) } }
}
export async function requireCreativeIdentity(p: CreativeProvider, scope?: string) {
  const status = await creativeStatus(p)
  if (!status.connected || scope && status.scope !== scope) throw new Error(status.message || '连接已移除或变更，请在设置中重新连接并同步。')
  return status.scope
}
type SettingOperation = { revision: number; promise: Promise<unknown> }
type SettingQueue = { revision: number; account?: SettingOperation; project?: SettingOperation; sync?: SettingOperation }
const pendingSettings = new Map<CreativeProvider, SettingQueue>()
function mutation<T>(p: CreativeProvider, work: () => Promise<T>, kind: 'account' | 'project' | 'sync' = 'account'): Promise<T> {
  const queue = pendingSettings.get(p) ?? { revision: 0 }
  // Catalog reads and project bindings can overlap. Credential changes wait for both and form a barrier.
  if (kind === 'sync' && queue.sync?.revision === queue.revision) return queue.sync.promise as Promise<T>
  const dependencies = kind === 'account' ? [queue.account, queue.project, queue.sync] : [queue.account, queue[kind]]
  if (kind === 'account') queue.revision++
  const promise = Promise.all(dependencies.map(operation => operation?.promise.catch(() => undefined))).then(work)
  const operation = { revision: queue.revision, promise }; queue[kind] = operation; pendingSettings.set(p, queue)
  const clear = () => {
    if (queue[kind] === operation) delete queue[kind]
    if (!queue.account && !queue.project && !queue.sync) pendingSettings.delete(p)
  }
  void promise.then(clear, clear)
  return promise
}
export const loginFlova = () => mutation('flova', async () => {
  projectSnapshot = undefined
  if (!flovaInstallation()) await installFlova()
  await runFlova(['auth', 'login'], { timeoutMs: 610_000 })
  await requireCreativeIdentity('flova')
  await runFlova(['account', 'user'])
})
export const saveCreativeKey = (p: CreativeProvider, raw: string) => mutation(p, async () => {
  if (p === 'flova' || typeof raw !== 'string' || !raw.trim() || raw.length > 8192 || /[\r\n]/.test(raw)) throw new Error('API Key 格式无效。')
  const prepared = await prepareCatalogApiKey(p, { apiKey: raw.trim(), enabled: true })
  mutateCatalog(tx => { tx.upsertVendor(vendor(p)); tx.upsertApiKey(prepared) })
})
export const disconnectCreative = (p: CreativeProvider) => mutation(p, async () => {
  if (p === 'flova') projectSnapshot = undefined
  if (p === 'flova' && flovaInstallation()) await runFlova(['auth', 'logout'])
  clearModelCatalogVendorApiKey(p)
})
const vendor = (p: CreativeProvider) => ({ key: p, name: CREATIVE_NAMES[p], baseUrl: `local://${p}`, authType: 'bearer' as const, enabled: true })
function mappings(p: CreativeProvider) {
  const op = (query: boolean): HttpOperation => ({ method: 'PROCESS', path: `${p}:generate`, process: { bin: p, parser: 'creative-media', args: [query ? 'query' : 'create', p] },
    response_mapping: { task_id: 'submit_id', status: 'gen_status', image_url: 'video_url', video_url: 'video_url', error_message: 'fail_reason' }, provider_meta_mapping: { task_id: 'submit_id' } })
  const kinds = p === 'seko' ? ['text_to_video'] as const : p === 'skywork' ? ['text_to_image', 'image_edit'] as const : ['text_to_image', 'text_to_video'] as const
  return kinds.map(taskKind => ({ id: `seed-${p}-${taskKind}`, vendorKey: p, taskKind, name: `${CREATIVE_NAMES[p]} · ${taskKind}`, create: op(false), query: op(true), statusMapping: { succeeded: ['succeeded'], failed: ['failed'], running: ['running'], queued: ['queued'] } }))
}
export const syncCreativeModels = (p: CreativeProvider) => mutation(p, async () => {
  const scope = await requireCreativeIdentity(p), models = p === 'flova' ? [] : fixedCreativeCapabilities(p)
  markModelSyncAttempt(creativeRoot(p), scope)
  let skipped = 0
  if (p === 'flova') for (const kind of ['image', 'video'] as const) {
    const directory = await runFlova(['model', 'list', '--media-type', kind])
    for (const row of flovaModelRows(directory)) {
      const id = flovaModelId(row)
      if (!id) throw new Error('Flova 模型目录缺少模型标识，保留原目录。')
      if (row.disabled === true || row.available === false) { skipped++; continue }
      const detail = await runFlova(['model', 'describe', id, '--media-type', kind])
      const model = flovaModel(row, kind, detail)
      if (model) models.push(model); else skipped++
    }
  }
  const prepared = p === 'flova' ? await prepareCatalogApiKey(p, { apiKey: `flova-session:${scope}`, enabled: true }) : null
  await requireCreativeIdentity(p, scope)
  const existing = readCatalog().models.filter(m => m.vendorKey === p), seen = new Set<string>()
  mutateCatalog(tx => {
    tx.upsertVendor(vendor(p)); for (const mapping of mappings(p)) tx.upsertMapping(mapping)
    for (const model of models) {
      const modelKey = creativeModelKey(model); if (seen.has(modelKey)) continue; seen.add(modelKey)
      const previous = existing.find(m => m.modelKey === modelKey), meta = rec(previous?.meta)
      const enabled = meta.creativeAvailable === false ? meta.creativeUserEnabled !== false : previous?.enabled !== false
      tx.upsertModel({ ...previous, modelKey, vendorKey: p, labelZh: `${CREATIVE_NAMES[p]} · ${model.name}`, kind: model.kind, enabled,
        meta: { ...meta, creativeModel: model, creativeScope: scope, creativeAvailable: true, creativeUserEnabled: enabled, creativeVersion: p === 'flova' ? FLOVA_VERSION : '1', capabilityOnly: p !== 'flova' } })
    }
    for (const previous of existing) if (!seen.has(previous.modelKey)) tx.upsertModel({ ...previous, enabled: false, meta: { ...rec(previous.meta), creativeAvailable: false, creativeUserEnabled: rec(previous.meta).creativeAvailable === false ? rec(previous.meta).creativeUserEnabled : previous.enabled } })
    if (prepared) tx.upsertApiKey(prepared)
  })
  return { updated: seen.size, skipped }
}, 'sync')
type Bindings = Record<string, Record<string, CreativeProject>>
// Only a recently verified, main-process account list can authorize a local selection.
let projectSnapshot: { root: string; scope: string; at: number; projects: CreativeProject[] } | undefined
const PROJECT_SELECTION_MAX_AGE = 5 * 60_000
function bindings(): Bindings { try { return JSON.parse(fs.readFileSync(path.join(creativeRoot('flova'), 'projects.json'), 'utf8')) } catch { return {} } }
export async function creativeProjects(projectId: string): Promise<CreativeProjects> {
  validProject(projectId); const scope = await requireCreativeIdentity('flova'), projects: CreativeProject[] = [], seen = new Set<string>()
  for (let page = 1; page <= 100; page++) {
    const data = await runFlova(['project', 'list', '--page', String(page), '--page-size', '100'])
    const rows = data.projects ?? data.items
    if (!Array.isArray(rows)) throw new Error('Flova 项目列表协议尚未识别。')
    for (const value of rows) {
      const row = rec(value), id = String(row.project_id || row.id || '')
      if (!id || seen.has(id)) throw new Error('Flova 项目列表缺少标识或分页未推进。')
      seen.add(id); projects.push({ id, name: String(row.name || row.title || id), url: flovaProjectWebUrl(id, typeof row.project_url === 'string' ? row.project_url : undefined) })
    }
    if (rows.length < 100 || data.has_more === false || typeof data.total === 'number' && projects.length >= data.total) break
    if (page === 100) throw new Error('Flova 项目数量超出读取限制。')
  }
  const current = bindings()[scope]?.[projectId]
  // A newly created project may be readable before it appears in the paginated list.
  if (current && !projects.some(p => p.id === current.id)) {
    const detail = await runFlova(['project', 'info', current.id]), info = rec(detail.project || detail)
    if (String(info.project_id || info.id) === current.id) projects.push({ ...current, url: flovaProjectWebUrl(current.id, current.url) })
  }
  await requireCreativeIdentity('flova', scope)
  projectSnapshot = { root: creativeRoot('flova'), scope, at: Date.now(), projects: projects.map(project => ({ ...project })) }
  return { scope, projects, current: current && projects.some(p => p.id === current.id) ? { ...current, url: flovaProjectWebUrl(current.id, current.url) } : null }
}
export const selectCreativeProject = (input: CreativeSelection) => mutation('flova', async () => {
  validProject(input.projectId); await requireCreativeIdentity('flova', input.scope)
  const snapshot = projectSnapshot
  const age = snapshot ? Date.now() - snapshot.at : -1
  const recent = snapshot?.root === creativeRoot('flova') && snapshot.scope === input.scope && age >= 0 && age < PROJECT_SELECTION_MAX_AGE
  let project = recent ? snapshot.projects.find(p => p.id === input.id) : undefined
  if (!project) {
    const state = await creativeProjects(input.projectId)
    if (state.scope !== input.scope) throw new Error('连接已移除或变更，请刷新项目列表。')
    project = state.projects.find(p => p.id === input.id)
    if (project) {
      try {
        const detail = await runFlova(['project', 'info', project.id]), info = rec(detail.project || detail)
        if (String(info.project_id || info.id) !== project.id) throw new Error('Flova 项目身份未确认。')
        project = { ...project, url: flovaProjectWebUrl(project.id, typeof info.project_url === 'string' ? info.project_url : project.url) }
      } catch (error) { projectSnapshot = undefined; throw error }
    }
  }
  if (!project) throw new Error('所选项目不在当前账号列表中。')
  await requireCreativeIdentity('flova', input.scope)
  const all = bindings(); all[input.scope] = { ...all[input.scope], [input.projectId]: project }
  writeJsonFileAtomic(path.join(creativeRoot('flova'), 'projects.json'), all)
  return { ...project }
}, 'project')
export const createCreativeProject = (input: CanvasCreationInput) => mutation('flova', async () => {
  validProject(input.projectId); const name = canvasCreationName(input, 200)
  await requireCreativeIdentity('flova', input.scope)
  const result = await createCanvasOnce(creativeRoot('flova'), { ...input, name }, () => runFlova(['project', 'create', '--name', name, '--description', 'Created from Dopi settings']))
  const info = rec(result.project || result), id = String(info.project_id || info.id || '')
  if (!id) throw new Error('Flova 未返回项目标识，请先刷新列表核对，不要重复新建。')
  await requireCreativeIdentity('flova', input.scope)
  const detail = await runFlova(['project', 'info', id]), confirmed = rec(detail.project || detail)
  if (String(confirmed.project_id || confirmed.id) !== id) throw new Error(`Flova 项目 ${id} 已受理，但读取未确认，请先刷新列表。`)
  const project = { id, name, url: flovaProjectWebUrl(id, typeof info.project_url === 'string' ? info.project_url : typeof confirmed.project_url === 'string' ? confirmed.project_url : undefined) }
  await requireCreativeIdentity('flova', input.scope)
  const all = bindings(); all[input.scope] = { ...all[input.scope], [input.projectId]: project }
  writeJsonFileAtomic(path.join(creativeRoot('flova'), 'projects.json'), all)
}, 'project')
export async function boundCreativeProject(projectId: string, scope: string) {
  validProject(projectId); await requireCreativeIdentity('flova', scope)
  const project = bindings()[scope]?.[projectId]
  if (!project) throw new Error('请先在设置中为当前本地项目选择 Flova 项目。')
  return { ...project, url: flovaProjectWebUrl(project.id, project.url) }
}
