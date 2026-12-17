import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { writeJsonFileAtomic } from '../jsonFile'
import { clearModelCatalogVendorApiKey, mutateCatalog, prepareCatalogApiKey, readCatalog } from './catalogStore'
import { canvasCreationName, createCanvasOnce } from './canvasCreation'
import { cliRecord as rec } from './mediaCliContract'
import { validProject } from './mediaCliService'
import { decryptApiKeyRecord } from './secrets'
import type { Model } from './types'
import { UPDREAM_VENDOR_SEED, UPDREAM_MAPPINGS } from './updreamCatalog'
import {
  UPDREAM_VENDOR, type UpdreamCanvas, type UpdreamCanvasInput, type UpdreamCanvasState,
  type UpdreamLoginInput, type UpdreamStatus, type UpdreamSync,
} from './updreamContract'
import { UPDREAM_BASE_URL, UPDREAM_VERSION, updreamInstallation, updreamRoot } from './updreamInstaller'
import {
  assertUpdreamIdentity, clearUpdreamAccount, hasUpdreamAccount, initializeUpdreamIdentity, makeUpdreamIdentity,
  runUpdreamCli, safeUpdreamError, saveUpdreamAccount, UpdreamCommandError, updreamIdentity, type UpdreamIdentity,
} from './updreamProcess'
import { parseUpdreamModels, updreamArchetype, updreamModelKey, type UpdreamModel } from './updreamSchema'

const marker = (scope: string) => 'updream-session:' + scope
const loginMessage = '请在设置中连接 Updream 账号。'

function managedCatalog() {
  const catalog = readCatalog()
  const vendor = catalog.vendors.find(row => row.key === UPDREAM_VENDOR)
  const key = catalog.apiKeysByVendor[UPDREAM_VENDOR]
  const conflict = (vendor && vendor.baseUrlHint !== 'local://updream')
    || (key && !/^updream-session:[0-9a-f]{64}$/.test(decryptApiKeyRecord(key)))
    || catalog.mappings.some(row => row.vendorKey !== UPDREAM_VENDOR && UPDREAM_MAPPINGS.some(mapping => mapping.id === row.id))
  if (conflict) throw new Error('已有同名的自定义 Updream 连接或模型配置，请先更改自定义连接的标识。')
  return catalog
}

function clearMarker() {
  const catalog = readCatalog()
  const key = catalog.apiKeysByVendor[UPDREAM_VENDOR]
  if (catalog.vendors.some(row => row.key === UPDREAM_VENDOR && row.baseUrlHint === 'local://updream') &&
    /^updream-session:[0-9a-f]{64}$/.test(decryptApiKeyRecord(key))) clearModelCatalogVendorApiKey(UPDREAM_VENDOR)
}

function initialStatus(): UpdreamStatus {
  return {
    installed: false, version: '', loggedIn: false, scope: '', backend: UPDREAM_BASE_URL,
    state: 'unauthenticated', message: '', configured: hasUpdreamAccount(), modelsInitialized: false,
  }
}

async function account(identity: UpdreamIdentity) {
  const data = await runUpdreamCli(['auth', 'status'], identity)
  if (data.authenticated !== true || data.base_url !== UPDREAM_BASE_URL) {
    throw new UpdreamCommandError('Updream 密钥验证失败，请重新连接。', 'AUTH_INVALID')
  }
  const user = rec(data.user)
  const id = user.id ?? user.user_id
  if (!(typeof id === 'string' && id.trim()) && !Number.isSafeInteger(id)) throw new Error('Updream 未返回可核实的账号标识。')
  const accountId = String(id)
  const connected = makeUpdreamIdentity(identity.apiKey, identity.teamId, accountId)
  const credits = rec(data.credits)
  const balance = credits.balance_credits
  const tier = rec(credits.membership).tier
  const info: UpdreamStatus = {
    ...initialStatus(), installed: true, version: UPDREAM_VERSION, loggedIn: true, configured: true,
    scope: connected.scope, teamId: identity.teamId, state: 'authenticated',
    accountName: String(user.username || user.nickname || accountId),
    points: balance != null && String(balance).trim() && Number.isFinite(Number(balance)) ? Number(balance) : undefined,
    tier: typeof tier === 'string' ? tier : undefined,
  }
  return { info, connected, accountId }
}

