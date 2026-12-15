import type { IpcMainEvent, WebContents } from 'electron'

/** Hermes 1.0's bundled Desktop/Webapp catalog IDs. Keep OS priority order
 * when more than one of the user's preferred UI languages is available. */
const languages = new Set(['en', 'ja', 'fr', 'de', 'es', 'ar', 'ru'])

export function preferredHermesLocale(preferred: readonly string[]): string {
  for (const tag of preferred) {
    try {
      const locale = new Intl.Locale(tag.split(/[.@]/)[0].replaceAll('_', '-'))
      if (locale.language === 'zh') return locale.maximize().script === 'Hant' ? 'zh-hant' : 'zh'
      if (languages.has(locale.language)) return locale.language
    } catch { /* Continue with the next OS preference. */ }
  }
  return 'en'
}
/** A committed Webapp initially renders English while its profile locale loads.
 * Only the authenticated guest's main frame may signal readiness. Bound the wait
 * so a future Webapp without this language contract still opens. */
export function waitForBotWebappLocale(contents: WebContents, origin: string, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const channel = 'oxlyc:bots:webapp:locale-ready'
    const ipc = contents.ipc
    const done = () => {
      clearTimeout(timer)
      ipc.removeListener(channel, ready)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const ready = (event: IpcMainEvent) => {
      const frame = event.senderFrame
      if (frame && frame === contents.mainFrame && URL.canParse(frame.url) && new URL(frame.url).origin === origin) done()
    }
    const timer = setTimeout(done, 15_000)
    ipc.on(channel, ready)
    signal.addEventListener('abort', done, { once: true })
    if (signal.aborted) done()
  })
}
