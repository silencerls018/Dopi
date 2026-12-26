import { afterEach, describe, expect, it, vi } from 'vitest'
import { shell } from 'electron'
import * as traeDesktopDiscovery from './traeDesktopDiscovery'
import * as zcodeInstallation from './zcodeInstallation'
import * as doubaoDesktop from '../doubaoAgent/runtime'
import { createNativeCanvasConnections } from './connections'
import { NATIVE_CANVAS_AGENTS } from '../../shared/nativeCanvas'

describe('native agent setup boundaries', () => {
  afterEach(() => { vi.restoreAllMocks() })

  it('distinguishes a healthy empty ZCode CLI from an unreachable client without assuming login', async () => {
    const models = vi.fn().mockResolvedValueOnce({ installed: true, loggedIn: false, models: [], emptyCatalog: true, message: 'Start Plan' })
      .mockResolvedValueOnce({ installed: true, loggedIn: false, models: [], message: '读取超时' })
    const connections = createNativeCanvasConnections({ models, locate: async () => ({ path: 'ZCode.exe' }) })
    expect(await connections.status('zcode', true)).toMatchObject({ authState: 'unknown', modelCount: 0, message: 'Start Plan' })
    expect(await connections.status('zcode', true)).toMatchObject({ authState: 'error', message: '读取超时' })
  })

  it('opens the detected ZCode desktop, never the command line runtime, and waits for explicit verification', async () => {
    const desktopPath = 'G:/Apps/ZCode/ZCode.exe'
    const discover = vi.spyOn(zcodeInstallation, 'discoverZCodeInstallation').mockResolvedValueOnce(null).mockResolvedValue({
      desktopPath, command: 'node', args: ['resources/glm/zcode.cjs'], env: {},
    })
    const open = vi.spyOn(shell, 'openPath').mockResolvedValue('')
    const models = vi.fn()
    const connections = createNativeCanvasConnections({ models })
    expect(await connections.status('zcode')).toMatchObject({ installed: false, authState: 'unknown',
      message: expect.stringContaining(process.platform === 'win32' && ['x64', 'arm64'].includes(process.arch) ? '点击安装' : '官方说明') })
    expect(await connections.status('zcode')).toMatchObject({ installed: true, authState: 'unknown', resolvedPath: desktopPath })
    expect(discover).toHaveBeenCalledTimes(2)
    expect(open).not.toHaveBeenCalled()
    expect(await connections.login('zcode')).toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith(desktopPath)
    expect(models).not.toHaveBeenCalled()
  })

  it('opens only the discovered Windows Doubao desktop for the user to manage its account', async () => {
    const executablePath = 'C:/fixture/Doubao/Application/app/Doubao.exe'
    vi.spyOn(doubaoDesktop, 'discoverDoubaoLocation').mockResolvedValue({ executablePath, dataDir: 'C:/fixture/Doubao/User Data' })
    const open = vi.spyOn(shell, 'openPath').mockResolvedValue('')
    const login = vi.fn(), models = vi.fn()
    const connections = createNativeCanvasConnections({ login, models })
    expect(await connections.openDoubaoAccountSwitcher()).toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith(executablePath)
    expect(login).not.toHaveBeenCalled()
    expect(models).not.toHaveBeenCalled()

    open.mockResolvedValueOnce('无法打开应用')
    expect(await connections.openDoubaoAccountSwitcher()).toEqual({ ok: false, error: '无法打开应用' })
  })

  it('does not open another application when the Doubao desktop is missing', async () => {
    vi.spyOn(doubaoDesktop, 'discoverDoubaoLocation').mockResolvedValue(null)
    const open = vi.spyOn(shell, 'openPath')
    const connections = createNativeCanvasConnections({ models: vi.fn() })
    expect(await connections.openDoubaoAccountSwitcher()).toEqual({ ok: false, error: '未检测到 Windows 豆包客户端。' })
    expect(open).not.toHaveBeenCalled()
  })

  it('opens a detected TRAE CN GUI for login without requiring a compatible model connection', async () => {
    const exePath = 'G:/Apps/TRAE CN/Trae CN.exe'
    vi.spyOn(traeDesktopDiscovery, 'discoverTraeDesktopInstallation').mockResolvedValue({
      exePath, appRoot: 'G:/Apps/TRAE CN/resources/app', resourcesPath: 'G:/Apps/TRAE CN/resources', version: '3.4.28',
    })
    const open = vi.spyOn(shell, 'openPath').mockResolvedValue('')
    const models = vi.fn()
    const connections = createNativeCanvasConnections({ models })
    expect(await connections.status('traedesktop')).toMatchObject({ installed: true, authState: 'unknown', resolvedPath: exePath })
    expect(await connections.login('traedesktop')).toEqual({ ok: true })
    expect(open).toHaveBeenCalledExactlyOnceWith(exePath)
    expect(models).not.toHaveBeenCalled()
  })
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
