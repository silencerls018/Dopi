import { useSyncExternalStore } from 'react'

function preference<T extends boolean | number | string>(key: string, fallback: T, parse: (raw: string | null) => T) {
  const listeners = new Set<() => void>()
  let sessionOverride: T | undefined

  function read(): T {
    if (typeof window === 'undefined') return fallback
    if (sessionOverride !== undefined) return sessionOverride
    try {
      return parse(window.localStorage.getItem(key))
    } catch { return fallback }
  }

  function set(value: T) {
    if (typeof window === 'undefined') return
    value = parse(String(value))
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
  return { read, set, useValue: () => useSyncExternalStore(subscribe, read, () => fallback) }
}

const booleanPreference = (key: string) => preference<boolean>(key, false, raw => raw === 'true')

export const PET_SCALE = { min: 1, max: 3, step: .1 } as const
export const { read: readCanvasPetScale, set: setCanvasPetScale, useValue: useCanvasPetScale } =
  preference<number>('oxlyc.canvas-pet.scale.v1', PET_SCALE.min, raw => {
    const scale = Number(raw)
    if (!Number.isFinite(scale)) return PET_SCALE.min
    return Math.min(PET_SCALE.max, Math.max(PET_SCALE.min, Math.round(scale * 10) / 10))
  })

export const { read: readCanvasPetEnabled, set: setCanvasPetEnabled, useValue: useCanvasPetEnabled } =
  booleanPreference('oxlyc.canvas-pet.v1')

export const { read: readPetSqueak, set: setPetSqueak, useValue: usePetSqueak } =
  booleanPreference('oxlyc.canvas-pet.squeak.v1')

export const { read: readPetHandoffEffect, set: setPetHandoffEffect, useValue: usePetHandoffEffect } =
  preference<'wire' | 'throw'>('oxlyc.canvas-pet.handoff.v1', 'wire', raw => raw === 'throw' ? 'throw' : 'wire')

// The door belongs to the companion, not a project. A restart or swapping
// canvases must not open it, even if the pet mode was toggled in between.
export const { read: readPuppyCaged, set: setPuppyCaged, useValue: usePuppyCaged } =
  booleanPreference('oxlyc.canvas-puppy-caged.v1')
