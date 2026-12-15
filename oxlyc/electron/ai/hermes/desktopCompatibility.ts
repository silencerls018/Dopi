import type { HermesDesktopApiRequest } from './client'

type Request = (request: HermesDesktopApiRequest) => Promise<unknown>

function namedList(value: unknown): boolean {
  return Array.isArray(value) && value.every((item) =>
    item !== null && typeof item === 'object' && typeof item.name === 'string',
  )
}

/** Read only the local management APIs the bundled capabilities page needs.
 * Do not call model providers, install skills or handshake third-party MCPs. */
export async function verifyHermesDesktopCompatibility(request: Request): Promise<void> {
  const checks = [
    { path: '/api/skills', valid: namedList, timeoutMs: 15_000 },
    // The first read discovers tools for this profile before it returns the list.
    { path: '/api/tools/toolsets', valid: namedList, timeoutMs: 60_000 },
    {
      path: '/api/mcp/servers',
      timeoutMs: 15_000,
      valid: (value: unknown) => value !== null && typeof value === 'object'
        && 'servers' in value && namedList(value.servers),
    },
  ]
  // Await every request before rollback can stop this backend.
  const results = await Promise.allSettled(checks.map(async (check) => {
    const value = await request({ path: check.path, method: 'GET', timeoutMs: check.timeoutMs })
    if (!check.valid(value)) throw new Error(`${check.path} 返回格式不兼容`)
  }))
  const failures = results.flatMap((result, index) => result.status === 'rejected'
    ? [`${checks[index].path}: ${result.reason instanceof Error ? result.reason.message : '请求失败'}`]
    : [])
  if (failures.length) throw new Error(`Hermes 管理页面接口验收失败（${failures.join('; ')}）。`)
}
