import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import type { NativeCanvasAgent } from '../../../electron/shared/nativeCanvas'
import { CanvasClientSetupActions } from './CanvasClientSetupActions'
import type { CanvasClientSetup } from './useCanvasClientSetup'

vi.mock('react-i18next', async () => {
  const { zhModelConnections } = await import('../../i18n/locales/modelConnections')
  const translations: Record<string, unknown> = { ...zhModelConnections.canvasAgents, ...zhModelConnections.canvasAgents.states }
  return { useTranslation: () => ({ t: (key: string) => translations[key.split('.').at(-1)!] || key }) }
})

afterEach(() => vi.unstubAllGlobals())

function renderActions(client: NativeCanvasAgent, state: Partial<CanvasClientSetup> = {}, installed = true, checking = false, emptyCatalog = false, signedIn = false) {
  const setup: CanvasClientSetup = {
    clients: {}, errors: {}, connectingDoubao: false, available: true, checking: false,
    refresh: vi.fn(), run: vi.fn(), login: vi.fn(), ...state,
  }
  return renderToStaticMarkup(<CanvasClientSetupActions client={client} setup={setup} installed={installed} checking={checking} signedIn={signedIn} emptyCatalog={emptyCatalog} onRefresh={vi.fn()} />)
}

it('stops prompting for login once an independent check confirms the Qoder account', () => {
  const state = { errors: { qoder: { action: 'login' as const, message: '登录失败' } } }
  expect(renderActions('qoder', state)).toContain('重新登录')
  const verified = renderActions('qoder', state, true, false, false, true)
  expect(verified).not.toMatch(/登录|role="alert"/)
  expect(renderActions('qoder', { clients: { qoder: { loginError: '登录超时' } } }, true, false, false, true)).toContain('重新登录')
  expect(renderActions('qoder', { clients: { qoder: { error: '版本查询失败' } } }, true, false, false, true)).toContain('版本查询失败')
})

it('keeps login and verification disabled while reading Qoder authorization', () => {
  const markup = renderActions('qoder', {}, true, true)
  expect(markup).toMatch(/data-setup-action="login" disabled="">正在检测/)
  expect(markup).toContain('data-setup-action="verify" disabled=""')
})

it('offers a user-initiated ZCode workspace only for a confirmed empty model list on Windows', () => {
  const openZCodeWorkspace = vi.fn()
  vi.stubGlobal('window', { oxlycDesktop: { platform: 'win32', nativeCanvas: { openZCodeWorkspace } } })
  expect(renderActions('zcode', {}, true, false, true)).toContain('>在 ZCode 中操作画布</button>')
  expect(renderActions('zcode')).toContain('>打开 ZCode</button>')
  expect(renderActions('doubao', {}, true, false, true)).not.toContain('在 ZCode 中操作画布')
  expect(openZCodeWorkspace).not.toHaveBeenCalled()
})

it('keeps the Doubao desktop connection action after a failed attempt', () => {
  const failure = '启动后未检测到连接端口。'
  const error = { action: 'login' as const, message: failure }
  const markup = renderActions('doubao', { errors: { doubao: error } })
  expect(markup).toContain('>打开豆包并连接</button>')
  expect(markup).toContain(failure)
  expect(markup).not.toContain('>重新登录</button>')
  expect(renderActions('codex', { errors: { codex: error } })).toContain('>重新登录</button>')
})

it('describes Doubao as connecting and disables action buttons during the connection', () => {
  const markup = renderActions('doubao', { connectingDoubao: true })
  expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>正在连接豆包…<\/button>/)
  expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>验证连接<\/button>/)
  expect(renderActions('doubao')).toContain('从菜单或托盘完全退出')
})

it('offers ZCode Desktop for model setup and lets the user verify the connection', () => {
  vi.stubGlobal('window', { oxlycDesktop: { platform: 'win32' } })
  const markup = renderActions('zcode')
  expect(markup).toContain('>打开 ZCode</button>')
  expect(markup).toContain('>验证连接</button>')
  expect(markup).not.toContain('>安装</button>')
})

it('keeps ZCode install, verification and retry in the app on Windows', () => {
  vi.stubGlobal('window', { oxlycDesktop: { platform: 'win32' } })
  const install = renderActions('zcode', {}, false)
  expect(install).toContain('>安装</button>')
  expect(install).not.toContain('href=')
  const progress = renderActions('zcode', { clients: { zcode: { progress: { phase: 'downloading', bytes: 42, total: 100 } } } }, false)
  expect(progress).toContain('42%')
  expect(progress).not.toContain('<button')
  const verify = renderActions('zcode', { clients: { zcode: { progress: { phase: 'verifying' } } } }, false)
  expect(verify).toContain('正在校验安装包')
  const failure = renderActions('zcode', { clients: { zcode: { error: '下载超时' } } }, false)
  expect(failure).toContain('下载超时')
  expect(failure).toContain('>重试安装</button>')
  expect(failure).not.toContain('href=')
  const detecting = renderActions('zcode', { clients: { zcode: { installed: true } } }, false, true)
  expect(detecting).toContain('正在检测')
  expect(detecting).not.toContain('>安装</button>')
})

it('retains the official ZCode desktop download elsewhere', () => {
  vi.stubGlobal('window', { oxlycDesktop: { platform: 'darwin' } })
  const markup = renderActions('zcode', {}, false)
  expect(markup).toContain('href="https://zcode.z.ai/cn"')
  expect(markup).not.toContain('>安装</button>')
})
