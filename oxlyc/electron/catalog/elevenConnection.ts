import { readCatalog } from './catalogStore'
import { writeCatalog } from './catalogPersistence'
import { activeElevenCli, clearElevenVoiceCache } from './elevenAccount'
import { assertElevenIdle, elevenFingerprint } from './elevenAccess'
import { ensureElevenCli, elevenCliCancelLogin, elevenCliIdentity, elevenCliInstalled, elevenCliLogin } from './elevenCliRuntime'
import { elevenLabsCredential, syncMusicCredentialToCatalog } from './elevenLabsCatalog'
import { refreshElevenLabsModels } from './elevenLabsRemote'
import { ELEVENLABS_VENDOR, ELEVENLABS_ORIGIN } from './elevenLabsSchema'
import { decryptApiKeyRecord } from './secrets'
import type { ElevenConnectionAction, ElevenConnectionView } from './elevenConnectionContract'
import type { CatalogState } from './types'

type Connection = NonNullable<CatalogState['elevenConnection']>
const actions = new Set<ElevenConnectionAction>(['status', 'login', 'cancel', 'refresh', 'api', 'cli', 'disconnect'])
let changing = false
function newLoginAttempt() {
  const controller = new AbortController()
  const cancelled = new Promise<null>(resolve => controller.signal.addEventListener('abort', () => resolve(null), { once: true }))
  return { controller, cancelled }
}
let loginAttempt: ReturnType<typeof newLoginAttempt> | undefined

function view(state: CatalogState, message?: string): ElevenConnectionView {
  const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR)
  const account = state.elevenConnection?.account
  return {
    mode: state.elevenConnection?.mode === 'cli' ? 'cli' : 'api',
    hasApiKey: Boolean(vendor?.hasApiKey), enabled: vendor?.enabled ?? true,
    installed: elevenCliInstalled(), connected: Boolean(account?.fingerprint),
    account: account?.label, message,
  }
}

function save(state: CatalogState, next: Connection) {
  const previous = state.elevenConnection
  const changed = (previous?.mode ?? 'api') !== next.mode ||
    (next.mode === 'cli' && previous?.account?.fingerprint !== next.account?.fingerprint)
  if (changed) {
    assertElevenIdle()
    clearElevenVoiceCache(state)
  }
  state.elevenConnection = next
  writeCatalog(state)
  return changed
}

function requireOfficialVendor(state: CatalogState) {
  const vendor = state.vendors.find(v => v.key === ELEVENLABS_VENDOR)
  if (!vendor) throw new Error('ElevenLabs 接入已移除，请重新打开音乐设置。')
  if (new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin !== ELEVENLABS_ORIGIN)
    throw new Error('请先在模型接入中恢复 ElevenLabs 官方地址。')
}

async function change(action: ElevenConnectionAction) {
  if (action === 'login') await syncMusicCredentialToCatalog()
  let state = readCatalog()
  const previous = state.elevenConnection || { mode: 'api' as const }
  if (action === 'disconnect') {
    save(state, { mode: previous.mode })
    return '已断开 Dopi 的 CLI 连接，保留本机官方 CLI 登录和已保存的 API Key。'
  }
  if (action === 'refresh' && !previous.account) return '请先连接 ElevenLabs 账号。'
  requireOfficialVendor(state)
  let next: Connection
  if (action === 'api') {
    if (!view(state).hasApiKey || !decryptApiKeyRecord(state.apiKeysByVendor[ELEVENLABS_VENDOR]))
      throw new Error('请先保存并启用 ElevenLabs API Key。')
    next = { ...previous, mode: 'api' }
  } else {
    if (action === 'cli' && !previous.account) throw new Error('请先登录 ElevenLabs CLI。')
    const attempt = loginAttempt
    // Repair a missing or damaged component on explicit login. Check the existing
    // system OAuth session before opening the browser, including on a new install.
    if (attempt) await Promise.race([ensureElevenCli(), attempt.cancelled])
    const check = () => attempt ? Promise.race([elevenCliIdentity(), attempt.cancelled]) : elevenCliIdentity()
    if (attempt?.controller.signal.aborted) return '已取消登录。'
    let identity = await check()
    if (attempt && !identity && !attempt.controller.signal.aborted) {
      await elevenCliLogin()
      if (!attempt.controller.signal.aborted) identity = await check()
    }
    if (attempt?.controller.signal.aborted) return '已取消登录。'
    // Re-read after browser login. A concurrent key save must never be discarded.
    state = readCatalog()
    requireOfficialVendor(state)
    const account = identity && { fingerprint: elevenFingerprint(identity.id), label: identity.label }
    if (!account || (action !== 'login' && previous.account?.fingerprint !== account.fingerprint)) {
      save(state, { mode: previous.mode })
      return 'CLI 登录已失效或账号已变更，请重新连接。当前通道未切换。'
    }
    const activate = action === 'cli' || (action === 'login' && !view(state).hasApiKey)
    next = { mode: activate ? 'cli' : previous.mode, account }
  }
  const changed = save(state, next)
  loginAttempt = undefined
  if (!view(state).enabled) return '已保存，请在模型接入中启用 ElevenLabs。'
  if (next.mode === 'api' && action !== 'api') return 'CLI 账号已连接，当前仍使用 API Key。'
  const selected = next.mode === 'api' ? 'API Key' : 'CLI 账号'
  if (!changed && action !== 'login' && action !== 'refresh') return '当前使用 ' + selected + '。'
  elevenLabsCredential()
  const result = await refreshElevenLabsModels()
  return '当前使用 ' + selected + '。' + result.message
}

export async function handleElevenConnection(raw: unknown): Promise<ElevenConnectionView> {
  if (!actions.has(raw as ElevenConnectionAction)) throw new Error('不支持的 ElevenLabs 连接操作。')
  const action = raw as ElevenConnectionAction
  if (action === 'status') return view(readCatalog())
  if (action === 'cancel') {
    if (!loginAttempt) return view(readCatalog(), changing ? '账号已连接，正在刷新模型。' : undefined)
    loginAttempt.controller.abort()
    elevenCliCancelLogin()
    return view(readCatalog(), '已取消登录。')
  }
  if (changing) throw new Error('正在更新 ElevenLabs 连接，请稍候。')
  if (action !== 'login' || activeElevenCli(readCatalog())) assertElevenIdle()
  changing = true
  if (action === 'login') loginAttempt = newLoginAttempt()
  try {
    const message = await change(action)
    return view(readCatalog(), message)
  } catch (error) {
    if (loginAttempt?.controller.signal.aborted) return view(readCatalog(), '已取消登录。')
    throw error
  } finally {
    changing = false
    loginAttempt = undefined
  }
}
