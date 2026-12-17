import type { Input, WebContents } from 'electron'

export type WindowZoomShortcut = 'in' | 'out' | 'reset' | null

export function resolveWindowZoomShortcut(
  input: Pick<Input, 'type' | 'key' | 'code' | 'control' | 'meta' | 'alt'>,
): WindowZoomShortcut {
  if (input.type !== 'keyDown' || (!input.control && !input.meta) || input.alt) return null
  if (input.code === 'Digit0' || input.code === 'Numpad0' || input.key === '0') return 'reset'
  if (input.code === 'Equal' || input.code === 'NumpadAdd' || input.key === '+' || input.key === '=') return 'in'
  if (input.code === 'Minus' || input.code === 'NumpadSubtract' || input.key === '-' || input.key === '_') return 'out'
  return null
}

/** 整页缩放由窗口守卫恢复到用户设置，只有 +/- 需要转发给画布。 */
export function installWindowZoomShortcuts(contents: WebContents): void {
  contents.on('before-input-event', (_event, input) => {
    const shortcut = resolveWindowZoomShortcut(input)
    if (!shortcut || shortcut === 'reset') return
    contents.send('oxlyc:canvas:zoom-shortcut', shortcut === 'in' ? 1 : -1)
  })
}
