// A standalone sandboxed preload. No privileged API is exposed to the page.
// Hermes installs its browser bridge only if window.hermesDesktop is absent.
// Supply the optional machine-language probe when that bridge is published.
((load: (name: 'electron') => typeof import('electron')) => {
  if (!process.isMainFrame) return
  const argument = (name: string) => process.argv.find(value => value.startsWith(name))?.slice(name.length)
  if (location.origin !== argument('--dopi-bot-origin=')) return
  const locale = argument('--dopi-bot-locale=')
  if (!locale) return
  const { contextBridge, ipcRenderer } = load('electron')
  if (location.pathname === '/') window.addEventListener('dopi-hermes-locale-ready',
    () => ipcRenderer.send('oxlyc:bots:webapp:locale-ready'), { once: true })
  contextBridge.executeInMainWorld({
    func: (language: string) => {
      if (Object.hasOwn(window, 'hermesDesktop')) return
      Object.defineProperty(window, 'hermesDesktop', {
        configurable: true,
        get() { return undefined },
        set(bridge: unknown) {
          Object.defineProperty(window, 'hermesDesktop', { value: bridge, writable: true, enumerable: true, configurable: true })
          if (!bridge || typeof bridge !== 'object' || !Object.isExtensible(bridge)) return
          let expected: string | undefined
          let mayInfer = false
          let sent = false
          let restoreApi = () => {}
          const notifyWhenApplied = () => {
            const actual = document.documentElement.lang
            if (sent || !expected || actual !== expected) return
            sent = true
            languageChanges.disconnect()
            restoreApi()
            window.dispatchEvent(new Event('dopi-hermes-locale-ready'))
          }
          const languageChanges = new MutationObserver(notifyWhenApplied)
          languageChanges.observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] })
          if (!('getMachineProfile' in bridge)) Object.defineProperty(bridge, 'getMachineProfile', {
            value: async () => {
              if (mayInfer) { expected = language; notifyWhenApplied() }
              return { locale: language }
            }, configurable: true,
          })
          // v1's own locale provider requests this raw profile setting once at
          // startup. Observe only its language field; return the original promise
          // and record unchanged. No configuration data crosses into DOPI.
          if (!('api' in bridge) || typeof bridge.api !== 'function') return
          const original = bridge.api
          const profile = new URLSearchParams(location.search).get('profile') || 'default'
          const observeConfig = function (this: unknown, request: { path?: string; profile?: string; connectionId?: string }) {
            const result = original.call(this, request)
            if (!sent && request.path === '/api/config?include_defaults=false' &&
                (request.profile || 'default') === profile && (!request.connectionId || request.connectionId === 'local')) {
              void Promise.resolve(result).then((config: { display?: { language?: string } } | undefined) => {
                const value = config?.display?.language
                const saved = typeof value === 'string' ? value.trim().toLowerCase().replaceAll('_', '-') : ''
                expected = saved || language
                if (saved) {
                  try {
                    const tag = new Intl.Locale(saved)
                    if (tag.language === 'zh') expected = tag.maximize().script === 'Hant' ? 'zh-hant' : 'zh'
                    else if (['en', 'ja', 'ar', 'ru', 'fr', 'de', 'es'].includes(tag.language)) expected = tag.language
                  } catch { /* A registered language pack can use its own catalog ID. */ }
                }
                mayInfer = !!saved && !['en', 'zh', 'zh-hant', 'ja', 'ar', 'ru', 'fr', 'de', 'es'].includes(expected)
                notifyWhenApplied()
              }, () => {
                // Hermes explicitly falls back to English when the config read fails.
                expected = 'en'
                notifyWhenApplied()
              })
            }
            return result
          }
          bridge.api = observeConfig
          restoreApi = () => { if (bridge.api === observeConfig) bridge.api = original }
        },
      })
    },
    args: [locale],
  })
})(require)
