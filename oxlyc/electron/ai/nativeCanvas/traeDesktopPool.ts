import path from 'node:path'
import { connectTraeDesktopBridge, type DesktopObject, type TraeDesktopBridge } from './traeDesktopBridge'
import type { TraeDesktopEntry } from './traeDesktopDiscovery'
import { registerNativeCanvasResourceCleanup } from './activity'

type Options = NonNullable<Parameters<typeof connectTraeDesktopBridge>[2]> & { projectId?: string }
type Host = {
  workspace: string; projectId?: string; controller: AbortController; ready: Promise<TraeDesktopBridge>
  bridge?: TraeDesktopBridge; busy: boolean; closed: boolean; closing?: Promise<void>; idle?: NodeJS.Timeout
  lastUsed: number; listener?: (event: DesktopObject) => void
}

/** One exclusive lease per workspace; conversation identity remains in sessionStore, not this cache. */
export function createTraeDesktopPool({ connect = connectTraeDesktopBridge, idleMs = 15 * 60_000, maxIdle = 1 } = {}) {
  const hosts = new Map<string, Host>()
  let lastUse = 0
  const keyOf = (workspace: string) => process.platform === 'win32' ? path.resolve(workspace).toLowerCase() : path.resolve(workspace)
  const destroy = (host: Host): Promise<void> => {
    if (host.closing) return host.closing
    host.closed = true; clearTimeout(host.idle)
    host.closing = Promise.resolve().then(async () => {
      host.controller.abort(new Error('TRAE CN 专用连接已释放'))
      try { await (await host.ready).close() } catch { /* Failed startup also closes its own bridge. */ }
      finally { if (hosts.get(keyOf(host.workspace)) === host) hosts.delete(keyOf(host.workspace)) }
    })
    return host.closing
  }
  const park = (host: Host) => {
    host.busy = false; host.lastUsed = ++lastUse
    host.idle = setTimeout(() => { void destroy(host) }, idleMs); host.idle.unref?.()
    const idle = [...hosts.values()].filter(value => !value.busy && !value.closed).sort((a, b) => b.lastUsed - a.lastUsed)
    for (const extra of idle.slice(maxIdle)) void destroy(extra)
  }
  const acquire = async (workspace: string, signal: AbortSignal, options: Options = {}): Promise<TraeDesktopBridge> => {
    signal.throwIfAborted()
    const key = keyOf(workspace)
    let host = hosts.get(key)
    if (host?.closing) { await host.closing; signal.throwIfAborted(); host = hosts.get(key) }
    if (host?.busy) throw new Error('TRAE CN 此对话仍在处理上一条消息')
    if (!host) {
      const controller = new AbortController()
      const next: Host = { workspace, projectId: options.projectId, controller, busy: false, closed: false, lastUsed: ++lastUse,
        ready: Promise.resolve().then(() => connect(workspace, controller.signal, options)) }
      host = next; hosts.set(key, next)
      void next.ready.then(bridge => {
        next.bridge = bridge
        bridge.onEvent = event => {
          next.listener?.(event)
          if (event.event === 'bridge_error') void destroy(next)
        }
      }, () => destroy(next))
    }
    const owned = host
    owned.busy = true; clearTimeout(owned.idle)
    // Cancellation closes the host; only a normally released turn can reuse it.
    const abort = () => { void destroy(owned) }
    signal.addEventListener('abort', abort, { once: true })
    let raw: TraeDesktopBridge
    try {
      raw = await owned.ready
      signal.throwIfAborted()
      if (owned.closed) throw new Error('TRAE CN 专用连接已关闭，请重试')
      raw.cleanupConfirmed = false; raw.cleanupPendingAgentIds = undefined
    } catch (error) { signal.removeEventListener('abort', abort); await destroy(owned); throw error }
    let released = false, releasePromise: Promise<void> | undefined
    const lease: TraeDesktopBridge = {
      entry: raw.entry,
      request(target, method, params) {
        if (released || owned.closed) return Promise.reject(new Error('TRAE CN 本轮连接已释放'))
        return raw.request(target, method, params)
      },
      get onEvent() { return owned.listener },
      set onEvent(listener) { if (!released) owned.listener = listener },
      close() {
        if (releasePromise) return releasePromise
        released = true; owned.listener = undefined; signal.removeEventListener('abort', abort)
        releasePromise = (async () => {
          if (!owned.closed) {
            try { if (raw.releaseTurn) await raw.releaseTurn(); else await destroy(owned) }
            catch { await destroy(owned) }
          }
          if (owned.closed || raw.cleanupConfirmed !== true) await destroy(owned)
          lease.cleanupConfirmed = raw.cleanupConfirmed
          lease.cleanupPendingAgentIds = raw.cleanupPendingAgentIds ? [...raw.cleanupPendingAgentIds] : undefined
          if (!owned.closed) park(owned)
        })()
        return releasePromise
      },
    }
    return lease
  }
  return {
    acquire,
    async readIdleModels(entry: TraeDesktopEntry, signal: AbortSignal): Promise<DesktopObject | undefined> {
      const host = [...hosts.values()].find(value => !value.busy && !value.closed && value.bridge?.entry.exePath === entry.exePath && value.bridge.entry.version === entry.version)
      if (!host) return undefined
      const lease = await acquire(host.workspace, signal, { projectId: host.projectId })
      try { return await lease.request('renderer', 'models') } finally { await lease.close() }
    },
    async close(projectId?: string) {
      await Promise.all([...hosts.values()].filter(host => projectId === undefined || host.projectId === projectId).map(destroy))
    },
  }
}

const pool = createTraeDesktopPool()
registerNativeCanvasResourceCleanup(projectId => pool.close(projectId))
export const acquireTraeDesktopBridge = pool.acquire
export const readIdleTraeDesktopModels = pool.readIdleModels
