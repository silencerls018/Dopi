import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { writeJsonFileAtomic } from '../jsonFile'
import { clearModelCatalogVendorApiKey, mutateCatalog, prepareCatalogApiKey, readCatalog } from './catalogStore'
import { mediaCliMappings, mediaCliVendor } from './mediaCliCatalog'
import { cliRecord as rec, mediaCliModelKey, type MediaCliProvider, type MediaCliStatus, type MediaCliCanvas, type MediaCliSelection, type MediaCliState, type MediaCliModel, type MediaCliSync } from './mediaCliContract'
import { MEDIA_CLI_VERSIONS, mediaCliInstallation, mediaCliRoot, runMediaCli, safeMediaCliError } from './mediaCliProcess'
import { NADOU_SCENARIOS, nadouModel, xiaoyunqueModel } from './mediaCliSchema'
import type { MediaCliCreate } from './mediaCliContract'
import { canvasCreationName, createCanvasOnce } from './canvasCreation'
import { nadouCanvasWebUrl, xiaoyunqueCanvasWebUrl } from './mediaCanvasUrls'
import { hasAttemptedModelSync, markModelSyncAttempt } from './mediaModelSyncState'

const file = (p: MediaCliProvider, name: string) => path.join(mediaCliRoot(p), name)
function read<T>(p: MediaCliProvider, name: string, empty: T): T { const target = file(p, name); return fs.existsSync(target) ? JSON.parse(fs.readFileSync(target, 'utf8')) as T : empty }
export const validProject = (s: string) => { if (typeof s !== 'string' || !s.trim() || s.length > 240 || ['__proto__', 'constructor', 'prototype'].includes(s)) throw new Error('请先打开本地项目。'); return s }
type Bindings = Record<string, { projects: Record<string, MediaCliCanvas>; known: MediaCliCanvas[] }>
const bindings = (p: MediaCliProvider) => read<Bindings>(p, 'canvases.json', {})
const active = new Map<MediaCliProvider, Promise<unknown>>()
async function mutation<T>(p: MediaCliProvider, action: () => Promise<T>): Promise<T> {
  if (active.has(p)) throw new Error('账号操作正在进行，请稍候。')
  const promise = action(); active.set(p, promise)
  try { return await promise } finally { active.delete(p) }
}
export async function mediaCliStatus(p: MediaCliProvider): Promise<MediaCliStatus> {
  const installed = mediaCliInstallation(p), base = { installed: Boolean(installed), version: installed?.version || '', loggedIn: false, scope: '', message: '', modelsInitialized: false }
  if (!installed) return base
  try {
    const data = await runMediaCli(p, p === 'nadou' ? ['auth', 'status'] : ['status'])
    const loggedIn = p === 'nadou' ? data.state === 'authenticated' : data.logged_in === true
    if (!loggedIn) { clearModelCatalogVendorApiKey(p); return { ...base, message: data.state === 'unavailable' ? '系统安全凭据库当前不可用。' : '' } }
    let identity: string
    if (p === 'xiaoyunque') {
      identity = process.env.XYQ_ACCESS_KEY ? `environment:${process.env.XYQ_ACCESS_KEY}` : String(data.credential_scope || data.uid || '')
    } else {
      const config = await runMediaCli(p, ['config', 'get'])
      const profile = rec(config.profile || config)
      if (profile.environment !== 'prod' || profile.nadouai_base_url !== 'https://nadouproapi.iqiyi.com') throw new Error('纳逗 Pro 配置必须使用正式官方服务。')
      let session = read(p, 'session.json', { id: '' })
      if (!session.id) { session = { id: randomUUID() }; writeJsonFileAtomic(file(p, 'session.json'), session) }
      // Display-account metadata can be populated by space discovery after login;
      // it is neither a stable identity nor safe for deciding project ownership.
      identity = JSON.stringify([session.id, profile.credential_ref])
    }
    if (!identity) throw new Error('官方 CLI 未返回可核实的账号标识。')
    const scope = createHash('sha256').update(`${p}:${identity}`).digest('hex')
    if (readCatalog().models.some(m => m.vendorKey === p && m.enabled && rec(m.meta).mediaCliAvailable !== false && rec(m.meta).mediaCliScope !== scope)) clearModelCatalogVendorApiKey(p)
    const modelsInitialized = hasAttemptedModelSync(mediaCliRoot(p), scope) || readCatalog().models.some(m => m.vendorKey === p && rec(m.meta).mediaCliScope === scope)
    return { ...base, loggedIn: true, scope, modelsInitialized, account: typeof data.account === 'string' ? data.account : typeof data.uid === 'string' ? data.uid : undefined }
  } catch (e) { clearModelCatalogVendorApiKey(p); return { ...base, message: safeMediaCliError(e) } }
}
export async function requireMediaCliIdentity(p: MediaCliProvider, scope?: string) {
  const status = await mediaCliStatus(p)
  if (!status.loggedIn || scope && status.scope !== scope) throw new Error(status.message || '账号已退出或变更，请在设置中重新连接并同步模型。')
  return status.scope
}
export function loginMediaCli(p: MediaCliProvider) {
  return mutation(p, async () => {
    await runMediaCli(p, p === 'nadou' ? ['auth', 'login', '--timeout', '10m'] : ['login'], { timeoutMs: 610_000 })
    if (p === 'nadou') writeJsonFileAtomic(file(p, 'session.json'), { id: randomUUID() })
    const status = await mediaCliStatus(p)
    if (!status.loggedIn) throw new Error(status.message || '授权完成后无法确认登录状态。')
    return status
  })
}
export function logoutMediaCli(p: MediaCliProvider) {
  return mutation(p, async () => {
    if (p === 'xiaoyunque' && process.env.XYQ_ACCESS_KEY) throw new Error('当前登录来自 XYQ_ACCESS_KEY，请移除该环境变量并重启应用。')
    await runMediaCli(p, p === 'nadou' ? ['auth', 'logout'] : ['logout'])
    clearModelCatalogVendorApiKey(p)
  })
}
export async function mediaCliCanvases(p: MediaCliProvider, projectId: string, requestedSpace?: string): Promise<MediaCliState> {
  validProject(projectId)
  const scope = await requireMediaCliIdentity(p), saved = bindings(p)[scope]
  const data = await runMediaCli(p, ['space', 'list'])
  if (!Array.isArray(data.spaces)) throw new Error('空间列表协议无法识别，请更新组件。')
  const spaces = data.spaces.map(v => { const s = rec(v); return { id: String(s.id ?? s.team_id ?? ''), name: String(s.name || s.title || s.id || s.team_id || ''), current: s.current === true || s.is_current === true } })
  if (spaces.some(s => !s.id)) throw new Error('空间列表缺少真实标识。')
  const savedCanvas = saved?.projects[projectId]
  const current = savedCanvas && spaces.some(s => s.id === savedCanvas.spaceId) ? { ...savedCanvas, ...(p === 'nadou' ? { url: nadouCanvasWebUrl(savedCanvas.id, savedCanvas) } : {}) } : null
  const spaceId = requestedSpace || current?.spaceId || String(data.current_id ?? rec(data.current).id ?? rec(data.current).team_id ?? spaces.find(s => s.current)?.id ?? (spaces.length === 1 ? spaces[0].id : ''))
  if (spaceId && !spaces.some(s => s.id === spaceId)) throw new Error('所选空间已不可用，请选择当前账号有权限的空间。')
  const canvases: MediaCliCanvas[] = []
  if (p === 'xiaoyunque') canvases.push(...(saved?.known || []).filter(c => c.spaceId === spaceId))
  else if (spaceId) {
    const seen = new Set<string>()
    for (let page = 0; page < 100; page++) {
      const result = await runMediaCli(p, ['canvas', 'list', '--group-id', spaceId, '--page', String(page), '--size', '100'])
      const rows = result.canvases ?? result.items ?? result.list
      if (!Array.isArray(rows)) throw new Error('画布列表协议无法识别，请更新组件。')
      for (const value of rows) {
        const row = rec(value), id = String(row.workflow_id ?? row.workflowId ?? row.id ?? '')
        if (!id || seen.has(id)) throw new Error('画布分页缺少标识或未推进，请刷新重试。')
        seen.add(id); canvases.push({ id, name: String(row.name || row.title || id), spaceId, url: nadouCanvasWebUrl(id, row) })
      }
      if (rows.length < 100 || result.has_more === false || typeof result.total === 'number' && canvases.length >= result.total) break
      if (page === 99) throw new Error('画布数量超过读取限制。')
    }
  }
  await requireMediaCliIdentity(p, scope)
  return { scope, projectId, spaces, spaceId, canvases, current, manual: p === 'xiaoyunque' }
}
export function parseXiaoyunqueCanvas(value: string): { id: string; url?: string; remoteProjectId?: string } {
  if (/^[A-Za-z0-9_-]{1,200}$/.test(value)) return { id: value }
  let url: URL; try { url = new URL(value) } catch { throw new Error('请输入官方画布链接或画布 ID。') }
  const id = url.searchParams.get('canvasId'), project = url.searchParams.get('projectId')
  if (url.origin !== 'https://xyq.jianying.com' || url.pathname !== '/novel/detail/canvas' || !id || !/^[A-Za-z0-9_-]+$/.test(id) || !project || !/^\d+$/.test(project)) throw new Error('请输入小云雀漫剧画布的完整官方链接。')
  return { id, remoteProjectId: project, url: `https://xyq.jianying.com/novel/detail/canvas?projectId=${project}&canvasId=${id}` }
}
export async function verifyMediaCliCanvas(p: MediaCliProvider, canvas: MediaCliCanvas) {
  if (p === 'xiaoyunque') {
    const data = await runMediaCli(p, ['canvas', 'command', 'run', 'get_snapshot', '--canvas-id', canvas.id, '--team-id', canvas.spaceId, '--input', '{}'], { semantic: true })
    if (data.ok !== true || data.error || !data.data || typeof data.data !== 'object') throw new Error('无法读取此小云雀画布，请核对画布 ID 和空间。')
    return data
  }
  const info = await runMediaCli(p, ['canvas', 'info', '--canvas-id', canvas.id])
  if (String(info.workflow_id) !== canvas.id || String(info.group_id) !== canvas.spaceId) throw new Error('纳逗 Pro 画布归属与所选空间不一致。')
  return runMediaCli(p, ['canvas', 'get', '--canvas-id', canvas.id, '--raw'])
}
export function selectMediaCliCanvas(p: MediaCliProvider, input: MediaCliSelection) {
  return mutation(p, async () => {
    validProject(input.projectId); await requireMediaCliIdentity(p, input.scope)
    const state = await mediaCliCanvases(p, input.projectId, input.spaceId)
    const parsed = p === 'xiaoyunque' ? parseXiaoyunqueCanvas(input.id.trim()) : null
    const known = state.canvases.find(c => c.id === (parsed?.id || input.id))
    const canvas = parsed ? { ...known, ...parsed, name: input.name?.trim() || known?.name || parsed.id, spaceId: input.spaceId } : known
    if (!canvas) throw new Error('该画布不在当前空间列表中。')
    await verifyMediaCliCanvas(p, canvas)
    return saveSelectedMediaCliCanvas(p, input.projectId, input.scope, canvas)
  })
}
async function saveSelectedMediaCliCanvas(p: MediaCliProvider, projectId: string, scope: string, canvas: MediaCliCanvas) {
    if (p === 'nadou') {
      const current = await runMediaCli(p, ['space', 'current'])
      if (String(rec(current.current).id) !== canvas.spaceId) {
        const changed = await runMediaCli(p, ['space', 'use', canvas.spaceId])
        if (String(rec(changed.current).id) !== canvas.spaceId) throw new Error('空间切换结果未确认，请刷新检查，原绑定保持不变。')
      }
    }
    await requireMediaCliIdentity(p, scope)
    const all = bindings(p), previous = all[scope] || { projects: {}, known: [] }
    all[scope] = { projects: { ...previous.projects, [projectId]: canvas }, known: [...previous.known.filter(c => c.id !== canvas.id || c.spaceId !== canvas.spaceId), canvas] }
    writeJsonFileAtomic(file(p, 'canvases.json'), all)
    return canvas
}
export function createMediaCliCanvas(p: MediaCliProvider, input: MediaCliCreate) {
  return mutation(p, async () => {
    validProject(input.projectId); const name = canvasCreationName(input, p === 'xiaoyunque' ? 50 : 200)
    await requireMediaCliIdentity(p, input.scope)
    const state = await mediaCliCanvases(p, input.projectId, input.spaceId)
    if (!input.spaceId || !state.spaces.some(s => s.id === input.spaceId)) throw new Error('请先选择目标空间。')
    const result = await createCanvasOnce(mediaCliRoot(p), { ...input, name }, () => runMediaCli(p,
      p === 'nadou' ? ['canvas', 'create', name, '--group-id', input.spaceId]
        : ['canvas', 'create', '--title', name, '--request-id', input.requestId, '--team-id', input.spaceId, '--wait', '--timeout', '2m'], { timeoutMs: 150_000 }))
    await requireMediaCliIdentity(p, input.scope)
    const id = String(p === 'nadou' ? result.workflow_id || '' : result.canvas_asset_id || '')
    if (!id) throw new Error('创建响应没有返回画布标识，请先刷新列表核对，不要重复新建。')
    if (p === 'nadou' && result.target_verification !== 'MATCHED') throw new Error(`画布 ${id} 已受理，但目标归属未确认；请刷新列表核对，不要重复创建。`)
    const remoteProjectId = p === 'xiaoyunque' ? String(result.project_id || '') : undefined
    if (p === 'xiaoyunque' && (!remoteProjectId || !['ready', 'creating'].includes(String(result.state)))) throw new Error(`画布 ${id} 初始化状态未确认，请在官网核对。`)
    const url = p === 'nadou' ? nadouCanvasWebUrl(id, result) : xiaoyunqueCanvasWebUrl(String(result.web_url || ''), remoteProjectId)
    const canvas: MediaCliCanvas = { id, name, spaceId: input.spaceId, url, ...(remoteProjectId ? { remoteProjectId } : {}) }
    await verifyMediaCliCanvas(p, canvas)
    await saveSelectedMediaCliCanvas(p, input.projectId, input.scope, canvas)
    return { canvas, initializing: p === 'xiaoyunque' && result.state !== 'ready' }
  })
}
export async function mediaCliCanvasUrl(p: MediaCliProvider, input: MediaCliSelection) {
  validProject(input.projectId); await requireMediaCliIdentity(p, input.scope)
  const canvas = bindings(p)[input.scope]?.projects[input.projectId]
  if (!canvas || canvas.id !== input.id || canvas.spaceId !== input.spaceId) throw new Error('当前绑定已改变，请刷新后再打开。')
  await verifyMediaCliCanvas(p, canvas)
  if (p === 'nadou') return nadouCanvasWebUrl(canvas.id, canvas)
  if (!canvas.url) throw new Error('该画布仅保存了 ID，请补充完整官方画布链接后打开。')
  return xiaoyunqueCanvasWebUrl(canvas.url, canvas.remoteProjectId)
}
export async function boundMediaCliCanvas(p: MediaCliProvider, projectId: string, scope: string): Promise<MediaCliCanvas> {
  validProject(projectId); await requireMediaCliIdentity(p, scope)
  const canvas = bindings(p)[scope]?.projects[projectId]
  if (!canvas) throw new Error('请先在设置中为当前项目选择官方画布。')
  await verifyMediaCliCanvas(p, canvas)
  if (p === 'nadou') {
    const current = await runMediaCli(p, ['space', 'current'])
    if (String(rec(current.current).id) !== canvas.spaceId) throw new Error('纳逗 Pro 当前计费空间已切换，请在设置中重新选择该项目的画布。')
  }
  return canvas
}
export async function fetchMediaCliModels(p: MediaCliProvider): Promise<{ models: MediaCliModel[]; skipped: number }> {
  const models: MediaCliModel[] = []; let skipped = 0
  if (p === 'xiaoyunque') {
    for (const kind of ['image', 'video'] as const) {
      const data = await runMediaCli(p, ['model', 'list', '--type', kind, '--refresh'])
      if (!Array.isArray(data.models)) throw new Error('模型列表协议无效，保留原目录。')
      for (const row of data.models) {
        const id = kind === 'image' ? rec(row).name : rec(row).key
        if (typeof id !== 'string' || !id) throw new Error('模型列表缺少真实标识。')
        const detail = await runMediaCli(p, ['model', 'describe', id, '--type', kind])
        const model = xiaoyunqueModel(rec(detail.model), kind)
        if (model) models.push(model); else skipped++
      }
    }
  } else {
    for (const scenario of Object.keys(NADOU_SCENARIOS) as (keyof typeof NADOU_SCENARIOS)[]) {
      const data = await runMediaCli(p, ['model', 'list', '--scenario', scenario])
      if (!Array.isArray(data.models)) throw new Error('模型列表协议无效，保留原目录。')
      for (const row of data.models) {
        if (rec(row).history_only === true || rec(row).disabled === true) { skipped++; continue }
        const id = rec(row).name
        if (typeof id !== 'string' || !id) throw new Error('模型列表缺少真实标识。')
        const result = await runMediaCli(p, ['model', 'schema', id, '--scenario', scenario])
        const model = nadouModel(rec(result.schema), scenario, String(rec(row).label || id))
        if (model) models.push(model); else skipped++
      }
    }
  }
  return { models, skipped }
}
const syncs = new Map<MediaCliProvider, Promise<MediaCliSync>>()
export function syncMediaCliModels(p: MediaCliProvider): Promise<MediaCliSync> {
  if (!syncs.has(p)) syncs.set(p, sync(p).finally(() => { syncs.delete(p) }))
  return syncs.get(p)!
}
async function sync(p: MediaCliProvider): Promise<MediaCliSync> {
  const scope = await requireMediaCliIdentity(p)
  markModelSyncAttempt(mediaCliRoot(p), scope)
  const { models, skipped } = await fetchMediaCliModels(p)
  const prepared = await prepareCatalogApiKey(p, { apiKey: `media-cli-session:${scope}`, enabled: true })
  await requireMediaCliIdentity(p, scope)
  const existing = readCatalog().models.filter(m => m.vendorKey === p), seen = new Set<string>()
  mutateCatalog(tx => {
    tx.upsertVendor(mediaCliVendor(p)); for (const mapping of mediaCliMappings(p)) tx.upsertMapping({ ...mapping, vendorKey: p })
    for (const model of models) {
      const key = mediaCliModelKey(model); if (seen.has(key)) continue; seen.add(key)
      const previous = existing.find(m => m.modelKey === key), meta = rec(previous?.meta)
      const preferred = meta.mediaCliAvailable === false ? meta.mediaCliUserEnabled !== false : previous?.enabled !== false
      tx.upsertModel({ ...previous, modelKey: key, vendorKey: p, labelZh: `${mediaCliVendor(p).name} · ${model.name}`, kind: model.kind, enabled: preferred,
        meta: { ...meta, mediaCliModel: model, mediaCliScope: scope, mediaCliAvailable: true, mediaCliUserEnabled: preferred, mediaCliVersion: MEDIA_CLI_VERSIONS[p] } })
    }
    for (const previous of existing) if (!seen.has(previous.modelKey)) tx.upsertModel({ ...previous, enabled: false, meta: { ...rec(previous.meta), mediaCliAvailable: false, mediaCliUserEnabled: rec(previous.meta).mediaCliAvailable === false ? rec(previous.meta).mediaCliUserEnabled : previous.enabled } })
    tx.upsertApiKey(prepared)
  })
  return { updated: seen.size, skipped }
}