export async function updreamStatus(): Promise<UpdreamStatus> {
  const base = initialStatus()
  let identity: UpdreamIdentity | undefined
  try {
    const installed = await updreamInstallation()
    if (installed) Object.assign(base, { installed: true, version: installed.version, needsUpdate: installed.needsUpdate })
    if (installed?.needsUpdate) return { ...base, state: 'unavailable', message: '请更新 Updream 组件并重试。' }
    if (!installed || !base.configured) return base
    await initializeUpdreamIdentity()
    identity = updreamIdentity()
    if (!identity.scope) return initialStatus()
    base.teamId = identity.teamId
    const { info } = await account(identity)
    assertUpdreamIdentity(identity.scope)
    if (info.scope !== identity.scope) throw new Error('Updream 账号已变更，请重新连接。')
    const record = managedCatalog().apiKeysByVendor[UPDREAM_VENDOR]
    info.modelsInitialized = decryptApiKeyRecord(record) === marker(info.scope)
    return info
  } catch (error) {
    const invalid = error instanceof UpdreamCommandError && error.code === 'AUTH_INVALID'
    if (invalid && identity) {
      const current = updreamIdentity()
      if (identity.apiKey === current.apiKey && identity.scope === current.scope) clearMarker()
    }
    return { ...base, state: invalid ? 'unauthenticated' : 'unavailable', message: safeUpdreamError(error) }
  }
}

// Serialize local settings writes. Generation tasks capture their own identity and never switch accounts.
let activeWrite: Promise<unknown> | undefined
async function change<T>(action: () => Promise<T>): Promise<T> {
  if (activeWrite) throw new Error('Updream 连接或项目操作正在进行，请稍候。')
  const result = action()
  activeWrite = result
  try { return await result } finally { activeWrite = undefined }
}

export function updreamLogin(input: UpdreamLoginInput) {
  return change(async () => {
    if (typeof input?.apiKey !== 'string' || input.teamId != null && typeof input.teamId !== 'string') {
      throw new Error('请检查 Updream 密钥和团队 ID。')
    }
    managedCatalog()
    await initializeUpdreamIdentity()
    const key = input.apiKey.trim() || updreamIdentity().apiKey
    const candidate = makeUpdreamIdentity(key, input.teamId?.trim() ?? '')
    const { info, connected, accountId } = await account(candidate)
    // A personal API key can be valid even if its team project access is denied.
    if (connected.teamId) await projectPage(connected, 1, 1)
    await saveUpdreamAccount(connected, accountId, clearMarker)
    return info
  })
}

export function updreamLogout() {
  return change(async () => {
    clearMarker()
    await clearUpdreamAccount()
  })
}

async function currentIdentity() {
  await initializeUpdreamIdentity()
  const identity = updreamIdentity()
  if (!identity.scope) throw new Error(loginMessage)
  return identity
}

async function selectedIdentity(scope: string) {
  await initializeUpdreamIdentity()
  return assertUpdreamIdentity(scope)
}

const directories = { image: '图片', video: '视频', audio: '语音', music: '音乐', text: '文字' } as const
type Directory = keyof typeof directories

let syncing: { identity: UpdreamIdentity; promise: Promise<UpdreamSync> } | undefined
export async function syncUpdreamModels(): Promise<UpdreamSync> {
  const identity = await currentIdentity()
  managedCatalog()
  if (syncing?.identity.scope === identity.scope && syncing.identity.apiKey === identity.apiKey) return syncing.promise
  const promise = synchronize(identity)
  syncing = { identity, promise }
  try { return await promise } finally { if (syncing?.promise === promise) syncing = undefined }
}

