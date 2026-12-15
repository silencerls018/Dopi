import { EventEmitter } from 'node:events'
import { runInNewContext } from 'node:vm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nativePaneBounds, registerBotWebappPane } from './botWebappPane'
import { attachWebappPermissions } from './botWebappPermissions'

type IpcHandler = (...args: unknown[]) => unknown
type ViewOptions = { webPreferences: Electron.WebPreferences }
type MockView = {
  location: URL
  options: ViewOptions
  setBounds: ReturnType<typeof vi.fn>
  setVisible: ReturnType<typeof vi.fn>
  webContents: EventEmitter & {
    session?: Electron.Session
    close: ReturnType<typeof vi.fn>
    executeJavaScriptInIsolatedWorld: ReturnType<typeof vi.fn>
    setWindowOpenHandler: ReturnType<typeof vi.fn>
  }
}

const state = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(), owners: new Map<unknown, EventEmitter>(), views: [] as MockView[],
  openExternal: vi.fn(async (_url: string) => {}),
  authorize: vi.fn(async () => ({ response: 0 })),
  autoCommit: true,
  readStatus: vi.fn(),
  resetAt: vi.fn(() => 0),
}))
vi.mock('./desktopBotBackground', () => ({ readDesktopBotStatus: state.readStatus }))
vi.mock('../projects/projectTaskReset', () => ({ projectTaskResetAt: state.resetAt }))
vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  const register = (name: string, fn: IpcHandler) => state.handlers.set(name, fn)
  return {
    app: { getPreferredSystemLanguages: () => ['zh-Hant-HK', 'en-GB'], getLocale: () => 'en' },
    ipcMain: { handle: register, on: register },
    shell: { openExternal: state.openExternal },
    dialog: { showMessageBox: state.authorize }, systemPreferences: { askForMediaAccess: vi.fn(async () => true) },
    BrowserWindow: { fromWebContents: (sender: unknown) => state.owners.get(sender) },
    session: { fromPartition: () => ({ setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }) },
    WebContentsView: class {
      location = new URL('http://127.0.0.1:48123/?profile=oxlyc')
      setVisible = vi.fn(); setBounds = vi.fn(); getVisible = () => this.setVisible.mock.lastCall?.[0] === true
      webContents = Object.assign(new EventEmitter(), {
        ipc: new EventEmitter(), mainFrame: { url: 'http://127.0.0.1:48123/' },
        executeJavaScriptInIsolatedWorld: vi.fn(async (_world: number, [{ code }]: { code: string }[]) => runInNewContext(code, { location: this.location })),
        getURL: () => 'http://127.0.0.1:48123/', setWindowOpenHandler: vi.fn(), isDestroyed: () => false, isFocused: () => false,
        loadURL: async () => {
          if (state.autoCommit) queueMicrotask(() => this.webContents.emit('did-navigate', {}, this.webContents.getURL(), 200, 'OK'))
        }, close: vi.fn(),
      })
      constructor(public options: ViewOptions) {
        state.views.push(this)
      }
    },
  }
})
const ticket = new URL('http://127.0.0.1:48123/webapp/launch#ticket=fixture')
const bounds = { x: 50, y: 20, width: 300, height: 180 }
function windowFixture() {
  const wc = Object.assign(new EventEmitter(), {
    mainFrame: {}, isDestroyed: () => false, getURL: () => 'file:///app/#/studio?projectId=p', getZoomFactor: () => 1, send: vi.fn(),
  })
  const owner = Object.assign(new EventEmitter(), {
    id: state.owners.size + 1, webContents: wc, isDestroyed: () => false, isFocused: () => true, getContentSize: () => [800, 600],
    contentView: { addChildView: vi.fn(), removeChildView: vi.fn() },
  })
  state.owners.set(wc, owner)
  return { event: { sender: wc, senderFrame: wc.mainFrame }, owner }
}
const call = (method: string, ...args: unknown[]) => state.handlers.get('oxlyc:bots:webapp:' + method)!(...args)

