import { readFileSync } from 'node:fs'
import path from 'node:path'

const read = (file: string): Record<string, unknown> => JSON.parse(readFileSync(file, 'utf8'))
const samePath = (a: unknown, b: string) => typeof a === 'string' && path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase()

/** Discover only the authenticated gateway already serving this exact Hermes home.
 * Never signal or claim ownership of an independently started official gateway. */
export function existingHermesGateway(root: string, profile: string, userHome: string, env: Record<string, string | undefined>) {
  try {
    const state = read(path.join(root, 'gateway_state.json'))
    const lock = read(path.join(root, 'gateway.lock'))
    if (state.gateway_state !== 'running' || !Number.isInteger(state.pid) || Number(state.pid) <= 0
      || lock.pid !== state.pid || lock.start_time !== state.start_time
      || !samePath(state.hermes_home, root) || !samePath(lock.hermes_home, root)
      || !Array.isArray(state.served_profiles) || !state.served_profiles.includes(profile)) return undefined
    const updated = Date.parse(String(state.updated_at || ''))
    if (!Number.isFinite(updated) || Math.abs(Date.now() - updated) > 120_000) return undefined
    process.kill(Number(state.pid), 0)
    const stateHome = env.XDG_STATE_HOME && path.isAbsolute(env.XDG_STATE_HOME)
      ? env.XDG_STATE_HOME : path.join(userHome, '.local', 'state')
    const directories = [path.join(root, 'cache', 'gateway-locks'), path.join(stateHome, 'hermes', 'gateway-locks')]
    if (env.HERMES_GATEWAY_LOCK_DIR && path.isAbsolute(env.HERMES_GATEWAY_LOCK_DIR)) directories.unshift(env.HERMES_GATEWAY_LOCK_DIR)
    for (const directory of directories) {
      try {
        const host = read(path.join(directory, 'host-gateway.json'))
        if (host.role !== 'gateway' || host.pid !== state.pid || host.startTime !== state.start_time
          || !samePath(host.home, root) || !Array.isArray(host.profiles) || !host.profiles.includes(profile)) continue
        // Official gateway records may advertise the control socket without a
        // port. Its API adapter publishes the listener in the same owned state.
        let port = host.port
        if (port == null) {
          const platforms = state.platforms as Record<string, Record<string, unknown>> | undefined
          const api = platforms?.api_server
          if (api?.state !== 'connected' || api.writer_pid !== state.pid || api.writer_start_time !== state.start_time) continue
          const listener = new URL(String(api.listener_base || ''))
          if (listener.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(listener.hostname)
            || listener.username || listener.password || listener.pathname !== '/' || listener.search || listener.hash) continue
          port = Number(listener.port)
        }
        if (!Number.isInteger(port) || Number(port) < 1 || Number(port) > 65535) continue
        return { pid: Number(host.pid), baseUrl: `http://127.0.0.1:${port}/p/${encodeURIComponent(profile)}` }
      } catch { /* Try the other official namespace, never another home. */ }
    }
  } catch { /* Missing, stale or inaccessible authority: use the managed startup path. */ }
  return undefined
}
