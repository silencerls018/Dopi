import type { DesktopBridge } from '../../src/desktop/bridge'
import type { LibtvCanvasMutation, LibtvCanvasState } from '../../src/desktop/libtvCanvasBridgeTypes'
import { setAppLocale } from '../../src/i18n'

export function installLibtvSettingsStub(bridge: DesktopBridge, disconnected = false): void {
  const fixture = { loggedIn: !disconnected, authorized: false, creates: 0, renames: 0, selects: 0, opened: [] as string[], fail: false, holdSelect: false, releaseSelect: () => {}, locale: setAppLocale }
  const state: LibtvCanvasState = { scope: 'account:fixture', current: { uuid: 'canvas-a', name: '短片 · 雨夜车站' }, missing: false, canvases: [{ uuid: 'canvas-a', name: '短片 · 雨夜车站' }, { uuid: 'canvas-b', name: '角色设计 · 林间旅人' }] }
  const copy = () => structuredClone(state)
  const check = (input: LibtvCanvasMutation) => { if (fixture.fail) throw new Error('模拟网络错误，请稍后重试。'); if (input.scope !== state.scope) throw new Error('账户已切换') }
  bridge.libtv = {
    status: async () => ({ installed: true, loggedIn: fixture.loggedIn, version: '1.1.3', needsUpdate: false, account: '创作账号' }),
    syncModels: async () => ({ ok: true, updated: 12, skipped: 0, message: '模型已同步' }),
    loginStart: async () => { fixture.loggedIn = true; return { ok: true, message: '' } },
    install: async () => ({ ok: true, message: '' }), logout: async () => { fixture.loggedIn = false; return { ok: true } },
    canvases: {
      list: async () => { await new Promise(resolve => setTimeout(resolve, 60)); return copy() },
      create: async input => { check(input); fixture.creates++; state.current = { uuid: `created-${fixture.creates}`, name: input.name! }; state.canvases.unshift(state.current); return copy() },
      rename: async input => { check(input); fixture.renames++; state.current!.name = input.name!; state.canvases.find(row => row.uuid === input.uuid)!.name = input.name!; return copy() },
      select: async input => {
        fixture.selects++
        if (fixture.holdSelect) await new Promise<void>(resolve => { fixture.releaseSelect = resolve })
        check(input); state.current = state.canvases.find(row => row.uuid === input.uuid)!; return copy()
      },
      open: async input => { check(input); fixture.opened.push(`https://www.liblib.tv/canvas?projectId=${input.uuid}`) },
    },
  }
  bridge.libtvMcp = {
    status: async () => ({ authorized: fixture.authorized, enabled: fixture.authorized, connected: fixture.authorized, pending: false, toolCount: 3, message: '' }),
    loginStart: async () => { fixture.authorized = true; return { ok: true, message: '' } }, cancelLogin: async () => {},
    setEnabled: async () => {}, logout: async () => { fixture.authorized = false },
  }
  setAppLocale('zh-CN')
  Object.assign(window, { libtvSettingsFixture: fixture })
}
