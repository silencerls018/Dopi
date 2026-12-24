import { useSyncExternalStore } from 'react'

export const SELECTION_FOCUS_MODES = ['dots', 'mono', 'blur', 'link', 'depth', 'wire', 'current'] as const
export type SelectionFocusMode = typeof SELECTION_FOCUS_MODES[number]
export const DEFAULT_SELECTION_FOCUS_MODE: SelectionFocusMode = 'dots'

// Keep dots at the same apparent size across independently zoomed canvases.
export function selectionDotSize(mode: SelectionFocusMode, zoom: number) {
  return mode === 'dots' ? `${4 / Math.max(.25, zoom)}px` : undefined
}

const storageKey = 'oxlyc.selection-focus.v1'
const listeners = new Set<() => void>()
let sessionOverride: SelectionFocusMode | undefined

function normalize(value: string | null) {
  return SELECTION_FOCUS_MODES.find(mode => mode === value) ?? DEFAULT_SELECTION_FOCUS_MODE
}

export function readSelectionFocusMode(): SelectionFocusMode {
  if (sessionOverride) return sessionOverride
  if (typeof window === 'undefined') return DEFAULT_SELECTION_FOCUS_MODE
  try {
    return normalize(window.localStorage.getItem(storageKey))
  } catch {
    return DEFAULT_SELECTION_FOCUS_MODE
  }
}

export function setSelectionFocusMode(mode: SelectionFocusMode) {
  const value = normalize(mode)
  try {
    window.localStorage.setItem(storageKey, value)
    sessionOverride = undefined
  } catch {
    // A full or unavailable settings store must not prevent switching in this session.
    sessionOverride = value
  }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === storageKey || event.key === null) {
      sessionOverride = undefined
      listener()
    }
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useSelectionFocusMode() {
  return useSyncExternalStore(subscribe, readSelectionFocusMode, () => DEFAULT_SELECTION_FOCUS_MODE)
}
