import { describe, expect, it, vi } from 'vitest'
import { createCanvasClientSetup } from './clientSetup'
import { hasCanvasCliUpdate } from '../nativeCliRelease'
import { supportsZCodeInstall } from '../../shared/canvasClientSetup'
import type { ClientInstallProgress } from '../../shared/canvasClientSetup'

function fixture() {
  let installed = false, version = '1.9.0'
  const entry = { hostExe: '/cli', installDir: '/' }
  const deps = {
    updateAgy: vi.fn(async (_bin: string) => { version = '1.10.0' }),
    locate: vi.fn(async () => installed ? entry : null),
    readVersion: vi.fn(async () => version),
    latest: vi.fn(async () => '1.10.0'),
    checkLocation: vi.fn(async () => {}),
    install: vi.fn(async (_provider: string, progress?: (next: ClientInstallProgress) => void) => {
      progress?.({ phase: 'downloading', bytes: 4, total: 10 })
      progress?.({ phase: 'installing' })
      installed = true
      version = '1.10.0'
    }),
  }
  const notify = vi.fn()
  const setup = createCanvasClientSetup(notify, deps)
  return { deps, setup, notify, setInstalled: () => { installed = true } }
}

describe('on-demand canvas clients', () => {
  it('does not restore a stale version or update when a pending check finishes after a path change', async () => {
    const { setup, deps, setInstalled } = fixture()
    setInstalled()
    let finish!: (version: string) => void
    deps.readVersion.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const checking = setup.refresh('doubaocli')
    await vi.waitFor(() => expect(deps.readVersion).toHaveBeenCalledOnce())
    setup.pathChanged('doubaocli', false)
    finish('1.0.0')
    await checking
    expect(setup.snapshot().clients.doubaocli).toMatchObject({ checking: false, installed: false, updateAvailable: false })
    expect(setup.snapshot().clients.doubaocli?.version).toBeUndefined()
    expect(deps.latest).not.toHaveBeenCalled()
  })

  it.each(['codex', 'workbuddy', 'qoder', 'trae', 'minimax', 'doubaocli'] as const)('checks only %s and revalidates the installed version after update', async client => {
    const { setup, deps, setInstalled } = fixture()
    setInstalled()
    await setup.refresh(client)
    expect(deps.locate).toHaveBeenCalledExactlyOnceWith(client)
    expect(deps.latest).toHaveBeenCalledExactlyOnceWith(client)
    expect(setup.snapshot().clients[client]).toMatchObject({ version: '1.9.0', latestVersion: '1.10.0', updateAvailable: true })
    expect(deps.install).not.toHaveBeenCalled()
    await setup.run(client, 'update')
    expect(deps.install).toHaveBeenCalledExactlyOnceWith(client, expect.any(Function))
    expect(setup.snapshot().clients[client]).toMatchObject({ version: '1.10.0', updateAvailable: false, changed: { action: 'update' } })
  })
  it('uses the selected Gemini CLI self-updater and verifies its result without reinstalling', async () => {
    const { setup, deps, setInstalled } = fixture()
    setInstalled()
    await setup.refresh('gemini')
    expect(setup.snapshot().clients.gemini?.updateAvailable).toBe(true)
    await setup.run('gemini', 'update')
    expect(deps.updateAgy).toHaveBeenCalledExactlyOnceWith('/cli')
    expect(deps.install).not.toHaveBeenCalled()
    expect(setup.snapshot().clients.gemini).toMatchObject({ version: '1.10.0', updateAvailable: false, changed: { action: 'update' } })
  })
  it('blocks a pinned install, stale upgrade, and self-managed clients without reporting success', async () => {
    const { setup, deps, setInstalled } = fixture()
    setInstalled()
    await expect(setup.run('zcode', 'update')).rejects.toThrow('官方应用')
    deps.checkLocation.mockRejectedValueOnce(new Error('pinned'))
    await setup.run('codex', 'update')
    expect(deps.install).not.toHaveBeenCalled()
    expect(setup.snapshot().clients.codex?.error).toBe('pinned')
    deps.install.mockResolvedValueOnce(undefined)
    await setup.run('codex', 'update')
    expect(setup.snapshot().clients.codex?.error).toContain('1.9.0')
    expect(setup.snapshot().clients.codex?.changed).toBeUndefined()
  })
  it('installs ZCode on demand once and waits for desktop discovery before notifying the canvas', async () => {
    const { setup, deps, notify } = fixture()
    const job = setup.run('zcode', 'install')
    expect(setup.run('zcode', 'install')).toBe(job)
    expect(setup.snapshot().clients.zcode?.progress?.phase).toBe('waiting')
    const open = vi.fn(async () => ({ ok: true }))
    expect(await setup.login('zcode', open)).toMatchObject({ ok: false })
    expect(open).not.toHaveBeenCalled()
    await job
    expect(deps.locate).toHaveBeenCalledTimes(2)
    expect(deps.install).toHaveBeenCalledExactlyOnceWith('zcode', expect.any(Function))
    const states = notify.mock.calls.map(([state]) => state.clients.zcode)
    expect(states.some(state => state.progress?.bytes === 4 && state.progress.total === 10)).toBe(true)
    expect(states.some(state => state.progress?.phase === 'installing' && !state.changed)).toBe(true)
    expect(setup.snapshot().clients.zcode).toMatchObject({ installed: true, progress: undefined, changed: { action: 'install' } })
    const receipt = setup.snapshot().clients.zcode?.changed
    expect(await setup.login('zcode', open)).toEqual({ ok: true })
    expect(setup.snapshot().clients.zcode?.changed).toBe(receipt)
    await setup.run('zcode', 'install')
    expect(deps.install).toHaveBeenCalledTimes(1)
    expect(deps.readVersion).not.toHaveBeenCalled()
    expect(deps.latest).not.toHaveBeenCalled()
  })
  it('does not overwrite an incompatible ZCode desktop or report a failed installer as ready', async () => {
    const { setup, deps } = fixture()
    deps.locate.mockRejectedValueOnce(Object.assign(new Error('客户端缺少组件'), { installed: true }))
    await setup.run('zcode', 'install')
    expect(deps.install).not.toHaveBeenCalled()
    expect(setup.snapshot().clients.zcode?.error).toContain('缺少组件')
    deps.install.mockRejectedValueOnce(new Error('签名无效'))
    await setup.run('zcode', 'install')
    expect(setup.snapshot().clients.zcode).toMatchObject({ installed: false, progress: undefined, error: '签名无效' })
    deps.install.mockResolvedValueOnce(undefined)
    await setup.run('zcode', 'install')
    expect(setup.snapshot().clients.zcode?.error).toContain('未找到客户端')
    expect(setup.snapshot().clients.zcode?.changed).toBeUndefined()
    await setup.run('zcode', 'install')
    expect(setup.snapshot().clients.zcode).toMatchObject({ installed: true, error: undefined, changed: { action: 'install' } })
  })
  it('keeps a failed login available across version checks until the user retries', async () => {
    const { setup, setInstalled } = fixture()
    setInstalled()
    const failure = { ok: false, error: '网页登录未完成' }
    expect(await setup.login('minimax', async () => failure)).toEqual(failure)
    await setup.refresh()
    expect(setup.snapshot().clients.minimax).toMatchObject({ installed: true, loginError: failure.error, signingIn: false })
    expect(setup.snapshot().clients.codex?.loginError).toBeUndefined()
    await setup.login('minimax', async () => {
      expect(setup.snapshot().clients.minimax).toMatchObject({ loginError: undefined, signingIn: true })
      return { ok: true }
    })
    expect(setup.snapshot().clients.minimax).toMatchObject({ signingIn: false, loginError: undefined, changed: { action: 'login' } })
  })
  it('only installs after a click, reuses the job and publishes real progress before verifying the entry', async () => {
    const { setup, deps, notify } = fixture()
    await setup.refresh()
    expect(deps.install).not.toHaveBeenCalled()
    expect(deps.latest).not.toHaveBeenCalled()
    const job = setup.run('codex', 'install')
    expect(setup.snapshot().clients.codex?.progress?.phase).toBe('waiting')
    expect(setup.run('codex', 'install')).toBe(job)
    await job
    expect(deps.install).toHaveBeenCalledTimes(1)
    expect(notify.mock.calls.some(([s]) => s.clients.codex?.progress?.bytes === 4)).toBe(true)
    expect(setup.snapshot().clients.codex).toMatchObject({ installed: true, version: '1.10.0', updateAvailable: false, changed: { action: 'install' } })
    await setup.run('codex', 'install')
    expect(deps.install).toHaveBeenCalledTimes(1)
  })
  it('compares existing installations and only updates the selected client on request', async () => {
    const { setup, deps, setInstalled } = fixture()
    setInstalled()
    await setup.refresh()
    expect(setup.snapshot().clients.workbuddy).toMatchObject({ version: '1.9.0', latestVersion: '1.10.0', updateAvailable: true })
    expect(deps.install).not.toHaveBeenCalled()
    await setup.run('workbuddy', 'update')
    expect(deps.install).toHaveBeenCalledExactlyOnceWith('workbuddy', expect.any(Function))
    expect(setup.snapshot().clients.workbuddy?.updateAvailable).toBe(false)
    expect(setup.snapshot().clients.minimax?.updateAvailable).toBe(true)
    await setup.run('workbuddy', 'update')
    expect(deps.install).toHaveBeenCalledTimes(1)
  })
  it('coalesces scans, preserves the installed version offline, and retries a failed installation', async () => {
    const { setup, deps, setInstalled } = fixture()
    deps.install.mockResolvedValueOnce(undefined)
    await setup.run('minimax', 'install')
    expect(setup.snapshot().clients.minimax?.error).toContain('未找到客户端')
    await setup.run('minimax', 'install')
    expect(setup.snapshot().clients.minimax?.error).toBeUndefined()
    setInstalled()
    deps.latest.mockRejectedValue(new Error('offline'))
    await Promise.all([setup.refresh(), setup.refresh()])
    const zcode = supportsZCodeInstall(process.platform, process.arch)
    expect(deps.latest).toHaveBeenCalledTimes(zcode ? 8 : 7)
    expect(deps.latest).toHaveBeenCalledWith('doubaocli')
    expect(deps.latest).toHaveBeenCalledWith('gemini')
    expect(setup.snapshot().clients.zcode).toMatchObject({ installed: true, updateAvailable: false })
    expect(setup.snapshot().clients.zcode?.version).toBe(zcode ? '1.10.0' : undefined)
    expect(setup.snapshot().clients.minimax).toMatchObject({ installed: true, version: '1.10.0', updateAvailable: false, error: 'offline' })
  })
  it('does not downgrade a newer local release or treat build metadata as an update', () => {
    expect(hasCanvasCliUpdate('2.0.0', '1.99.0')).toBe(false)
    expect(hasCanvasCliUpdate('1.10.0+build', '1.10.0')).toBe(false)
    expect(hasCanvasCliUpdate('1.10.0-beta.2', '1.10.0')).toBe(true)
  })
})
