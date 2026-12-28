import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { attachWebappPermissions } from './botWebappPermissions'
import { setUiTextLocale } from '../i18n/uiText'

const ask = vi.hoisted(() => vi.fn<() => Promise<{ response: number }>>())
vi.mock('electron', () => ({ dialog: { showMessageBox: ask }, systemPreferences: {} }))

const origin = 'http://127.0.0.1:40123'

function fixture() {
  const session = { setPermissionCheckHandler: vi.fn(), setPermissionRequestHandler: vi.fn() }
  const owner = { isDestroyed: () => false, isFocused: vi.fn(() => true) }
  const visible = vi.fn(() => true)
  const contents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isFocused: vi.fn(() => true), getURL: vi.fn(() => origin + '/#/settings'),
  })
  const detach = attachWebappPermissions(session as unknown as Electron.Session, contents as unknown as Electron.WebContents,
    { owner: owner as unknown as Electron.BrowserWindow, origin, visible })
  const request = (details = {}, source = contents, permission = 'clipboard-read') => new Promise<boolean>(resolve => {
    session.setPermissionRequestHandler.mock.calls[0][0](source, permission, resolve,
      { requestingUrl: origin + '/', isMainFrame: true, ...details })
  })
  const check = () => session.setPermissionCheckHandler.mock.calls[0][0](contents, 'clipboard-read', origin, { isMainFrame: true })
  const click = () => contents.emit('before-mouse-event', {}, { type: 'mouseUp', button: 'left' })
  const key = (key: string, flags = {}) => contents.emit('before-input-event', {}, { type: 'keyDown', key, ...flags })
  return { owner, visible, contents, detach, request, check, click, key }
}

describe('project Hermes Webapp clipboard reads', () => {
  beforeEach(() => { ask.mockReset().mockResolvedValue({ response: 0 }) })
  afterEach(() => { vi.useRealTimers(); setUiTextLocale('zh-CN') })

  it.each([
    ['clipboard-read', 'clipboard once', '读取一次剪贴板内容', 'Allow once'],
    ['media', 'microphone', '麦克风', 'Allow'],
    ['notifications', 'system notifications', '系统通知', 'Allow'],
  ])('uses the current language without changing the default deny choice for %s', async (permission, en, zh, allow) => {
    const { click, request, owner } = fixture()
    ask.mockResolvedValue({ response: 1 })
    setUiTextLocale('en')
    click()
    expect(await request({ mediaTypes: ['audio'] }, undefined, permission)).toBe(false)
    expect(ask).toHaveBeenLastCalledWith(owner, expect.objectContaining({
      message: expect.stringContaining(en), buttons: [allow, 'Not now'], defaultId: 1, cancelId: 1,
    }))
    setUiTextLocale('zh-CN')
    click()
    expect(await request({ mediaTypes: ['audio'] }, undefined, permission)).toBe(false)
    expect(ask).toHaveBeenLastCalledWith(owner, expect.objectContaining({
      message: expect.stringContaining(zh), buttons: [permission === 'clipboard-read' ? '仅允许这一次' : '允许', '暂不允许'],
      defaultId: 1, cancelId: 1,
    }))
  })

  it('requires consent for each click or paste shortcut, without a standing permission', async () => {
    const { click, key, request, check, owner } = fixture()
    expect(await request()).toBe(false)
    click()
    expect(check()).toBe(false)
    expect(await request()).toBe(true)
    expect(ask).toHaveBeenCalledWith(owner, expect.objectContaining({
      buttons: ['仅允许这一次', '暂不允许'], defaultId: 1, cancelId: 1,
    }))
    expect(check()).toBe(false)
    expect(await request()).toBe(false)
    ask.mockResolvedValueOnce({ response: 1 })
    key('V', { control: true, shift: true })
    expect(await request()).toBe(false)
    expect(await request()).toBe(false)
    key('v', { meta: true })
    expect(await request()).toBe(true)
    expect(ask).toHaveBeenCalledTimes(3)
  })

  it('rejects unrelated, synthetic, stale, hidden and background actions', async () => {
    vi.useFakeTimers()
    const { contents, key, click, visible, owner, request } = fixture()
    key('v')
    expect(await request()).toBe(false)
    key('v', { control: true, isAutoRepeat: true })
    expect(await request()).toBe(false)
    click()
    vi.advanceTimersByTime(3000)
    expect(await request()).toBe(false)
    click()
    contents.emit('blur')
    expect(await request()).toBe(false)
    for (const foreground of [visible, owner.isFocused, contents.isFocused]) {
      foreground.mockReturnValue(false)
      click()
      foreground.mockReturnValue(true)
      expect(await request()).toBe(false)
      click()
      foreground.mockReturnValue(false)
      expect(await request()).toBe(false)
      foreground.mockReturnValue(true)
    }
    expect(ask).not.toHaveBeenCalled()
  })

  it('scopes the request to the focused, registered main frame at the project origin', async () => {
    const { click, contents, request, detach } = fixture()
    click()
    expect(await request({ isMainFrame: false })).toBe(false)
    expect(await request({ requestingUrl: 'http://127.0.0.1:40124/' })).toBe(false)
    expect(await request({}, fixture().contents)).toBe(false)
    for (const url of ['https://other.invalid/', origin + '/webapp/window', 'blob:' + origin + '/preview']) {
      contents.getURL.mockReturnValue(url)
      click()
      expect(await request()).toBe(false)
    }
    detach()
    expect(contents.eventNames()).toHaveLength(0)
    expect(ask).not.toHaveBeenCalled()
  })

  it.each(['detached', 'hidden', 'navigated', 'unfocused'])('rejects overlapping requests and a late grant when %s', async reason => {
    const { click, contents, request, visible, detach } = fixture()
    let answer!: (choice: { response: number }) => void
    ask.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
    click()
    const first = request()
    click()
    expect(await request()).toBe(false)
    if (reason === 'detached') detach()
    if (reason === 'hidden') visible.mockReturnValue(false)
    if (reason === 'navigated') contents.emit('did-start-navigation', { isMainFrame: true })
    if (reason === 'unfocused') contents.isFocused.mockReturnValue(false)
    answer({ response: 0 })
    expect(await first).toBe(false)
    expect(ask).toHaveBeenCalledOnce()
  })

  it('denies a failed prompt and accepts a fresh terminal context-menu action', async () => {
    const { contents, request, click } = fixture()
    ask.mockRejectedValueOnce(new Error('dialog closed'))
    click()
    expect(await request()).toBe(false)
    expect(await request()).toBe(false)
    contents.emit('before-mouse-event', {}, { type: 'mouseDown', button: 'right' })
    expect(await request()).toBe(true)
  })
})