async function synchronize(identity: UpdreamIdentity): Promise<UpdreamSync> {
  const types = Object.keys(directories) as Directory[]
  const results = await Promise.allSettled(types.map(async type => {
    const directory = await runUpdreamCli(['model', 'list', '--type', type], identity)
    return parseUpdreamModels(type, directory)
  }))
  const keep = new Set<string>()
  const ready = new Map<string, UpdreamModel>()
  const warnings: string[] = []
  let skipped = 0, restricted = 0
  for (const [index, result] of results.entries()) {
    const type = types[index]
    if (result.status === 'rejected') {
      const error = result.reason
      if (error instanceof UpdreamCommandError && error.code === 'AUTH_INVALID') throw error
      if (error instanceof UpdreamCommandError && error.code === 'PERMISSION_DENIED') {
        warnings.push(directories[type] + '模型未获授权')
        restricted++
      } else {
        warnings.push(directories[type] + '目录读取失败，已保留原目录')
        keep.add(type)
      }
      continue
    }
    for (const model of result.value) {
      const key = updreamModelKey(model)
      if (ready.has(key) || model.kind !== 'text' && !updreamArchetype(key, { updreamModel: model })) { skipped++; continue }
      ready.set(key, model)
    }
  }
  if (!ready.size && keep.size) throw new Error('Updream 目录未同步。' + warnings.join('。'))
  const prepared = await prepareCatalogApiKey(UPDREAM_VENDOR, { apiKey: marker(identity.scope), enabled: true })
  if (assertUpdreamIdentity(identity.scope).apiKey !== identity.apiKey) throw new Error('Updream 密钥已变更，请重新同步。')
  const current = managedCatalog()
  const previous = new Map(current.models.filter(row => row.vendorKey === UPDREAM_VENDOR).map(row => [row.modelKey, row]))
  const vendorMeta = rec(current.vendors.find(v => v.key === UPDREAM_VENDOR)?.meta)
  // Canvas text generation is asynchronous and project-scoped. Never advertise it as a generic chat API.
  const textModels: Model[] = keep.has('text') && Array.isArray(vendorMeta.updreamTextModels)
    ? vendorMeta.updreamTextModels.filter(row => row?.kind === 'text' && rec(row.meta).updreamScope === identity.scope)
    : []
  const now = new Date().toISOString()
  mutateCatalog(tx => {
    for (const mapping of UPDREAM_MAPPINGS) tx.upsertMapping({ ...mapping, vendorKey: UPDREAM_VENDOR })
    for (const [modelKey, model] of ready) {
      const old = previous.get(modelKey)
      const meta = rec(old?.meta)
      const enabled = meta.updreamAvailable === false ? meta.updreamUserEnabled !== false : old?.enabled !== false
      const row = {
        ...old, modelKey, kind: model.kind, labelZh: 'Updream · ' + model.name, vendorKey: UPDREAM_VENDOR, enabled,
        meta: { ...meta, updreamModel: model, updreamScope: identity.scope, updreamAvailable: true, updreamUserEnabled: enabled },
      }
      if (model.kind === 'text') textModels.push({ ...row, createdAt: now, updatedAt: now })
      else tx.upsertModel(row)
    }
    tx.upsertVendor({ ...UPDREAM_VENDOR_SEED, meta: { ...vendorMeta, updreamTextModels: textModels } })
    for (const old of previous.values()) {
      if (ready.has(old.modelKey)) continue
      const meta = rec(old.meta)
      if (meta.updreamScope === identity.scope && keep.has(String(rec(meta.updreamModel).type))) continue
      tx.upsertModel({
        ...old, enabled: false,
        meta: { ...meta, updreamAvailable: false, updreamUserEnabled: meta.updreamAvailable === false ? meta.updreamUserEnabled : old.enabled },
      })
    }
    tx.upsertApiKey(prepared)
  })
  return { updated: ready.size, restricted, skipped, message: warnings.join('。') }
}

type Bindings = Record<string, Record<string, UpdreamCanvas>>
const bindingFile = () => path.join(updreamRoot(), 'canvases.json')
function bindings(): Bindings {
  if (!fs.existsSync(bindingFile())) return {}
  return JSON.parse(fs.readFileSync(bindingFile(), 'utf8')) as Bindings
}

function project(value: unknown): UpdreamCanvas {
  const row = rec(value)
  const raw = row.project_id
  if (typeof raw !== 'string' && !Number.isSafeInteger(raw) || !/^[1-9]\d{0,19}$/.test(String(raw))) {
    throw new Error('Updream 项目缺少可验证的项目编号，请刷新后重试。')
  }
  return { id: String(raw), name: String(row.name || row.title || raw) }
}

