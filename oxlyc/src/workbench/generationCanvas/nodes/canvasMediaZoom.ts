import { useSyncExternalStore } from 'react'

export function canvasMediaZoomBucket(zoom: number): number {
  // Eighth-step buckets avoid turning a 101% view into a 200% backing surface.
  return Number.isFinite(zoom) && zoom > 0 ? Math.max(0.125, Math.min(4, Math.ceil(zoom * 8) / 8)) : 1
}
let bucket = 1
let identity = ''
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
function commit(zoom: number) {
  const next = canvasMediaZoomBucket(zoom)
  if (next === bucket) return
  bucket = next
  for (const listener of listeners) listener()
}
export function publishCanvasMediaZoom(zoom: number, canvasIdentity: string) {
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  if (identity !== canvasIdentity) {
    identity = canvasIdentity
    commit(zoom)
  } else timer = setTimeout(() => { timer = undefined; commit(zoom) }, 220)
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
export function useCanvasMediaZoom(): number {
  return useSyncExternalStore(subscribe, () => bucket, () => 1)
}
