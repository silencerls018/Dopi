import { uiText } from '../i18n/uiText'
import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { clearModelCatalogVendorApiKey, mutateCatalog, prepareCatalogApiKey, readCatalog } from './catalogStore'
import { OIIOII_VENDOR_SEED, OIIOII_MAPPINGS } from './oiioiiCatalog'
import { OIIOII_VENDOR, type OiioiiCanvas, type OiioiiCanvasInput, type OiioiiCanvasState, type OiioiiStatus, type OiioiiSync } from './oiioiiContract'
import { oiioiiAllowed, oiioiiArchetype, oiioiiModelKey, parseOiioiiModel } from './oiioiiSchema'
import { assertOiioiiIdentity, oiioiiIdentity, oiioiiInstalledVersion, OIIOII_VERSION, oiioiiRoot, resolveOiioiiInstallation, runOiioiiCli, safeOiioiiError, type OiioiiIdentity } from './oiioiiProcess'

const bindingsPath = () => path.join(oiioiiRoot(), 'canvases.json')
type Bindings = Record<string, Record<string, OiioiiCanvas>>
function bindings(): Bindings {
  if (!fs.existsSync(bindingsPath())) return {}
  return JSON.parse(fs.readFileSync(bindingsPath(), 'utf8')) as Bindings
}
function projectId(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 240 || ['__proto__', 'constructor', 'prototype'].includes(value)) throw new Error('请先打开本地项目，再为该项目选择 OiiOii 画布。')
  return value
}
export async function oiioiiStatus(): Promise<OiioiiStatus> {
  const installed = resolveOiioiiInstallation()
  const base: OiioiiStatus = { installed: Boolean(installed), loggedIn: false, version: '', scope: '', backend: 'https://api.oiioii.ai', state: 'unauthenticated', message: '' }
  try {
    const identity = oiioiiIdentity(); base.scope = identity.scope; base.backend = identity.baseUrl
    if (installed) { base.version = oiioiiInstalledVersion(installed); base.needsUpdate = base.version !== OIIOII_VERSION }
    const saved = readCatalog().models.filter(model => model.vendorKey === OIIOII_VENDOR)
    if (!identity.scope || saved.some(model => (model.meta as { oiioiiScope?: string })?.oiioiiScope !== identity.scope)) clearModelCatalogVendorApiKey(OIIOII_VENDOR)
    if (base.needsUpdate) return { ...base, state: 'unavailable', message: uiText('updateOiioiiToUseTheVerifiedCompatibleOfficial') }
    if (!installed || !identity.scope) return base
    const balance = await runOiioiiCli(['points', 'balance'], identity)
    assertOiioiiIdentity(identity.scope)
    return { ...base, loggedIn: true, state: 'authenticated', tier: String(balance.tier || ''), points: typeof balance.points === 'number' ? balance.points : undefined }
  } catch (error) {
    const invalid = /API_KEY_INVALID|unauthorized|invalid.*(?:key|token)|未登录/i.test(safeOiioiiError(error) + String((error as { code?: string }).code))
    if (invalid) clearModelCatalogVendorApiKey(OIIOII_VENDOR)
    return { ...base, state: invalid ? 'unauthenticated' : 'unavailable', message: safeOiioiiError(error) }
  }
}
let login: Promise<OiioiiStatus> | undefined
export function oiioiiLogin(): Promise<OiioiiStatus> {
  if (!login) login = (async () => {
    await runOiioiiCli(['auth', 'login'], undefined, 300_000)
    const status = await oiioiiStatus()
    if (!status.loggedIn) throw new Error(status.message || 'OiiOii 授权完成后未能验证账号，请刷新重试。')
    return status
  })().finally(() => { login = undefined })
  return login
}
export async function oiioiiLogout(): Promise<void> {
  if (login) throw new Error('请先完成或关闭浏览器中的 OiiOii 授权。')
  if (process.env.OIIOII_API_KEY) throw new Error('当前 OiiOii 登录由环境变量提供，请移除 OIIOII_API_KEY 后重启应用。')
  await runOiioiiCli(['auth', 'logout'])
  clearModelCatalogVendorApiKey(OIIOII_VENDOR)
}
let syncing: Promise<OiioiiSync> | undefined
export function syncOiioiiModels(): Promise<OiioiiSync> {
  if (!syncing) syncing = sync().finally(() => { syncing = undefined })
  return syncing
}
async function sync(): Promise<OiioiiSync> {
  const identity = oiioiiIdentity(); assertOiioiiIdentity(identity.scope)
  const [catalog, balance] = await Promise.all([runOiioiiCli(['inspect', 'models'], identity), runOiioiiCli(['points', 'balance'], identity)])
  if (!Array.isArray(catalog.models)) throw new Error('OiiOii 模型目录响应无效，保留原有目录。')
  const models = catalog.models.map(parseOiioiiModel).filter(model => model !== null)
  if (catalog.models.length && !models.length) throw new Error('OiiOii 模型协议暂不兼容，保留原有目录。')
  const prepared = await prepareCatalogApiKey(OIIOII_VENDOR, { apiKey: `oiioii-session:${identity.scope}`, enabled: true })
  assertOiioiiIdentity(identity.scope)
  const existing = readCatalog().models.filter(model => model.vendorKey === OIIOII_VENDOR)
  const seen = new Set<string>(); let updated = 0, restricted = 0, skipped = catalog.models.length - models.length
  mutateCatalog(tx => {
    tx.upsertVendor(OIIOII_VENDOR_SEED)
    for (const mapping of OIIOII_MAPPINGS) tx.upsertMapping({ ...mapping, vendorKey: OIIOII_VENDOR })
    for (const row of models) {
      const modelKey = oiioiiModelKey(row)
      if (seen.has(modelKey)) continue
      if (!oiioiiArchetype(modelKey, { oiioiiModel: row })) { skipped++; continue }
      seen.add(modelKey)
      const previous = existing.find(model => model.modelKey === modelKey)
      const previousMeta = (previous?.meta || {}) as Record<string, unknown>
      const preferred = previousMeta.oiioiiAvailable === false ? previousMeta.oiioiiUserEnabled !== false : previous?.enabled !== false
      const allowed = oiioiiAllowed(row, balance)
      if (!allowed) restricted++; else updated++
      tx.upsertModel({ ...previous, modelKey, vendorKey: OIIOII_VENDOR, labelZh: `OiiOii · ${row.name}${row.variant && !row.name.toLowerCase().includes(row.variant.toLowerCase()) ? ` · ${row.variant}` : ''}`,
        kind: row.domain, enabled: allowed && preferred, meta: { ...previousMeta, oiioiiModel: row, oiioiiScope: identity.scope, oiioiiAvailable: allowed, oiioiiUserEnabled: preferred } })
    }
    for (const previous of existing) if (!seen.has(previous.modelKey)) {
      const meta = (previous.meta || {}) as Record<string, unknown>
      tx.upsertModel({ ...previous, enabled: false, meta: { ...meta, oiioiiAvailable: false, oiioiiUserEnabled: meta.oiioiiAvailable === false ? meta.oiioiiUserEnabled : previous.enabled } })
    }
    tx.upsertApiKey(prepared)
  })
  return { updated, restricted, skipped }
}
async function list(identity: OiioiiIdentity): Promise<OiioiiCanvas[]> {
  const result = new Map<string, OiioiiCanvas>(), cursors = new Set<string>(); let cursor = ''
  for (let page = 0; page < 100; page++) {
    const data = await runOiioiiCli(['workspaces', 'list', '--limit', '50', ...(cursor ? ['--cursor', cursor] : [])], identity)
    if (!Array.isArray(data.workspaces)) throw new Error('OiiOii 画布列表响应无效。')
    for (const row of data.workspaces as Record<string, unknown>[]) {
      if (typeof row.workspace_id !== 'string') throw new Error('OiiOii 画布缺少标识。')
      result.set(row.workspace_id, { id: row.workspace_id, name: String(row.name || row.workspace_id) })
    }
    if (data.has_more === true && !data.next_cursor) throw new Error('OiiOii 画布列表分页缺少游标，请刷新重试。')
    if (data.has_more === false || !data.next_cursor) { assertOiioiiIdentity(identity.scope); return [...result.values()] }
    cursor = String(data.next_cursor)
    if (cursors.has(cursor)) throw new Error('OiiOii 画布列表分页未推进，请稍后重试。')
    cursors.add(cursor)
  }
  throw new Error('OiiOii 画布数量超过单次读取限制。')
}
export async function oiioiiCanvases(localProjectId: string): Promise<OiioiiCanvasState> {
  const id = projectId(localProjectId), identity = oiioiiIdentity(); assertOiioiiIdentity(identity.scope)
  const canvases = await list(identity), current = bindings()[identity.scope]?.[id] || null
  return { scope: identity.scope, projectId: id, canvases, current, missing: Boolean(current && !canvases.some(row => row.id === current.id)) }
}
export async function selectOiioiiCanvas(input: OiioiiCanvasInput): Promise<OiioiiCanvasState> {
  assertOiioiiIdentity(input.scope)
  const state = await oiioiiCanvases(input.projectId)
  const current = state.canvases.find(row => row.id === input.id)
  if (!current) throw new Error('该画布不在当前账号列表中，请刷新后重新选择。')
  assertOiioiiIdentity(input.scope)
  const all = bindings(); all[input.scope] = { ...all[input.scope], [projectId(input.projectId)]: current }
  writeJsonFileAtomic(bindingsPath(), all)
  return { ...state, current, missing: false }
}
export async function createOiioiiCanvas(input: OiioiiCanvasInput): Promise<OiioiiCanvasState> {
  projectId(input.projectId)
  const identity = assertOiioiiIdentity(input.scope), name = String(input.name || '').trim()
  if (!name || name.length > 200) throw new Error('请输入 1–200 个字符的画布名称。')
  const result = await runOiioiiCli(['workspace', 'create', '--name', name, '--language', 'zh'], identity)
  if (typeof result.workspace_id !== 'string') throw new Error('OiiOii 未返回新画布标识，请刷新列表确认，避免重复创建。')
  return selectOiioiiCanvas({ ...input, id: result.workspace_id })
}
export async function oiioiiCanvasUrl(input: OiioiiCanvasInput): Promise<string> {
  const identity = assertOiioiiIdentity(input.scope), state = await oiioiiCanvases(input.projectId)
  if (!input.id || !state.canvases.some(canvas => canvas.id === input.id)) throw new Error('请重新选择可用的 OiiOii 画布。')
  const data = await runOiioiiCli(['workspace', 'open', input.id, '--no-browser'], identity)
  const url = new URL(String(data.url || ''))
  if (url.protocol !== 'https:' || !['oiioii.ai', 'www.oiioii.ai', 'oiioii.tv', 'www.oiioii.tv'].includes(url.hostname) || url.pathname !== `/space/${input.id}`) throw new Error('OiiOii 返回的画布地址无效。')
  return url.href
}
