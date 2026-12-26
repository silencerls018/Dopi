import os from 'node:os'
import type { NativeCanvasAgent } from '../../shared/nativeCanvas'
import { CodexRpc } from '../codexAgent/rpcClient'
import { buildNativeAccountEnv } from '../nativeAccountNetwork'
import { resolveCanvasSetupEntry } from './clientSetup'
import { stopNativeCanvasProcess } from './processStop'
import type { TraeCanvasRpc } from './traeAcp'
import { accountDisplayLabel } from '../accountDisplayLabel'

async function readAccount(rpc: CodexRpc | TraeCanvasRpc, type: 'chatgpt' | 'trae'): Promise<string | undefined> {
  const timer = setTimeout(() => rpc.close(), 5_000)
  try {
    await rpc.request('initialize', { clientInfo: { name: 'oxlyc_native_canvas', version: '1.0.0' }, capabilities: {} })
    rpc.notify('initialized', {})
    const { account } = await rpc.request('account/read', { refreshToken: false })
    if (account && typeof account === 'object' && 'type' in account && account.type === type) {
      const email = 'email' in account && typeof account.email === 'string' && account.email.includes('@') ? account.email : undefined
      const profile = account as Record<string, unknown>
      const ids = [profile.accountId, profile.userId, profile.id]
      const names = [profile.displayName, profile.nickname].filter(value => !ids.includes(value))
      return accountDisplayLabel(...names, email)
    }
  } finally {
    clearTimeout(timer)
    rpc.close()
    await rpc.stopped
  }
}

/** Only on explicit account details/verification. A missing label says nothing about login state. */
export async function readCanvasAccountLabel(agent: NativeCanvasAgent): Promise<string | undefined> {
  try {
    if (agent === 'workbuddy') {
      const entry = await (await import('../workbuddyAgent/service')).discoverConfiguredWorkBuddyEntry()
      if (entry) return (await import('../workbuddyAgent/officialSdk')).workBuddyLoginLabel(entry)
      return
    }
    if (agent !== 'codex' && agent !== 'trae') return
    const entry = await resolveCanvasSetupEntry(agent, true)
    if (!entry) return
    if (agent === 'codex') {
      // Never force a login method while inspecting an existing client. No thread, tools or inference.
      const rpc = new CodexRpc(entry.hostExe, os.tmpdir(), undefined, {
        args: ['app-server', '-c', 'model_provider="openai"', '-c', 'notify=[]', '-c', 'project_doc_max_bytes=0'],
        detached: process.platform !== 'win32', stopProcess: stopNativeCanvasProcess,
      })
      return await readAccount(rpc, 'chatgpt')
    }
    const { TraeCanvasRpc, traeIsolationArgs } = await import('./traeAcp')
    const rpc = new TraeCanvasRpc(entry.hostExe, os.tmpdir(), [...traeIsolationArgs(), 'app-server', '--stdio'],
      buildNativeAccountEnv('trae'))
    return await readAccount(rpc, 'trae')
  } catch {
    // Errors and stderr can contain account data. Never expose or cache them as a label.
    return undefined
  }
}