async function projectPage(identity: UpdreamIdentity, page: number, size: number) {
  const data = await runUpdreamCli(['project', 'list', '--page', String(page), '--size', String(size)], identity)
  const rows = data.projects ?? data.items ?? data.data ?? data.list
  if (!Array.isArray(rows)) throw new Error('Updream 项目列表响应无法识别。')
  return { rows: rows.map(project), total: data.total, hasMore: data.has_more }
}

async function projects(identity: UpdreamIdentity): Promise<UpdreamCanvas[]> {
  const result = new Map<string, UpdreamCanvas>()
  const size = 100
  for (let page = 1; page <= 100; page++) {
    const { rows, hasMore, total } = await projectPage(identity, page, size)
    for (const item of rows) {
      if (result.has(item.id)) throw new Error('Updream 项目列表分页未推进，请稍后刷新。')
      result.set(item.id, item)
    }
    const done = typeof total === 'number' ? result.size >= total : hasMore === false || (hasMore == null && rows.length < size)
    if (done) return [...result.values()]
    if (!rows.length) break
  }
  throw new Error('Updream 项目列表未完整返回，请稍后刷新。')
}

export function updreamBoundCanvas(projectId: string, scope: string): UpdreamCanvas | null {
  validProject(projectId)
  assertUpdreamIdentity(scope)
  const saved = bindings()[scope]
  return saved && Object.hasOwn(saved, projectId) ? saved[projectId] : null
}

export async function updreamCanvases(projectId: string): Promise<UpdreamCanvasState> {
  validProject(projectId)
  const identity = await currentIdentity()
  const canvases = await projects(identity)
  const saved = updreamBoundCanvas(projectId, identity.scope)
  const live = canvases.find(item => item.id === saved?.id)
  return { projectId, scope: identity.scope, canvases, current: live ?? saved, missing: Boolean(saved && !live) }
}

async function bind(input: UpdreamCanvasInput, identity: UpdreamIdentity, id: string, canvases: UpdreamCanvas[]) {
  const response = await runUpdreamCli(['project', 'get', id], identity)
  const current = project(response.project ?? response)
  if (current.id !== id) throw new Error('Updream 返回的项目与选择不一致，请刷新重试。')
  assertUpdreamIdentity(input.scope)
  const all = bindings()
  all[input.scope] = { ...all[input.scope], [input.projectId]: current }
  writeJsonFileAtomic(bindingFile(), all)
  return {
    scope: input.scope, projectId: input.projectId, current, missing: false,
    canvases: [current, ...canvases.filter(item => item.id !== id)],
  }
}

export function selectUpdreamCanvas(input: UpdreamCanvasInput) {
  return change(async () => {
    validProject(input.projectId)
    const identity = await selectedIdentity(input.scope)
    const canvases = await projects(identity)
    const found = canvases.find(item => item.id === input.id)
    if (!found) throw new Error('该项目不在当前 Updream 空间中，请刷新后重新选择。')
    return bind(input, identity, found.id, canvases)
  })
}

export function createUpdreamCanvas(input: UpdreamCanvasInput) {
  return change(async () => {
    validProject(input.projectId)
    const identity = await selectedIdentity(input.scope)
    const target = { ...input, name: input.name || '', requestId: input.requestId ?? randomUUID() }
    const name = canvasCreationName(target, 100)
    const canvases = await projects(identity)
    const result = await createCanvasOnce(updreamRoot(), { ...target, name }, async () => {
      const created = await runUpdreamCli(['project', 'create', '--name', name], identity)
      const { id } = project(created.project ?? created)
      return { id }
    })
    return bind(input, identity, String(result.id), canvases)
  })
}

export async function updreamCanvasUrl(input: UpdreamCanvasInput): Promise<string> {
  const identity = await selectedIdentity(input.scope)
  const current = updreamBoundCanvas(input.projectId, input.scope)
  if (!current || input.id !== current.id) throw new Error('当前 Updream 项目绑定已变化，请刷新。')
  const data = await runUpdreamCli(['project', 'open', current.id], identity)
  assertUpdreamIdentity(input.scope)
  const expected = 'https://www.updream.cn/canvas?project=' + current.id
  if (data.url !== expected || String(data.project_id) !== current.id) throw new Error('Updream 项目地址验证失败。')
  return expected
}
