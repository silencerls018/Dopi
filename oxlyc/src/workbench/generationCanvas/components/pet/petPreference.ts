import { useSyncExternalStore } from 'react'

function booleanPreference(key: string) {
  const listeners = new Set<() => void>()
  let sessionOverride: boolean | undefined

  function read(): boolean {
    if (typeof window === 'undefined') return false
    if (sessionOverride !== undefined) return sessionOverride
    try {
      return window.localStorage.getItem(key) === 'true'
    } catch { return false }
  }

  function set(value: boolean) {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(key, String(value))
      sessionOverride = undefined
    } catch {
      // Even when storage is unavailable, changes apply for this session.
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
  return { read, set, useValue: () => useSyncExternalStore(subscribe, read, () => false) }
}

export const { read: readCanvasPetEnabled, set: setCanvasPetEnabled, useValue: useCanvasPetEnabled } =
  booleanPreference('oxlyc.canvas-pet.v1')

// The door belongs to the companion, not a project. A restart or swapping
// canvases must not open it, even if the pet mode was toggled in between.
export const { read: readPuppyCaged, set: setPuppyCaged, useValue: usePuppyCaged } =
  booleanPreference('oxlyc.canvas-puppy-caged.v1')
