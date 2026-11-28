import { describe, expect, it, vi } from 'vitest'
import { createCanvasClientSetup } from './clientSetup'
import { hasCanvasCliUpdate } from '../nativeCliRelease'
import type { ClientInstallProgress } from '../../shared/canvasClientSetup'

function fixture() {
  let installed = false, version = '1.9.0'
  const entry = { hostExe: '/cli', installDir: '/' }
  const deps = {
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
    expect(deps.latest).toHaveBeenCalledTimes(6)
    expect(deps.latest).toHaveBeenCalledWith('doubaocli')
    expect(deps.latest).not.toHaveBeenCalledWith('gemini')
    expect(setup.snapshot().clients.minimax).toMatchObject({ installed: true, version: '1.10.0', updateAvailable: false, error: 'offline' })
  })
  it('does not downgrade a newer local release or treat build metadata as an update', () => {
    expect(hasCanvasCliUpdate('2.0.0', '1.99.0')).toBe(false)
    expect(hasCanvasCliUpdate('1.10.0+build', '1.10.0')).toBe(false)
    expect(hasCanvasCliUpdate('1.10.0-beta.2', '1.10.0')).toBe(true)
  })
})
