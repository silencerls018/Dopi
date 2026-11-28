import React from 'react'

const STORAGE_KEY = 'oxlyc.media-info-visible.v1'
const listeners = new Set<() => void>()

export function readMediaInfoVisible(): boolean {
  if (typeof window === 'undefined') return false
  try {
    return window.localStorage.getItem(STORAGE_KEY) === 'true'
  } catch {
    return false
  }
}

export function setMediaInfoVisible(visible: boolean): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, String(visible))
  } catch {
    // Storage can be unavailable in privacy mode; mounted previews still update through listeners.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useMediaInfoVisible(): boolean {
  return React.useSyncExternalStore(subscribe, readMediaInfoVisible, () => false)
}
