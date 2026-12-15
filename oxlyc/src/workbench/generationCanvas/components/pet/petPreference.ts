import { useSyncExternalStore } from 'react'

const key = 'oxlyc.canvas-pet.v1'
const listeners = new Set<() => void>()
let sessionOverride: boolean | undefined

export function readCanvasPetEnabled(): boolean {
  if (typeof window === 'undefined') return false
  if (sessionOverride !== undefined) return sessionOverride
  try {
    return window.localStorage.getItem(key) === 'true'
  } catch {
    return false
  }
}

export function setCanvasPetEnabled(value: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(key, String(value))
    sessionOverride = undefined
  } catch {
    // Even when storage is unavailable, the user can dismiss the pet immediately.
    sessionOverride = value
  }
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== key && event.key !== null) return
    sessionOverride = undefined
    listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useCanvasPetEnabled(): boolean {
  return useSyncExternalStore(subscribe, readCanvasPetEnabled, () => false)
}