describe('native BOT pane', () => {
  beforeEach(() => { state.handlers.clear(); state.views.length = 0; state.owners.clear(); state.openExternal.mockClear(); state.autoCommit = true })
  it('clips CSS bounds to the native content rectangle and hides fully covered or invalid slots', () => {
    expect(nativePaneBounds({ x: -10, y: 50, width: 60, height: 80 }, 2, [90, 180])).toEqual({ x: 0, y: 100, width: 90, height: 80 })
    expect(nativePaneBounds(null, 1, [800, 600])).toBeNull()
    expect(nativePaneBounds({ ...bounds, x: Infinity }, 1, [800, 600])).toBeNull()
  })
  it('scopes attach, resize, hide, teardown and navigation to the owning project window', async () => {
    const { event, owner } = windowFixture(), foreign = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await expect(call('open', { ...event, senderFrame: {} }, 'p', 'slot', bounds)).rejects.toThrow()
    await expect(call('open', event, 'another', 'slot', bounds)).rejects.toThrow()
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    expect(view.options.webPreferences).toMatchObject({ nodeIntegration: false, contextIsolation: true, sandbox: true })
    expect(view.options.webPreferences.preload).toBeUndefined()
    expect(view.options.webPreferences.additionalArguments).toBeUndefined()
    expect(view.setBounds).toHaveBeenCalledWith(bounds)
    const nav = { url: 'file:///private', preventDefault: vi.fn() }
    view.webContents.emit('will-navigate', nav)
    expect(nav.preventDefault).toHaveBeenCalledOnce()
    call('close', foreign.event, 'slot')
    call('bounds', event, 'slot', null)
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
    call('bounds', event, 'slot', bounds)
    expect(view.setVisible).toHaveBeenLastCalledWith(true)
    event.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true, url: 'file:///app/#/studio?projectId=another' })
    expect(owner.contentView.removeChildView).toHaveBeenCalledWith(view)
    expect(view.webContents.close).toHaveBeenCalledOnce()
    dispose()
  })
  it('opens either verified side of a dispatch with the native same-document session route', async () => {
    const { event } = windowFixture()
    const signIn = vi.fn(async () => ticket)
    const dispose = registerBotWebappPane(signIn)
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    state.readStatus.mockResolvedValue({ sessions: [{ projectId: 'p', updatedAt: 100, profile: 'gaffer', sessionId: 'delivery:abc',
      work: { sessionId: '20261212_103045_abcd', sender: 'film-director', senderSessionId: 'origin' } }] })
    const focus = (profile: string, sessionId: string) => call('focus-session', event, 'slot', profile, sessionId)
    expect(await focus('gaffer', '20261212_103045_abcd')).toBe(true)
    expect(view.location.href).toBe('http://127.0.0.1:48123/?profile=oxlyc#/20261212_103045_abcd?profile=gaffer')
    expect(await focus('film-director', 'origin')).toBe(true)
    expect(view.location.hash).toBe('#/origin?profile=film-director')
    expect(signIn).toHaveBeenCalledOnce()
    expect(view.webContents.close).not.toHaveBeenCalled()
    dispose()
  })
  it('rejects fabricated, foreign, stale, hidden and reset targets without changing the active chat', async () => {
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    const row = { projectId: 'p', updatedAt: 100, profile: 'gaffer', work: { sessionId: 'known' } }
    state.readStatus.mockResolvedValue({ sessions: [row, { ...row, work: { sessionId: 'settings' } },
      { ...row, projectId: 'q', work: { sessionId: 'foreign' } }] })
    const focus = (sessionId = 'known', profile = 'gaffer') => call('focus-session', event, 'slot', profile, sessionId)
    expect(await call('focus-session', windowFixture().event, 'slot', 'gaffer', 'known')).toBe(false)
    expect(await call('focus-session', event, 'other', 'gaffer', 'known')).toBe(false)
    expect(await focus('known', 'film-director')).toBe(false)
    for (const id of ['settings', 'foreign', 'delivery:abc', 'unseen', '', 'known?profile=another']) expect(await focus(id)).toBe(false)
    state.resetAt.mockReturnValueOnce(100)
    expect(await focus()).toBe(false)
    call('bounds', event, 'slot', null)
    expect(await focus()).toBe(false)
    call('bounds', event, 'slot', bounds)
    const pending = focus()
    call('close', event, 'slot')
    expect(await pending).toBe(false)
    expect(view.webContents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled()
    dispose()
  })
  it('does not navigate when the guest has left the authenticated root', async () => {
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    state.readStatus.mockResolvedValue({ sessions: [{ projectId: 'p', updatedAt: 100, profile: 'gaffer', work: { sessionId: 'known' } }] })
    for (const url of ['http://127.0.0.1:4000/', 'http://127.0.0.1:48123/webapp/launch']) {
      view.location = new URL(url)
      expect(await call('focus-session', event, 'slot', 'gaffer', 'known')).toBe(false)
      expect(view.location.hash).toBe('')
    }
    dispose()
  })
  it('drops a late ticket when a pending mount is cancelled', async () => {
    const { event } = windowFixture()
    let release!: (url: URL) => void
    registerBotWebappPane(() => new Promise(resolve => { release = resolve }))
    const opening = call('open', event, 'p', 'one', bounds)
    call('close', event, 'one')
    release(ticket)
    await opening
    expect(state.views).toHaveLength(0)
  })
  it('waits out a temporary stall and restores the same guest and bounds without re-signing in', async () => {
    const { event } = windowFixture()
    const signIn = vi.fn(async () => ticket)
    const dispose = registerBotWebappPane(signIn)
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    const progress = (stage: string) => ['oxlyc:bots:webapp:progress', { viewId: 'slot', stage }]
    vi.useFakeTimers()
    try {
      event.sender.send.mockClear()
      view.webContents.emit('unresponsive')
      vi.advanceTimersByTime(4900)
      view.webContents.emit('responsive')
      vi.advanceTimersByTime(200)
      expect(event.sender.send).not.toHaveBeenCalled()
      view.webContents.emit('unresponsive')
      vi.advanceTimersByTime(5000)
      expect(event.sender.send).toHaveBeenCalledWith(...progress('stalled'))
      call('bounds', event, 'slot', bounds)
      expect(view.setVisible).toHaveBeenLastCalledWith(false)
      view.webContents.emit('responsive')
      expect(view.setVisible).toHaveBeenLastCalledWith(true)
      expect(event.sender.send).toHaveBeenCalledWith(...progress('responsive'))
      expect(view.webContents.close).not.toHaveBeenCalled()
      expect(signIn).toHaveBeenCalledOnce()
      view.webContents.emit('unresponsive')
      dispose()
      vi.advanceTimersByTime(6000)
      expect(event.sender.send).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers(); dispose() }
  })
  it('allows only a user-activated native pop-out in the same project partition and closes it on teardown', async () => {
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await call('open', event, 'p', 'slot', bounds)
    const [view] = state.views
    const contents = view.webContents
    contents.session = view.options.webPreferences.session
    const popup = contents.setWindowOpenHandler.mock.calls[0][0]
    const url = ticket.origin + '/webapp/window#channel=984e66bb-89dc-4da7-a86f-bb37fca9487e&query=%3Fwin%3Dsecondary&route=%2Fsession'
    expect(popup({ url }).action).toBe('deny')
    contents.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'left' })
    expect(popup({ url, postBody: {} }).action).toBe('deny')
    expect(popup({ url: url + '&ticket=test' }).action).toBe('deny')
    expect(popup({ url: url.replace('48123', '48125') }).action).toBe('deny')
    expect(popup({ url }).action).toBe('allow')
    expect(popup({ url }).action).toBe('deny')
    contents.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' })
    expect(popup({ url }).overrideBrowserWindowOptions.webPreferences).toEqual(view.options.webPreferences)
    const child = Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(), session: contents.session,
    }), isDestroyed: () => false, destroy: vi.fn() })
    contents.emit('did-create-window', child, { url })
    const blocked = { url: 'https://another.invalid', preventDefault: vi.fn() }
    child.webContents.emit('will-navigate', blocked)
    expect(blocked.preventDefault).toHaveBeenCalledOnce()
    expect(child.destroy).not.toHaveBeenCalled()
    dispose()
    expect(child.destroy).toHaveBeenCalledOnce()
  })
  it('opens only project blob previews without a preload, navigation, or nested windows', async () => {
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await call('open', event, 'p', 'preview', bounds)
    const [view] = state.views
    const contents = view.webContents
    contents.session = view.options.webPreferences.session
    const popup = contents.setWindowOpenHandler.mock.calls[0][0]
    const url = 'blob:' + ticket.origin + '/22535620-7cf8-4e4d-877e-c6a714a1913a'
    expect(popup({ url }).action).toBe('deny')
    contents.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'left' })
    expect(popup({ url: url.replace('48123', '48124') }).action).toBe('deny')
    expect(popup({ url: url + '?x' }).action).toBe('deny')
    const prefs = popup({ url }).overrideBrowserWindowOptions.webPreferences
    expect(prefs.preload).toBeUndefined()
    expect(prefs).toMatchObject({ nodeIntegration: false, sandbox: true, contextIsolation: true })
    const child = Object.assign(new EventEmitter(), { webContents: Object.assign(new EventEmitter(), {
      setWindowOpenHandler: vi.fn(), session: contents.session,
    }), isDestroyed: () => false, destroy: vi.fn() })
    contents.emit('did-create-window', child, { url })
    expect(child.webContents.setWindowOpenHandler.mock.calls[0][0]({ url }).action).toBe('deny')
    const preventDefault = vi.fn()
    child.webContents.emit('will-navigate', { url, preventDefault })
    expect(preventDefault).not.toHaveBeenCalled()
    child.webContents.emit('will-navigate', { url: ticket.href, preventDefault })
    expect(preventDefault).toHaveBeenCalledOnce()
    dispose()
    expect(child.destroy).toHaveBeenCalledOnce()
  })
  it('reopens an unavailable handoff document once with a fresh ticket, without waiting for its redirect', async () => {
    state.autoCommit = false
    const { event } = windowFixture()
    const signIn = vi.fn(async () => ticket)
    const dispose = registerBotWebappPane(signIn)
    const opened = call('open', event, 'p', 'slot', bounds)
    await Promise.resolve()
    const view = state.views[0]
    view.webContents.emit('did-navigate', {}, ticket.href, 503, 'Unavailable')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledTimes(2))
    view.webContents.emit('did-navigate', {}, ticket.href, 503, 'Unavailable')
    await expect(opened).rejects.toThrow('正在启动')
    expect(view.setVisible).not.toHaveBeenCalledWith(true)
    dispose()
  })
  it('sizes the hidden view during login and shows it at the authenticated document commit before subresources finish', async () => {
    state.autoCommit = false
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    const opened = call('open', event, 'p', 'slot', null)
    await Promise.resolve()
    const view = state.views[0]
    call('bounds', event, 'slot', bounds)
    expect(view.setBounds).toHaveBeenLastCalledWith(bounds)
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
    view.webContents.emit('did-navigate', {}, ticket.href, 200, 'OK')
    expect(view.setVisible).toHaveBeenLastCalledWith(false)
    view.webContents.emit('did-navigate', {}, ticket.origin + '/', 200, 'OK')
    await opened
    expect(view.setVisible).toHaveBeenLastCalledWith(true)
    dispose()
  })
  it('scopes foreground copying and optional microphone/notification permission to the authenticated site', async () => {
    const { owner } = windowFixture(), origin = ticket.origin
    const contents = Object.assign(new EventEmitter(), { isFocused: vi.fn(() => true) }) as unknown as Electron.WebContents
    const isolated = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }
    const foreground = vi.fn(() => true)
    const detach = attachWebappPermissions(isolated as unknown as Electron.Session, contents, {
      owner: owner as unknown as Electron.BrowserWindow, origin, visible: foreground,
    })
    const check = (permission: string) => isolated.setPermissionCheckHandler.mock.calls[0][0](contents, permission, origin, { isMainFrame: true })
    const ask = (permission: string, extra = {}) => new Promise(resolve =>
      isolated.setPermissionRequestHandler.mock.calls[0][0](contents, permission, resolve, { isMainFrame: true, requestingUrl: origin, ...extra }))
    expect(check('clipboard-sanitized-write')).toBe(true)
    expect(await ask('clipboard-read')).toBe(false)
    expect(await ask('media', { mediaTypes: ['video'] })).toBe(false)
    expect(await ask('notifications', { requestingUrl: 'https://elsewhere.invalid' })).toBe(false)
    expect(await ask('notifications', { isMainFrame: false })).toBe(false)
    foreground.mockReturnValue(false)
    expect(check('clipboard-sanitized-write')).toBe(false)
    expect(await ask('notifications')).toBe(false)
    foreground.mockReturnValue(true)
    expect(check('notifications')).toBe(false)
    expect(await ask('notifications')).toBe(true)
    expect(check('notifications')).toBe(true)
    expect(await ask('media', { mediaTypes: ['audio'] })).toBe(true)
    expect(await ask('media', { mediaTypes: ['video', 'audio'] })).toBe(false)
    detach()
    expect(check('clipboard-sanitized-write')).toBe(false)
  })
  it('opens clicked remote links in the system browser and keeps the local login ticket in the guest', async () => {
    const { event } = windowFixture()
    const dispose = registerBotWebappPane(async () => ticket)
    await call('open', event, 'p', 'slot', bounds)
    const contents = state.views[0].webContents
    const popup = (url: string) => contents.setWindowOpenHandler.mock.calls[0][0]({ url })
    const help = 'https://hermes-agent.nousresearch.com/docs/'
    expect(popup(help)).toEqual({ action: 'deny' })
    contents.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'left' })
    for (const url of [ticket.href, ticket.href.replace('127.0.0.1', 'localhost'), 'file:///C:/x', 'javascript:alert(1)']) popup(url)
    expect(state.openExternal).not.toHaveBeenCalled()
    expect(popup(help)).toEqual({ action: 'deny' })
    expect(state.openExternal).toHaveBeenCalledExactlyOnceWith(help)
    popup(help)
    expect(state.openExternal).toHaveBeenCalledTimes(1)
    contents.emit('before-input-event', {}, { type: 'keyDown', key: 'Enter' })
    const navigation = { isMainFrame: true, url: 'https://example.com/oauth', preventDefault: vi.fn() }
    contents.emit('will-redirect', navigation)
    expect(navigation.preventDefault).toHaveBeenCalledOnce()
    expect(state.openExternal).toHaveBeenCalledTimes(1)
    contents.emit('will-navigate', navigation)
    expect(state.openExternal).toHaveBeenLastCalledWith(navigation.url)
    const click = (url: string) => {
      contents.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'left' })
      popup(url)
    }
    event.sender.send.mockClear()
    click('https://dopi.invalid/drama-library/p?panel=rewrite')
    expect(event.sender.send).toHaveBeenCalledExactlyOnceWith('oxlyc:open-drama-assets', { projectId: 'p', openRewrite: true })
    click('https://dopi.invalid/drama-library/another')
    click('https://dopi.invalid/other')
    expect(event.sender.send).toHaveBeenCalledTimes(1)
    expect(state.openExternal).toHaveBeenCalledTimes(2)
    dispose()
  })
})
