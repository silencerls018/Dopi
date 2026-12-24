import { createHash } from 'node:crypto'
import { ELEVENLABS_ORIGIN, ELEVENLABS_VENDOR } from './elevenLabsSchema'
import { elevenCliIdentity } from './elevenCliRuntime'
import { elevenCliFetch } from './elevenCliTransport'
import type { CatalogState } from './types'

/** A CLI operation has no access to the saved API key, including on failure. */
export type ElevenAccess = string | { cli: string; current: () => boolean }
export class ElevenConnectionError extends Error {}
export const elevenFingerprint = (id: string) => createHash('sha256').update(id).digest('hex')
export const elevenScope = (access: ElevenAccess) => typeof access === 'string' ? access : 'cli\0' + access.cli
export const apiSecret = (access?: ElevenAccess) => typeof access === 'string' ? access : ''
export const sameElevenAccess = (a: ElevenAccess, b: ElevenAccess) =>
  typeof a === typeof b && elevenScope(a) === elevenScope(b)

export function cliAccess(state: CatalogState, read: () => CatalogState): ElevenAccess {
  const cli = state.elevenConnection?.account?.fingerprint
  if (state.elevenConnection?.mode !== 'cli' || !cli)
    throw new ElevenConnectionError('请在音乐设置中登录 ElevenLabs CLI，或手动切换到 API Key。')
  return { cli, current() {
    const next = read(), vendor = next.vendors.find(v => v.key === ELEVENLABS_VENDOR)
    return next.elevenConnection?.mode === 'cli' && next.elevenConnection.account?.fingerprint === cli &&
      Boolean(vendor?.enabled && new URL(vendor.baseUrlHint || ELEVENLABS_ORIGIN).origin === ELEVENLABS_ORIGIN)
  } }
}

let pending = 0
export async function withElevenWork<T>(run: () => Promise<T>): Promise<T> {
  pending++
  try { return await run() } finally { pending-- }
}
export function assertElevenIdle() {
  if (pending) throw new ElevenConnectionError('ElevenLabs 正在执行任务，请完成后再切换账号。')
}

export async function verifyElevenIdentity(fingerprint: string) {
  const identity = await elevenCliIdentity().catch(() => {
    throw new ElevenConnectionError('无法核对 ElevenLabs CLI 登录状态，请检查网络并在音乐设置中刷新。')
  })
  if (!identity || elevenFingerprint(identity.id) !== fingerprint) {
    throw new ElevenConnectionError('ElevenLabs CLI 登录已失效或账号已变更，请在音乐设置中重新连接。本次没有通过 API Key 重试。')
  }
}

export async function elevenRequest(access: ElevenAccess | undefined, path: string, init: RequestInit) {
  return withElevenWork(async () => {
    if (typeof access === 'object') {
      return elevenCliFetch(path, init, async () => {
        // Check after staging uploads, immediately before dispatch, in both desktop processes.
        await verifyElevenIdentity(access.cli)
        if (!access.current()) throw new ElevenConnectionError('ElevenLabs 接入已更改，本次请求已停止。')
      })
    }
    if (!access && path !== '/openapi.json') throw new ElevenConnectionError('请先连接 ElevenLabs。')
    return fetch(ELEVENLABS_ORIGIN + path, {
      ...init, headers: access ? { ...init.headers, 'xi-api-key': access } : {},
    })
  })
}
