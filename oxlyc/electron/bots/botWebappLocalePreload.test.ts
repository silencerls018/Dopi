import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { expect, it, vi } from 'vitest'

// Exercise the actual one-file sandbox preload and the order in which the
// official provider installs its bridge, reads the scope, and changes <html lang>.
const source = ts.transpileModule(readFileSync(new URL('./botWebappLocalePreload.ts', import.meta.url), 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

function boot(machine: string) {
  const api = vi.fn<(_request: { path: string }) => Promise<{ display?: { language: string } }>>()
  const win = new EventTarget() as EventTarget & { hermesDesktop?: { api: typeof api; getMachineProfile?: () => Promise<{ locale: string }> } }
  const location = new URL('http://127.0.0.1:41234/?profile=test')
  const document = { documentElement: { lang: 'en' } }
  const send = vi.fn()
  let changed = () => {}
  vm.runInNewContext(source, {
    window: win, document, location, URLSearchParams, Event, Promise,
    MutationObserver: class {
      constructor(callback: () => void) { changed = callback }
      observe() {}
      disconnect() { changed = () => {} }
    },
    process: { isMainFrame: true, argv: ['--dopi-bot-origin=' + location.origin, '--dopi-bot-locale=' + machine] },
    require: () => ({ ipcRenderer: { send }, contextBridge: { executeInMainWorld: (v: { func: (language: string) => void; args: [string] }) => v.func(...v.args) } }),
  })
  expect(win.hermesDesktop).toBeUndefined()
  win.hermesDesktop = { api }
  return { api, send, bridge: win.hermesDesktop, setLang(lang: string) { document.documentElement.lang = lang; changed() } }
}
const request = { path: '/api/config?include_defaults=false', profile: 'test' }

it('keeps initial English hidden until Hermes has applied its inferred Chinese language', async () => {
  const f = boot('zh')
  const config = { display: undefined, get secret() { throw new Error('Must not access credentials') } }
  const result = Promise.resolve(config)
  f.api.mockReturnValue(result)
  expect(f.bridge.api(request)).toBe(result)
  await result
  expect((await f.bridge.getMachineProfile!()).locale).toBe('zh')
  expect(f.send).not.toHaveBeenCalled()
  f.setLang('zh')
  expect(f.send).toHaveBeenCalledExactlyOnceWith('oxlyc:bots:webapp:locale-ready')
})

it('publishes saved English on a Chinese system as soon as the owning profile resolves', async () => {
  const f = boot('zh-hant')
  f.api.mockResolvedValue({ display: { language: 'en' } })
  await f.bridge.api({ ...request, profile: 'elsewhere' } as typeof request)
  await f.bridge.api({ path: request.path })
  await f.bridge.getMachineProfile!()
  f.setLang('zh-hant')
  expect(f.send).not.toHaveBeenCalled()
  await f.bridge.api(request)
  expect(f.send).not.toHaveBeenCalled()
  f.setLang('en')
  expect(f.send).toHaveBeenCalledExactlyOnceWith('oxlyc:bots:webapp:locale-ready')
})

it('keeps an English system’s initial English hidden for an explicit Traditional Chinese choice', async () => {
  const f = boot('en')
  f.api.mockResolvedValue({ display: { language: 'zh-hant' } })
  await f.bridge.api(request)
  expect(f.send).not.toHaveBeenCalled()
  f.setLang('zh-hant')
  expect(f.send).toHaveBeenCalledExactlyOnceWith('oxlyc:bots:webapp:locale-ready')
})
