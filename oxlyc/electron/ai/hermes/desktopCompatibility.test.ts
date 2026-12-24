import { describe, expect, it, vi } from 'vitest'
import { verifyHermesDesktopCompatibility } from './desktopCompatibility'
import { HermesRuntimeManager } from './runtimeManager'
import type { HermesProbeResult } from './types'

const healthyProbe = { compatibility: { compatible: true, issues: [] } } as unknown as HermesProbeResult

describe('Hermes update acceptance includes the embedded management APIs', () => {
  it.each(['unknown', '1.0.6', undefined])('rejects a healthy gateway reporting %s before publishing a 1.0.8 Webapp', async version => {
    const manager = new HermesRuntimeManager()
    vi.spyOn(manager, 'probe').mockResolvedValue({ ...healthyProbe, health: { status: 'ok', platform: 'hermes-agent', version } })
    const request = vi.spyOn(manager, 'requestProfileDesktopApi')
    await expect(manager.verifyUpdateCompatibility('1.0.8')).rejects.toThrow('目标版本 1.0.8')
    expect(request).not.toHaveBeenCalled()
  })

  it('accepts the gateway reporting the exact Webapp release', async () => {
    const manager = new HermesRuntimeManager()
    vi.spyOn(manager, 'probe').mockResolvedValue({ ...healthyProbe, health: { status: 'ok', platform: 'hermes-agent', version: '1.0.8' } })
    vi.spyOn(manager, 'requestProfileDesktopApi').mockImplementation(async (_, { path }) => path.endsWith('/servers') ? { servers: [] } : [])
    await expect(manager.verifyUpdateCompatibility('1.0.8')).resolves.toBeUndefined()
  })

  it('accepts empty local libraries and only sends bounded GET requests', async () => {
    const request = vi.fn(async ({ path }: { path: string }) => path.endsWith('/servers') ? { servers: [] } : [])
    await verifyHermesDesktopCompatibility(request)
    expect(request.mock.calls.map(([arg]) => arg)).toEqual([
      { path: '/api/skills', method: 'GET', timeoutMs: 15_000 },
      { path: '/api/tools/toolsets', method: 'GET', timeoutMs: 60_000 },
      { path: '/api/mcp/servers', method: 'GET', timeoutMs: 15_000 },
    ])
  })

  it('rejects a successful HTTP response with an incompatible body', async () => {
    await expect(verifyHermesDesktopCompatibility(async () => ({ ok: true }))).rejects.toThrow('返回格式不兼容')
  })

  it('waits for all pending reads before reporting a failure and allowing rollback', async () => {
    let release!: () => void
    const pending = new Promise<void>((resolve) => { release = resolve })
    let finished = false
    const result = verifyHermesDesktopCompatibility(async ({ path }) => {
      if (path === '/api/skills') throw new Error('404')
      await pending
      return path.endsWith('/servers') ? { servers: [] } : []
    }).catch((error: Error) => { finished = true; return error })
    await Promise.resolve()
    expect(finished).toBe(false)
    release()
    expect((await result as Error).message).toContain('/api/skills: 404')
  })

  it('does not mark a healthy gateway compatible when its management API disappeared', async () => {
    const manager = new HermesRuntimeManager({ env: { OXLYC_HERMES_PROFILE: 'oxlyc' } })
    vi.spyOn(manager, 'probe').mockResolvedValue(healthyProbe)
    vi.spyOn(manager, 'requestProfileDesktopApi').mockRejectedValue(new Error('HTTP 404'))
    await expect(manager.verifyUpdateCompatibility()).rejects.toThrow('管理页面接口验收失败')
    expect(manager.requestProfileDesktopApi).toHaveBeenCalledWith('oxlyc', expect.objectContaining({ path: '/api/skills' }))
  })

  it('does not start a management backend for an incompatible gateway', async () => {
    const manager = new HermesRuntimeManager()
    vi.spyOn(manager, 'probe').mockResolvedValue({ compatibility: { compatible: false, issues: ['run_stop missing'] } } as unknown as HermesProbeResult)
    const request = vi.spyOn(manager, 'requestProfileDesktopApi')
    await expect(manager.verifyUpdateCompatibility()).rejects.toThrow('run_stop missing')
    expect(request).not.toHaveBeenCalled()
  })
})
