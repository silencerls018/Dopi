import { setTimeout as sleep } from 'node:timers/promises'
import { net, type WebContents } from 'electron'
import type { PromptQrAction, PromptQrResult } from '../shared/promptSyncSetup'
import { loginPromptSync } from './promptSyncAccount'
import { validatePromptSyncRemote } from './promptSyncTarget'

const CNB_ORIGIN = 'https://cnb.cool'
const VERIFY_PATH = '/oauth2/device/verify'
// Keep the public OAuth client used by the CNB CLI. The device flow needs no client secret.
const CLIENT_ID = 'cnb_cli'
const DEFAULT_POLL_INTERVAL = 5_000
const EXPIRED = 'CNB 授权二维码已过期，请重新扫码。'

class TemporaryCnbError extends Error {
  constructor(message: string, readonly retryAfterMs = 0) { super(message) }
}

function secondsToMs(value: unknown): number {
  return typeof value === 'number' && Number.isSafeInteger(value * 1000) && value > 0 ? value * 1000 : 0
}

function retryAfterMs(header: string | null): number {
  if (!header) return 0
  if (/^\d+$/.test(header)) return secondsToMs(Number(header))
  return Math.max(0, (Date.parse(header) || 0) - Date.now())
}

async function requestCnb(path: '/oauth2/device/auth' | '/oauth2/token', fields: Record<string, string>, signal: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  const requestSignal = AbortSignal.any([signal, timeout])
  let response: Response
  try {
    response = await net.fetch(CNB_ORIGIN + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: CLIENT_ID, ...fields }).toString(),
      credentials: 'omit',
      redirect: 'error',
      signal: requestSignal,
    })
  } catch {
    signal.throwIfAborted()
    throw new TemporaryCnbError(timeout.aborted
      ? '连接 CNB 授权服务超时。请检查网络或通过「登录仓库」使用访问令牌。'
      : '无法连接 CNB 授权服务。请检查网络或代理设置，也可通过「登录仓库」使用访问令牌。')
  }
  if (response.status === 429 || response.status >= 500) {
    void response.body?.cancel().catch(() => {})
    const retry = retryAfterMs(response.headers.get('retry-after'))
    if (response.status === 429) {
      throw new TemporaryCnbError('CNB 授权请求过于频繁，请稍后再扫码。', Math.max(DEFAULT_POLL_INTERVAL, retry))
    }
    throw new TemporaryCnbError(`CNB 授权服务暂时不可用（HTTP ${response.status}）。可稍后扫码或通过「登录仓库」使用访问令牌。`, retry)
  }
  const data: unknown = await response.json().catch(() => undefined)
  signal.throwIfAborted()
  if (timeout.aborted) throw new TemporaryCnbError('CNB 授权服务响应超时，请检查网络后重试。')
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`CNB 授权服务返回了无法识别的响应（HTTP ${response.status}）。可通过「登录仓库」使用访问令牌。`)
  }
  return { ok: response.ok, status: response.status, data: data as Record<string, unknown> }
}

function verificationLink(data: Record<string, unknown>): string | undefined {
  const complete = data.verification_uri_complete
  const value = complete ?? data.verification_uri
  if (typeof value !== 'string') return
  try {
    const url = new URL(value)
    if (url.origin !== CNB_ORIGIN || url.pathname !== VERIFY_PATH || url.username || url.password || url.hash) return
    if (!complete && typeof data.user_code === 'string' && data.user_code) url.searchParams.set('user_code', data.user_code)
    if (url.searchParams.get('user_code')) return url.href
  } catch { return undefined }
}

