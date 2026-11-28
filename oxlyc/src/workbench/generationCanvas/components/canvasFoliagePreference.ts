import React from 'react'

export type CanvasFoliageOptions = { strength: number; viewX: number; viewY: number }
export const DEFAULT_FOLIAGE_OPTIONS: CanvasFoliageOptions = { strength: 0.65, viewX: 0, viewY: 0 }
const KEY = 'oxlyc.canvas-foliage.v1'
const EVENT = 'oxlyc:canvas-foliage'
const clamp = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback

export function normalizeFoliageOptions(raw: unknown): CanvasFoliageOptions {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  return { strength: clamp(value.strength, 0.65, 0, 1), viewX: clamp(value.viewX, 0, -1, 1), viewY: clamp(value.viewY, 0, -1, 1) }
}
function read(): CanvasFoliageOptions {
  try { return normalizeFoliageOptions(JSON.parse(localStorage.getItem(KEY) || 'null')) }
  catch { return DEFAULT_FOLIAGE_OPTIONS }
}
export function useCanvasFoliagePreference(): [CanvasFoliageOptions, (value: CanvasFoliageOptions) => void] {
  const [options, setOptions] = React.useState(read)
  React.useEffect(() => {
    const changed = (event: Event) => setOptions(event instanceof CustomEvent ? normalizeFoliageOptions(event.detail) : read())
    const stored = (event: StorageEvent) => { if (event.key === KEY || event.key === null) changed(event) }
    window.addEventListener(EVENT, changed)
    window.addEventListener('storage', stored)
    return () => { window.removeEventListener(EVENT, changed); window.removeEventListener('storage', stored) }
  }, [])
  const update = React.useCallback((value: CanvasFoliageOptions) => {
    const next = normalizeFoliageOptions(value)
    setOptions(next)
    try { localStorage.setItem(KEY, JSON.stringify(next)) } catch { /* Current session remains usable. */ }
    window.dispatchEvent(new CustomEvent(EVENT, { detail: next }))
  }, [])
  return [options, update]
}
