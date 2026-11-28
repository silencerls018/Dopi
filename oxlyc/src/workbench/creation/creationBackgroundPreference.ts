import React from 'react'

export type CreationBackgroundMode = 'plain' | 'starfield'

const STORAGE_KEY = 'oxlyc.creation-background.v1'
const DEFAULT_MODE: CreationBackgroundMode = 'starfield'
const listeners = new Set<() => void>()

function normalizeMode(value: unknown): CreationBackgroundMode {
  return value === 'plain' || value === 'starfield' ? value : DEFAULT_MODE
}

export function readCreationBackgroundMode(): CreationBackgroundMode {
  if (typeof window === 'undefined') return DEFAULT_MODE
  try {
    return normalizeMode(window.localStorage.getItem(STORAGE_KEY))
  } catch {
    return DEFAULT_MODE
  }
}

export function setCreationBackgroundMode(mode: CreationBackgroundMode): void {
  const normalized = normalizeMode(mode)
  try {
    window.localStorage.setItem(STORAGE_KEY, normalized)
  } catch {
    // Storage may be unavailable; the live workspace still updates.
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useCreationBackgroundMode(): CreationBackgroundMode {
  return React.useSyncExternalStore(subscribe, readCreationBackgroundMode, () => DEFAULT_MODE)
}
