import { describe, expect, it, vi } from 'vitest'
import { createNativeCanvasConnections } from './connections'
import { NATIVE_CANVAS_AGENTS } from '../../shared/nativeCanvas'

describe('native agent setup boundaries', () => {
  it('scans all installations without probing accounts or starting login/install flows', async () => {
    const models = vi.fn(), login = vi.fn()
    const locate = vi.fn(async () => ({ path: 'C:/fixture/client.exe' }))
    const connections = createNativeCanvasConnections({ locate, models, login })
    for (const agent of NATIVE_CANVAS_AGENTS) expect(await connections.status(agent)).toEqual({
      installed: true, authState: 'unknown', resolvedPath: 'C:/fixture/client.exe', message: expect.any(String),
    })
    expect(models).not.toHaveBeenCalled()
    expect(login).not.toHaveBeenCalled()
    expect(locate).toHaveBeenCalledTimes(NATIVE_CANVAS_AGENTS.length)
  })
  it('requires an explicit verification and preserves real authentication/model evidence', async () => {
    const models = vi.fn().mockResolvedValue({ installed: true, loggedIn: true, models: [{ id: 'actual' }], message: '' })
    const connections = createNativeCanvasConnections({ locate: async () => null, models })
    expect(await connections.status('traedesktop', true)).toMatchObject({ installed: true, authState: 'verified', modelCount: 1 })
    expect(models).toHaveBeenCalledExactlyOnceWith(true, 'traedesktop')
    models.mockResolvedValue({ installed: true, loggedIn: false, models: [{ id: 'cached' }], message: '尚未登录，请在客户端完成登录' })
    expect(await connections.status('codex', true)).toMatchObject({ authState: 'required' })
    models.mockResolvedValue({ installed: true, loggedIn: false, models: [], message: '连接超时，请检查网络' })
    expect(await connections.status('codex', true)).toMatchObject({ installed: true, authState: 'error', message: '连接超时，请检查网络' })
  })
  it('does not treat an incompatible installed client as missing or start its login', async () => {
    const login = vi.fn(), models = vi.fn()
    const connections = createNativeCanvasConnections({ locate: async () => { throw Object.assign(new Error('请更新连接适配器'), { installed: true }) }, models, login })
    expect(await connections.status('traedesktop')).toMatchObject({ installed: true, authState: 'error' })
    expect(await connections.login('traedesktop')).toMatchObject({ ok: false })
    expect(login).not.toHaveBeenCalled()
    expect(models).not.toHaveBeenCalled()
  })
  it('never installs missing software as a side effect of sign-in', async () => {
    const login = vi.fn(), models = vi.fn()
    const connections = createNativeCanvasConnections({ locate: async () => null, models, login })
    expect(await connections.login('workbuddy')).toEqual({ ok: false, error: expect.stringContaining('官方说明安装') })
    expect(login).not.toHaveBeenCalled()
    expect(models).not.toHaveBeenCalled()
  })
  it('signs in only to the explicitly chosen installed client and exposes no result credentials', async () => {
    const login = vi.fn(async () => ({ ok: true, token: 'private-fixture' })), models = vi.fn()
    const connections = createNativeCanvasConnections({ locate: async () => ({ path: 'C:/fixture/client.exe' }), models, login })
    expect(await connections.login('qoder')).toEqual({ ok: true })
    expect(login).toHaveBeenCalledExactlyOnceWith('qoder')
    expect(models).not.toHaveBeenCalled()
  })
})
