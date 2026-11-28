import React from 'react'

const CanvasFocusModeContext = React.createContext(false)

export const CanvasFocusModeProvider = CanvasFocusModeContext.Provider

export function useCanvasFocusMode(): boolean {
  return React.useContext(CanvasFocusModeContext)
}

export function isCanvasFocusShortcutTarget(target: EventTarget | null): boolean {
  const element = typeof HTMLElement !== 'undefined' && target instanceof HTMLElement ? target : null
  return Boolean(element?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))
}

export function isCanvasFocusShortcut(event: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'target'>): boolean {
  return event.key === 'Tab'
    && !event.ctrlKey
    && !event.metaKey
    && !event.altKey
    && !event.shiftKey
    && !isCanvasFocusShortcutTarget(event.target)
}
