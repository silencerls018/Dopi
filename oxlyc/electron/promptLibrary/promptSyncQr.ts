import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import type { WebContents } from 'electron'
import { nodeRuntimeEnvironment, resolveNodeRuntime } from '../runtime/nodeRuntime'
import type { PromptQrAction, PromptQrResult } from '../shared/promptSyncSetup'
import { loginPromptSync } from './promptSyncAccount'
import { validatePromptSyncRemote } from './promptSyncTarget'

function deviceSession(sender: WebContents, remote: string, id: string) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-cnb-qr-'))
  const client = new Client({ name: 'Dopi', version: '1' })
  const abort = new AbortController()
  let checking = false
  const discard = () => { void close().catch(() => {}) }
  const timer = setTimeout(discard, 4 * 60_000)
  timer.unref()
  sender.once('destroyed', discard)
  sender.once('did-navigate', discard)
  const owner = sender.id

  async function close() {
    if (abort.signal.aborted) return
    abort.abort()
    if (sessions.get(owner)?.id === id) sessions.delete(owner)
    clearTimeout(timer)
    sender.removeListener('destroyed', discard)
    sender.removeListener('did-navigate', discard)
    try { await client.close() } finally {
      await fs.promises.rm(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 })
    }
  }

  async function start() {
    // Plain Node cannot open a module inside app.asar. The official CLI is a standalone JS bundle.
    const entry = path.join(home, 'cnb.cjs')
    fs.copyFileSync(require.resolve('@cnbcool/cnb-cli/dist/index.js'), entry)
    // The CLI owns this temporary home only. Its ambient CNB_TOKEN or other agents' credentials must not enter this login.
    const env = nodeRuntimeEnvironment({ HOME: home, USERPROFILE: home })
    await client.connect(new StdioClientTransport({ command: resolveNodeRuntime(), args: [entry, 'mcp', '--host', 'cnb.cool'],
      env: env as Record<string, string>, cwd: home, stderr: 'ignore' }))
    abort.signal.throwIfAborted()
    const result = await client.callTool({ name: 'cnb_login', arguments: {} }, undefined, { signal: abort.signal, timeout: 30_000 })
    if (result.isError) throw new Error('未能从 CNB 获取授权二维码，请稍后重试。')
    const url = verificationLink(result.content)
    if (!url) throw new Error('CNB 未返回有效的设备授权链接。')
    return url
  }

  async function poll(): Promise<boolean> {
    if (checking) return false
    checking = true
    try {
      const result = await client.callTool({ name: 'cnb_status', arguments: {} }, undefined, { signal: abort.signal, timeout: 10_000 })
      if (result.isError || Array.isArray(result.content) && result.content.some(item => item.type === 'text' && /上次登录失败|登录已过期/.test(item.text))) {
        throw new Error('此次 CNB 授权已结束，请重新扫码。')
      }
      const file = path.join(home, '.cnb', 'token')
      if (!fs.existsSync(file)) return false
      // Read only the isolated session that this explicit scan created; the renderer receives no tokens.
      const account = JSON.parse(fs.readFileSync(file, 'utf8')).auths?.['cnb.cool']
      if (typeof account?.access_token !== 'string' || !account.access_token) throw new Error('扫码授权未取得仓库凭据，请重试。')
      abort.signal.throwIfAborted()
      await loginPromptSync(remote, 'cnb', account.access_token, abort.signal,
        Number.isFinite(account.expires_at) ? account.expires_at * 1000 : undefined)
      return true
    } finally { checking = false }
  }
  return { id, remote, start, poll, close }
}

export function verificationLink(content: unknown): string | undefined {
  if (!Array.isArray(content)) return
  for (const item of content) {
    if (item?.type !== 'text' || typeof item.text !== 'string') continue
    for (const line of item.text.split(/\r?\n/)) {
      if (!line.trim().startsWith('https://cnb.cool/oauth2/device/verify?')) continue
      const url = new URL(line.trim())
      if (url.searchParams.get('user_code')) return url.href
    }
  }
}

const sessions = new Map<number, ReturnType<typeof deviceSession>>()

export async function promptSyncQr(sender: WebContents, action: PromptQrAction): Promise<PromptQrResult> {
  const remote = validatePromptSyncRemote(action.remote)
  if (new URL(remote).origin !== 'https://cnb.cool') throw new Error('扫码登录仅支持 CNB 公有云仓库。')
  if (!/^[a-z0-9-]{36}$/i.test(action.id)) throw new Error('无效的登录会话。')
  let session = sessions.get(sender.id)
  if (action.kind === 'cancel') {
    if (session?.id === action.id && session.remote === remote) await session.close()
    return { ok: true, state: 'cancelled' }
  }
  if (action.kind === 'start') {
    if (session) throw new Error('已有扫码登录正在进行。')
    session = deviceSession(sender, remote, action.id)
    sessions.set(sender.id, session)
  }
  if (!session || session.id !== action.id || session.remote !== remote) throw new Error('二维码已失效，请重新扫码。')
  try {
    if (action.kind === 'start') return { ok: true, state: 'waiting', url: await session.start() }
    if (action.kind !== 'poll') throw new Error('无效的登录操作。')
    if (!await session.poll()) return { ok: true, state: 'waiting' }
    await session.close()
    return { ok: true, state: 'complete' }
  } catch (error) {
    await session.close()
    throw error
  }
}