function deviceSession(sender: WebContents, remote: string, id: string) {
  const abort = new AbortController()
  const owner = sender.id
  let timer: NodeJS.Timeout | undefined
  let deviceCode = ''
  let expiresAt = 0
  let interval = DEFAULT_POLL_INTERVAL
  let nextPollAt = 0
  let failures = 0
  let checking = false
  const nextPollDelay = () => Math.max(0, Math.min(nextPollAt, expiresAt) - Date.now())

  function close() {
    if (abort.signal.aborted) return
    abort.abort()
    deviceCode = ''
    clearTimeout(timer)
    if (sessions.get(owner)?.id === id) sessions.delete(owner)
    sender.removeListener('destroyed', close)
    sender.removeListener('did-navigate', close)
  }
  sender.once('destroyed', close)
  sender.once('did-navigate', close)

  async function start() {
    const link = await requestCnb('/oauth2/device/auth', {}, abort.signal).catch(async error => {
      if (!(error instanceof TemporaryCnbError) || error.retryAfterMs > 1000) throw error
      await sleep(Math.max(500, error.retryAfterMs), undefined, { signal: abort.signal })
      return requestCnb('/oauth2/device/auth', {}, abort.signal)
    })
    abort.signal.throwIfAborted()
    if (!link.ok) throw new Error(`CNB 未能发起设备授权（HTTP ${link.status}）。可通过「登录仓库」使用访问令牌。`)
    const url = verificationLink(link.data)
    const ttl = secondsToMs(link.data.expires_in)
    const code = link.data.device_code
    if (!url || typeof code !== 'string' || !code || !ttl || ttl > 2_147_483_647) {
      throw new Error('CNB 未返回有效的设备授权链接。可通过「登录仓库」使用访问令牌。')
    }
    const now = Date.now()
    deviceCode = code
    expiresAt = now + ttl
    interval = secondsToMs(link.data.interval) || DEFAULT_POLL_INTERVAL
    nextPollAt = now + interval
    timer = setTimeout(close, ttl)
    timer.unref()
    return url
  }

  async function poll(): Promise<boolean> {
    const now = Date.now()
    if (expiresAt && now >= expiresAt) throw new Error(EXPIRED)
    if (!deviceCode || checking || now < nextPollAt) return false
    checking = true
    nextPollAt = now + interval
    try {
      const result = await requestCnb('/oauth2/token', {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        device_code: deviceCode,
      }, abort.signal)
      abort.signal.throwIfAborted()
      failures = 0
      if (!result.ok) {
        const reason = result.data.error
        if (reason === 'access_denied') throw new Error('已拒绝 CNB 授权。如需登录，请重新扫码。')
        if (reason === 'expired_token') throw new Error(EXPIRED)
        if (reason === 'slow_down') interval += 5000
        else if (reason !== 'authorization_pending') {
          throw new Error(`CNB 未能完成设备授权（HTTP ${result.status}）。请重新扫码或通过「登录仓库」使用访问令牌。`)
        }
        nextPollAt = Date.now() + interval
        return false
      }
      const token = result.data.access_token
      const ttl = secondsToMs(result.data.expires_in)
      if (typeof token !== 'string' || !token || !ttl) throw new Error('CNB 未返回有效的仓库凭据，请重新扫码。')
      clearTimeout(timer)
      await loginPromptSync(remote, 'cnb', token, abort.signal, Date.now() + ttl)
      return true
    } catch (error) {
      if (!(error instanceof TemporaryCnbError) || ++failures >= 3) throw error
      nextPollAt = Date.now() + Math.max(interval, error.retryAfterMs, Math.min(interval * 2 ** failures, 30_000))
      return false
    } finally { checking = false }
  }
  return { id, remote, start, poll, close, nextPollDelay }
}

const sessions = new Map<number, ReturnType<typeof deviceSession>>()

export async function promptSyncQr(sender: WebContents, action: PromptQrAction): Promise<PromptQrResult> {
  const remote = validatePromptSyncRemote(action.remote)
  if (new URL(remote).origin !== CNB_ORIGIN) throw new Error('扫码登录仅支持 CNB 公有云仓库。')
  if (!/^[a-z0-9-]{36}$/i.test(action.id)) throw new Error('无效的登录会话。')
  let session = sessions.get(sender.id)
  if (action.kind === 'cancel') {
    if (session?.id === action.id && session.remote === remote) session.close()
    return { ok: true, state: 'cancelled' }
  }
  if (action.kind === 'start') {
    if (session) throw new Error('已有扫码登录正在进行。')
    session = deviceSession(sender, remote, action.id)
    sessions.set(sender.id, session)
  }
  if (!session || session.id !== action.id || session.remote !== remote) throw new Error('二维码已失效，请重新扫码。')
  try {
    if (action.kind === 'start') {
      const url = await session.start()
      return { ok: true, state: 'waiting', url, retryInMs: session.nextPollDelay() }
    }
    if (action.kind !== 'poll') throw new Error('无效的登录操作。')
    if (!await session.poll()) return { ok: true, state: 'waiting', retryInMs: session.nextPollDelay() }
    session.close()
    return { ok: true, state: 'complete' }
  } catch (error) {
    session.close()
    throw error
  }
}
