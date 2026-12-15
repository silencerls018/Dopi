import fs from 'node:fs'
import path from 'node:path'
import { safeStorage } from 'electron'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import { getSettingsRoot } from '../settings/settingsRoot'
import { writeJsonFileAtomic } from '../jsonFile'

export type TapnowSite = 'media' | 'ai'
export type TapnowSession = {
  site: TapnowSite
  /** Rotates only on login. Projects never need an access token or a user ID. */
  identity: string
  client: OAuthClientInformationMixed
  tokens: OAuthTokens
  expiresAt?: number
  revocationEndpoint?: string
}

const file = () => path.join(getSettingsRoot(), 'tapnow-mcp.json')
// Reuse one decryption for concurrent account checks. Remote operations and
// token rotations still check the installed ciphertext before using the cache.
let cached: { path: string; checked: number; encrypted?: string; session?: TapnowSession; error?: string } | undefined
let opening: { path: string; encrypted: string; session: Promise<TapnowSession | undefined> } | undefined
const unreadable = '无法读取此设备上的 TapNow 授权。请确认系统账号和安全存储可用，或重新连接 TapNow。'

export async function assertTapnowStorage(): Promise<void> {
  if (!(await safeStorage.isAsyncEncryptionAvailable()) ||
      (process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')) {
    throw new Error('系统安全存储不可用，请解锁系统钥匙串后重新连接 TapNow。')
  }
}

function ciphertext(location: string): string {
  const stored = JSON.parse(fs.readFileSync(location, 'utf8'))
  if (stored?.version !== 1 || typeof stored.encrypted !== 'string' || !stored.encrypted) throw new Error('Invalid TapNow session')
  return stored.encrypted
}

async function decrypt(encrypted: string): Promise<TapnowSession> {
  await assertTapnowStorage()
  const { result } = await safeStorage.decryptStringAsync(Buffer.from(encrypted, 'base64'))
  const session = JSON.parse(result)
  if ((session?.site === 'media' || session?.site === 'ai') && typeof session.identity === 'string' && session.identity &&
    typeof session.client?.client_id === 'string' && session.client.client_id &&
    typeof session.tokens?.access_token === 'string' && session.tokens.access_token) return session
  throw new Error('Invalid TapNow session')
}

export async function readTapnowSession(checkDisk = false): Promise<TapnowSession | undefined> {
  let location: string
  try { location = file() } catch { cached = undefined; return undefined }
  const checked = performance.now()
  if (!checkDisk && cached?.path === location && checked - cached.checked < 2000) return cached.session
  try {
    const encrypted = ciphertext(location)
    if (cached?.path === location && encrypted === cached.encrypted) {
      cached.checked = checked
      return cached.session
    }
    cached = undefined
    if (opening?.path === location && opening.encrypted === encrypted) return opening.session
    const pending: Promise<TapnowSession | undefined> = decrypt(encrypted).then(session => {
      if (opening?.session !== pending || file() !== location || ciphertext(location) !== encrypted) return undefined
      cached = { path: location, checked: performance.now(), encrypted, session }
      return session
    }).catch(() => {
      if (opening?.session === pending) cached = { path: location, checked: performance.now(), error: unreadable }
      return undefined
    }).finally(() => { if (opening?.session === pending) opening = undefined })
    opening = { path: location, encrypted, session: pending }
    return pending
  } catch (error) {
    opening = undefined
    cached = { path: location, checked, error: (error as NodeJS.ErrnoException)?.code === 'ENOENT' ? undefined : unreadable }
  }
}

export function tapnowStorageError(): string {
  return cached?.error ?? ''
}

function isCurrent(location: string, expected: TapnowSession) {
  return cached?.path === location && cached.session === expected && ciphertext(location) === cached.encrypted
}

export async function saveTapnowSession(session: TapnowSession, signal?: AbortSignal, expected?: TapnowSession): Promise<void> {
  const location = file()
  await assertTapnowStorage()
  const encrypted = (await safeStorage.encryptStringAsync(JSON.stringify(session))).toString('base64')
  signal?.throwIfAborted()
  if (file() !== location || (expected && !isCurrent(location, expected))) throw new Error('TapNow 连接已变更，请重新确认当前账号。')
  writeJsonFileAtomic(location, { version: 1, encrypted })
  opening = undefined
  cached = { path: location, checked: performance.now(), encrypted, session }
}

export function clearTapnowSession(expected?: TapnowSession): boolean {
  const location = file()
  if (expected && !isCurrent(location, expected)) return false
  fs.rmSync(location, { force: true })
  opening = undefined
  cached = { path: location, checked: performance.now() }
  return true
}

// Remove the local session before waiting for the keychain or remote revocation.
export async function detachTapnowSession(): Promise<TapnowSession | undefined> {
  const location = file()
  let encrypted: string | undefined
  try { encrypted = ciphertext(location) } catch { /* Missing or unreadable sessions can still be removed. */ }
  const session = cached?.path === location && cached.encrypted === encrypted ? cached.session : undefined
  clearTapnowSession()
  if (encrypted) return session ?? decrypt(encrypted).catch(() => undefined)
}
