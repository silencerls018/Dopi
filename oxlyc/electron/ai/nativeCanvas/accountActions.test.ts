import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { registerCanvasAccounts } from './accountActions'
import { createCanvasClientSetup } from './clientSetup'
import { createNativeCanvasBridge } from './preload'
import { invalidateNativeAccount } from '../nativeAccountGuard'
import { accountInUse, assertAccountAvailable, trackAssistantUsage, withNativeAccountTask } from './usage'
import type { CanvasSetupSnapshot } from '../../shared/canvasClientSetup'

const host = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => Promise<unknown>>(),
  win: { webContents: { mainFrame: {}, isDestroyed: () => false } },
  logout: vi.fn(), label: vi.fn(), supports: vi.fn(),
}))
vi.mock('electron', () => ({
  ipcMain: { handle: (key: string, handler: (...args: unknown[]) => Promise<unknown>) => host.handlers.set(key, handler) },
}))
vi.mock('../../mainWindowRegistry', () => ({ getMainWindow: () => host.win }))
vi.mock('./accountIdentity', () => ({ readCanvasAccountLabel: host.label }))
vi.mock('./clientLogout', () => ({ canLogoutCanvasClient: host.supports, logoutCanvasClient: host.logout }))

const event = { sender: host.win.webContents, senderFrame: host.win.webContents.mainFrame }
const invoke = (name: string, ...args: unknown[]) => host.handlers.get('oxlyc:native-canvas:' + name)!(...args)
function fixture(currentLabel?: () => string | undefined) {
  const changes: string[] = []
  const setup = createCanvasClientSetup((snapshot: CanvasSetupSnapshot) => {
    for (const state of Object.values(snapshot.clients)) {
      if (state.changed?.revision === snapshot.revision) changes.push(state.changed.action)
    }
  })
  const status = vi.fn().mockResolvedValue({ installed: true, authState: 'required' })
  const login = vi.fn().mockResolvedValue({ ok: true })
  const invalidate = vi.fn()
  registerCanvasAccounts(setup, { status, login, openDoubaoAccountSwitcher: vi.fn() }, invalidate, currentLabel)
  return { setup, changes, status, login, invalidate }
}
function preloadFixture() {
  const capture = vi.fn()
  class ClickTarget {
    constructor(private button?: { type: string; dataset: Record<string, string> }) {}
    closest(selector: string) {
      expect(selector).toBe('button[data-account-confirm][data-account-agent]:enabled')
      return this.button
    }
  }
  vi.stubGlobal('window', { addEventListener: capture })
  vi.stubGlobal('Element', ClickTarget)
  const dispatch = vi.fn((channel: string, ...args: unknown[]) => host.handlers.get(channel)!(event, ...args))
  const { logout } = createNativeCanvasBridge({ invoke: dispatch, on: vi.fn(), removeListener: vi.fn() })
  expect(capture).toHaveBeenCalledExactlyOnceWith('click', expect.any(Function), true)
  const click = (dataset?: Record<string, string>, trusted = true) => {
    const input = { eventPhase: 1, isTrusted: trusted, button: 0, target: new ClickTarget(dataset && { type: 'button', dataset }) }
    capture.mock.calls[0][1](input)
    input.eventPhase = 3
    return input
  }
  return { click, logout: logout!, dispatch }
}
afterEach(() => { vi.unstubAllGlobals() })
beforeEach(() => {
  vi.clearAllMocks()
  host.logout.mockResolvedValue({ ok: true })
  host.label.mockResolvedValue('a***@b***.com')
  host.supports.mockResolvedValue(true)
})
describe('account controls in the main window', () => {
  it.each(['doubao', 'traedesktop', 'qoder'] as const)('invalidates old catalogs after a successful %s login handoff only', async agent => {
    const { login, invalidate } = fixture()
    login.mockResolvedValueOnce({ ok: false })
    await invoke('login', event, agent)
    expect(invalidate).not.toHaveBeenCalled()
    await invoke('login', event, agent)
    expect(invalidate).toHaveBeenCalledExactlyOnceWith(agent)
  })
  it('uses verified inventory metadata and discards any response that spans a switch', async () => {
    fixture(() => '山海')
    expect(await invoke('account-info', event, 'qoder')).toEqual({ label: '山海', canLogout: true })
    expect(host.label).not.toHaveBeenCalled()
    const pending = invoke('account-info', event, 'qoder')
    invalidateNativeAccount('qoder')
    expect(await pending).toEqual({ canLogout: false })
  })
  it('rejects untrusted frames, arbitrary commands, bad regions and desktop hand-offs', async () => {
    fixture()
    const iframe = { ...event, senderFrame: {} }
    for (const args of [[iframe, 'codex', 'logout'], [{ ...event, sender: { ...event.sender } }, 'codex', 'switch'],
      [event, 'doubao', 'switch'], [event, 'zcode', 'logout'], [event, 'codex', 'erase'], [event, 'minimax', 'switch', 'other'],
      [event, 'codex', 'switch', 'cn']]) expect(await invoke('logout', ...args)).toMatchObject({ ok: false })
    expect(await invoke('account-info', iframe, 'codex')).toEqual({ canLogout: false })
    expect(host.label).not.toHaveBeenCalled()
    expect(host.logout).not.toHaveBeenCalled()
    expect(await invoke('account-info', event, 'codex')).toEqual({ label: 'a***@b***.com', canLogout: true })
  })
  it('never dispatches direct, synthetic, unrelated or expired clicks to the account handler', async () => {
    const { login, invalidate, changes } = fixture()
    const { click, logout, dispatch } = preloadFixture()
    const button = { accountAgent: 'codex', accountConfirm: 'switch' }
    const cancelled = { ok: false, cancelled: true }
    expect(await logout('codex', 'switch')).toEqual(cancelled)
    click(button, false)
    expect(await logout('codex', 'switch')).toEqual(cancelled)
    click(button)
    click()
    expect(await logout('codex', 'switch')).toEqual(cancelled)
    click(button).eventPhase = 0
    expect(await logout('codex', 'switch')).toEqual(cancelled)
    expect(dispatch).not.toHaveBeenCalled()
    expect(host.logout).not.toHaveBeenCalled()
    expect(login).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    expect(changes).toEqual([])
  })
  it('binds each confirmation to one client, action and region and consumes it on the first attempt', async () => {
    const { login, changes } = fixture()
    const { click, logout, dispatch } = preloadFixture()
    const button = { accountAgent: 'minimax', accountConfirm: 'switch', accountRegion: 'global' }
    const cancelled = { ok: false, cancelled: true }
    click({ accountAgent: 'codex', accountConfirm: 'switch' })
    expect(await logout('workbuddy', 'switch')).toEqual(cancelled)
    click({ accountAgent: 'codex', accountConfirm: 'logout' })
    expect(await logout('codex', 'switch')).toEqual(cancelled)
    click(button)
    expect(await logout('minimax', 'switch', 'cn')).toEqual(cancelled)
    expect(await logout('minimax', 'switch', 'global')).toEqual(cancelled)
    expect(dispatch).not.toHaveBeenCalled()
    click(button)
    const first = logout('minimax', 'switch', 'global')
    expect(await logout('minimax', 'switch', 'global')).toEqual(cancelled)
    expect(await first).toEqual({ ok: true, signedOut: true })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith('oxlyc:native-canvas:logout', 'minimax', 'switch', 'global')
    expect(host.logout).toHaveBeenCalledOnce()
    expect(login).toHaveBeenCalledWith('minimax', 'global')
    expect(changes).toEqual(['logout', 'login'])
  })
  it.each(['drama', 'canvas'] as const)('blocks confirmation while another project uses the account for %s', async purpose => {
    fixture()
    const { click, logout } = preloadFixture()
    const release = trackAssistantUsage('codex', purpose)
    try {
      click({ accountAgent: 'codex', accountConfirm: 'logout' })
      expect(await logout('codex', 'logout')).toMatchObject({ ok: false, error: expect.any(String) })
      expect(host.logout).not.toHaveBeenCalled()
    } finally { release() }
  })
  it('does not interrupt another client of the same login', async () => {
    fixture()
    await withNativeAccountTask('workbuddy', async () => {
      expect(await invoke('logout', event, 'workbuddy', 'switch')).toMatchObject({ ok: false })
      expect(await invoke('logout', event, 'codex', 'logout')).toMatchObject({ ok: true })
    })
    expect(accountInUse('workbuddy')).toBe(false)
  })
  it('blocks concurrent operations and only hands off after a fresh negative login check', async () => {
    const { status, setup, changes, login, invalidate } = fixture()
    let finish!: () => void
    host.logout.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ ok: true }) }))
    const run = invoke('logout', event, 'minimax', 'switch', 'global')
    await vi.waitFor(() => expect(host.logout).toHaveBeenCalledOnce())
    expect(setup.snapshot().clients.minimax?.signingOut).toBe(true)
    expect(() => assertAccountAvailable('minimax')).toThrow('账号操作')
    expect(await invoke('logout', event, 'minimax', 'logout')).toMatchObject({ ok: false })
    expect(host.logout).toHaveBeenCalledOnce()
    expect(await invoke('login', event, 'minimax')).toMatchObject({ ok: false })
    await expect(setup.run('minimax', 'install')).rejects.toThrow()
    expect(login).not.toHaveBeenCalled()
    finish()
    expect(await run).toEqual({ ok: true, signedOut: true })
    expect(accountInUse('minimax')).toBe(false)
    expect(status).toHaveBeenCalledWith('minimax', true)
    expect(invalidate.mock.invocationCallOrder[0]).toBeLessThan(status.mock.invocationCallOrder[0])
    expect(status.mock.invocationCallOrder[0]).toBeLessThan(login.mock.invocationCallOrder[0])
    expect(login).toHaveBeenCalledWith('minimax', 'global')
    expect(invalidate.mock.calls).toEqual([['minimax'], ['minimax']])
    expect(changes).toEqual(['logout', 'login'])
    expect(setup.snapshot().clients.minimax).toMatchObject({ signingOut: false, signingIn: false })
  })
  it.each(['unknown', 'verified', 'error'])('does not start login if verification returns %s', async authState => {
    const { login, status, invalidate } = fixture()
    status.mockResolvedValue({ authState })
    expect(await invoke('logout', event, 'workbuddy', 'switch')).toMatchObject({ ok: false })
    expect(login).not.toHaveBeenCalled()
    expect(invalidate).toHaveBeenCalledWith('workbuddy')
  })
  it('keeps a failed exit separate from an unsuccessful reauthorization', async () => {
    const { login, changes } = fixture()
    host.logout.mockResolvedValueOnce({ ok: false, error: '未能退出' })
    expect(await invoke('logout', event, 'codex', 'switch')).toEqual({ ok: false, error: '未能退出' })
    expect(login).not.toHaveBeenCalled()
    login.mockResolvedValueOnce({ ok: false, error: '授权未完成' })
    expect(await invoke('logout', event, 'codex', 'switch')).toEqual({ ok: false, signedOut: true, error: '授权未完成' })
    expect(changes).toEqual(['logout'])
  })
  it('leaves the client signed out when no switch was requested', async () => {
    const { login, changes } = fixture()
    const { click, logout, dispatch } = preloadFixture()
    click({ accountAgent: 'codex', accountConfirm: 'logout' })
    expect(await logout('codex', 'logout')).toEqual({ ok: true, signedOut: true })
    expect(dispatch).toHaveBeenCalledExactlyOnceWith('oxlyc:native-canvas:logout', 'codex', 'logout', undefined)
    expect(login).not.toHaveBeenCalled()
    expect(changes).toEqual(['logout'])
  })
  it('does not launch authorization after the confirming frame has been replaced', async () => {
    const { login, changes } = fixture()
    const original = { ...event }
    host.logout.mockImplementationOnce(async () => {
      original.senderFrame = {}
      return { ok: true }
    })
    expect(await invoke('logout', original, 'codex', 'switch')).toEqual({ ok: true, signedOut: true })
    expect(login).not.toHaveBeenCalled()
    expect(changes).toEqual(['logout'])
  })
})
