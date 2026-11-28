import { useSyncExternalStore } from 'react'

const STORAGE_KEY = 'oxlyc.model-favorites.v1'
const EMPTY: readonly string[] = []
const listeners = new Set<() => void>()
let cached: readonly string[] | undefined

function parseFavorites(raw: string | null): readonly string[] {
  try {
    const value: unknown = JSON.parse(raw || '[]')
    return Array.isArray(value)
      ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
      : EMPTY
  } catch {
    return EMPTY
  }
}

function readFavorites(): readonly string[] {
  if (cached) return cached
  if (typeof window === 'undefined') return EMPTY
  try {
    cached = parseFavorites(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    cached = EMPTY
  }
  return cached
}

function onStorage(event: StorageEvent): void {
  if (event.key !== STORAGE_KEY && event.key !== null) return
  cached = parseFavorites(event.newValue)
  listeners.forEach(listener => listener())
}

function subscribe(listener: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage)
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) window.removeEventListener('storage', onStorage)
  }
}

/** Model identities are shared across providers, nodes and projects. */
export function toggleModelFavorite(canonicalId: string): void {
  if (!canonicalId) return
  const current = readFavorites()
  cached = current.includes(canonicalId)
    ? current.filter(id => id !== canonicalId)
    : [...current, canonicalId]
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cached))
  } catch {
    // Keep the preference usable for this session when storage is unavailable.
  }
  listeners.forEach(listener => listener())
}

export function useModelFavorites(): readonly string[] {
  return useSyncExternalStore(subscribe, readFavorites, () => EMPTY)
}
