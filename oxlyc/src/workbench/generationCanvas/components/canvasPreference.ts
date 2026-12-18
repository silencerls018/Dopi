import { useSyncExternalStore } from 'react'

/** Shared between canvas controls and the settings dialog, including other open windows. */
export function preference<T extends string | number | boolean>(key: string, fallback: T, parse: (raw: string) => T | undefined) {
  const listeners = new Set<() => void>()
  let sessionValue: T | undefined
  function read() {
    if (sessionValue !== undefined) return sessionValue
    if (typeof window === 'undefined') return fallback
    try {
      const value = window.localStorage.getItem(key)
      return value === null ? fallback : parse(value) ?? fallback
    } catch { return fallback }
  }
  function set(value: T) {
    const next = parse(String(value)) ?? fallback
    try {
      window.localStorage.setItem(key, String(next))
      sessionValue = undefined
    } catch { sessionValue = next }
    listeners.forEach(listener => listener())
  }
  function subscribe(listener: () => void) {
    const sync = (event: StorageEvent) => {
      if (event.key !== key && event.key !== null) return
      sessionValue = undefined
      listener()
    }
    window.addEventListener('storage', sync)
    listeners.add(listener)
    return () => { listeners.delete(listener); window.removeEventListener('storage', sync) }
  }
  return { read, set, useValue: () => useSyncExternalStore(subscribe, read, () => fallback) }
}
