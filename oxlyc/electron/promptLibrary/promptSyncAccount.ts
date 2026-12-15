import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { net, safeStorage } from 'electron'
import { getSettingsRoot } from '../runtimePaths'
import { writeJsonFileAtomic } from '../jsonFile'
import { validatePromptSyncRemote } from './promptSyncTarget'

type SavedAccount = { username: string; encryptedToken: string; readOnly?: boolean; expiresAt?: number }
const pendingLogins = new Map<string, symbol>()

async function assertPromptKeychain() {
  if (!(await safeStorage.isAsyncEncryptionAvailable()) || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('系统安全存储不可用，请解锁系统钥匙串后重试。')
  }
}

function accountFile(remote: string) {
  const url = validatePromptSyncRemote(remote).replace(/\/+$/, '')
  const key = crypto.createHash('sha256').update(url).digest('hex')
  return path.join(getSettingsRoot(), 'prompt-sync-accounts', key + '.json')
}

function readAccount(remote: string): SavedAccount | null {
  const file = accountFile(remote)
  if (!fs.existsSync(file)) return null
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')) as SavedAccount
  if (!saved.username || !saved.encryptedToken) throw new Error('仓库登录信息无法读取，请重新登录。')
  return saved
}

export function promptSyncAccountStatus(remote: string) {
  const account = readAccount(remote)
  if (account?.expiresAt && account.expiresAt <= Date.now()) return { username: null, readOnly: false, qrExpired: true }
  return { username: account?.username ?? null, readOnly: account?.readOnly === true }
}

function authorization(username: string, token: string) {
  return 'Basic ' + Buffer.from(username + ':' + token, 'utf8').toString('base64')
}

async function probeGitService(url: URL, service: 'git-receive-pack' | 'git-upload-pack', signal: AbortSignal, auth?: string) {
  const endpoint = new URL(url)
  endpoint.pathname = endpoint.pathname.replace(/\/+$/, '') + '/info/refs'
  endpoint.searchParams.set('service', service)
  const mediaType = 'application/x-' + service + '-advertisement'
  const headers = { Accept: mediaType, ...(auth ? { Authorization: auth } : {}) }
  let response: Response
  try {
    const options: RequestInit = { headers, redirect: 'manual', signal }
    response = endpoint.origin === 'https://cnb.cool'
      ? await net.fetch(endpoint.href, { ...options, credentials: 'omit' })
      : await fetch(endpoint, options)
  } catch (cause) { throw new Error('无法连接仓库验证登录，请检查网络和仓库地址。', { cause }) }
  const reader = response.body?.getReader()
  try {
    // CNB can report an expired token in plain text, alongside a token fragment. Expose only the known reason.
    if (reader && response.status >= 400 && response.headers.get('content-type')?.startsWith('text/plain')) {
      const { value } = await reader.read()
      if (value && /credentials? (?:have |has )?expired|凭[据证](?:已经|已)?过期/i.test(new TextDecoder().decode(value.subarray(0, 2048)))) {
        throw new Error('仓库报告访问令牌已过期，请生成新令牌后重新登录。')
      }
    }
  } finally { await reader?.cancel() }
  const granted = response.ok && response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() === mediaType
  return { granted, status: response.status }
}

async function verifyGitAccess(url: URL, auth: string, cancelled?: AbortSignal): Promise<'write' | 'read'> {
  const timeout = AbortSignal.timeout(30_000)
  const signal = cancelled ? AbortSignal.any([cancelled, timeout]) : timeout
  cancelled?.throwIfAborted()
  const push = await probeGitService(url, 'git-receive-pack', signal, auth)
  if (push.granted) return 'write'
  if (![401, 403, 404, 405].includes(push.status)) {
    throw new Error(`无法验证 Git 推送服务（HTTP ${push.status}），请检查仓库地址或稍后重试。`)
  }
  const read = await probeGitService(url, 'git-upload-pack', signal, auth)
  if (read.granted) {
    // A public clone can succeed even with an invalid token. Require evidence the credential granted access.
    const anonymous = await probeGitService(url, 'git-upload-pack', signal)
    if ([401, 403, 404].includes(anonymous.status)) return 'read'
    if (anonymous.granted) throw new Error('此仓库可公开读取，可取消登录后同步。要发布本地修改，请使用有此仓库写入权限的令牌。')
    throw new Error('暂时无法确认令牌的仓库权限，请稍后重试。')
  }
  if (read.status === 401) throw new Error('仓库未接受此凭据（401）。请检查访问令牌是否有效，以及令牌的使用范围是否包含此仓库。')
  if (read.status === 403) throw new Error('仓库拒绝读取（403）。请确认账号有仓库访问权，并为令牌开启代码读取权限。')
  if (read.status === 404) throw new Error('找不到此仓库或当前账号不可见（404）。请核对仓库地址及账号权限。')
  throw new Error(`无法验证 Git 读取服务（HTTP ${read.status}），请检查仓库地址或稍后重试。`)
}

export async function loginPromptSync(remote: string, username: string, token: string, signal?: AbortSignal, expiresAt?: number): Promise<void> {
  const url = new URL(validatePromptSyncRemote(remote))
  const user = url.host === 'cnb.cool' ? 'cnb' : username.trim()
  const secret = token.trim()
  if (!user || /[:\r\n\0]/.test(user) || !secret || /[\r\n\0]/.test(secret)) throw new Error('请填写有效的用户名和访问令牌。')
  const file = accountFile(remote)
  const attempt = Symbol()
  const checkAttempt = () => {
    signal?.throwIfAborted()
    if (pendingLogins.get(file) !== attempt) throw new Error('仓库登录已取消。')
  }
  pendingLogins.set(file, attempt)
  try {
    await assertPromptKeychain()
    checkAttempt()
    const access = await verifyGitAccess(url, authorization(user, secret), signal)
    checkAttempt()
    const encryptedToken = (await safeStorage.encryptStringAsync(secret)).toString('base64')
    checkAttempt()
    writeJsonFileAtomic(file, { username: user, readOnly: access === 'read', expiresAt, encryptedToken })
  } finally {
    if (pendingLogins.get(file) === attempt) pendingLogins.delete(file)
  }
}

export function logoutPromptSync(remote: string): void {
  const file = accountFile(remote)
  pendingLogins.delete(file)
  fs.rmSync(file, { force: true })
}

export async function promptTransferConfig(remote: string): Promise<{ args: string[]; env: NodeJS.ProcessEnv }> {
  const empty = { args: [], env: {} }
  if (!remote.startsWith('https://')) return empty
  const account = readAccount(remote)
  if (!account) return empty // Existing Git credentials still work for installations without an app login.
  if (account.expiresAt && account.expiresAt <= Date.now()) throw new Error('CNB 扫码授权已过期，请重新扫码。')
  await assertPromptKeychain()
  let token: string
  try { token = (await safeStorage.decryptStringAsync(Buffer.from(account.encryptedToken, 'base64'))).result }
  catch { throw new Error('无法解锁仓库凭据，请注销后重新登录。') }
  if (readAccount(remote)?.encryptedToken !== account.encryptedToken) throw new Error('仓库账号已变更，请重新同步。')
  const scope = 'http.' + validatePromptSyncRemote(remote).replace(/\/+$/, '')
  return {
    args: ['-c', 'http.followRedirects=false', '-c', scope + '.extraHeader=',
      '--config-env=' + scope + '.extraHeader=DOPI_PROMPT_AUTH_HEADER', '-c', 'credential.helper='],
    env: { DOPI_PROMPT_AUTH_HEADER: 'Authorization: ' + authorization(account.username, token) },
  }
}
