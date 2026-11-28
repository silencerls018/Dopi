import { execHermesPython } from './portableRuntimeProcess';

/** Preserve Python's effective proxies before adding NO_PROXY. On Windows/macOS,
 * setting NO_PROXY alone can suppress urllib's system-proxy fallback entirely. */
export async function prepareHermesNetworkEnvironment(python: string, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<NodeJS.ProcessEnv> {
  const { stdout } = await execHermesPython(python, [
    '-c', 'import json, urllib.request; print(json.dumps(urllib.request.getproxies()))',
  ], { env, ...(signal ? { signal } : {}), windowsHide: true, timeout: 10000 })
  return withHermesLoopbackBypass(env, JSON.parse(stdout))
}

export function withHermesLoopbackBypass(env: NodeJS.ProcessEnv, effective: Record<string, string>): NodeJS.ProcessEnv {
  const next = { ...env }
  for (const scheme of ['http', 'https', 'all']) {
    const lower = `${scheme}_proxy`
    const upper = lower.toUpperCase()
    if (next[lower] === undefined && next[upper] === undefined && effective[scheme]) {
      next[upper] = effective[scheme]
    }
  }
  const bypass = [...new Set([
    ...(env.NO_PROXY || '').split(','), ...(env.no_proxy || '').split(','),
    ...(effective.no || '').split(','), '127.0.0.1', 'localhost', '::1',
  ].map((host) => host.trim()).filter(Boolean))].join(',')
  next.NO_PROXY = bypass
  next.no_proxy = bypass
  return next
}
