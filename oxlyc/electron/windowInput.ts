import type { Input, WebContents } from 'electron'

export type AppWindowInput = Pick<Input, 'key' | 'code' | 'control' | 'meta' | 'alt'>
  & Partial<Pick<Input, 'shift'>>

const PAGE_ZOOM_KEYS = new Set(['+', '-', '=', '0', 'Add', 'Subtract'])
const PAGE_ZOOM_CODES = new Set(['Equal', 'Minus', 'Digit0', 'NumpadAdd', 'NumpadSubtract', 'Numpad0'])

export function isAppPageZoomShortcut(input: AppWindowInput): boolean {
  if ((!input.control && !input.meta) || input.alt) return false
  return PAGE_ZOOM_KEYS.has(input.key) || PAGE_ZOOM_CODES.has(input.code)
}

export function installAppPageZoomGuard(contents: WebContents, restoreScale: () => void): void {
  restoreScale()
  contents.on('did-finish-load', restoreScale)
  // Chromium can restore its per-origin zoom when the workbench changes hash routes.
  contents.on('did-navigate-in-page', (_event, _url, isMainFrame) => {
    if (isMainFrame) restoreScale()
  })
  contents.on('before-input-event', (event, input) => {
    if (!isAppPageZoomShortcut(input)) return
    event.preventDefault()
    restoreScale()
  })
}
