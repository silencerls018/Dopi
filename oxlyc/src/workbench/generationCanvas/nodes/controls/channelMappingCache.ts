import { getDesktopBridge } from '../../../../desktop/bridge'
import type { Mapping } from '../../../../../electron/catalog/types'

// One renderer-wide snapshot, shared across node switches. Never read IPC in render.
let snapshot: Mapping[] | null = null
let pending: Promise<void> | null = null
let revision = 0
let eventWindow: Window | null = null
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((listener) => listener())

export function getChannelMappingSnapshot(): Mapping[] | null { return snapshot }

export function loadChannelMappings(): Promise<void> {
  if (pending) return pending
  if (snapshot !== null) return Promise.resolve()
  const requestRevision = revision
  const api = getDesktopBridge()?.modelCatalog
  // Older preload/browser: preserve the existing null/unrestricted UI fallback,
  // rather than silently reintroducing synchronous IPC on node selection.
  const request = Promise.resolve().then(() => api?.listMappingsAsync?.()).then((value) => {
    if (requestRevision !== revision) return
    snapshot = Array.isArray(value) ? value as Mapping[] : []
    notify()
  }).catch(() => {
    // Keep null; a later mount or catalog change can retry. No sync fallback.
  }).finally(() => { if (pending === request) pending = null })
  pending = request
  return request
}

export function invalidateChannelMappings(): void {
  revision++
  snapshot = null
  pending = null
  notify()
  if (listeners.size) void loadChannelMappings()
}

export function subscribeChannelMappings(listener: () => void): () => void {
  if (typeof window !== 'undefined' && eventWindow !== window) {
    eventWindow?.removeEventListener('oxlyc-model-catalog-changed', invalidateChannelMappings)
    eventWindow = window
    // Keep this single listener between mounts so changes while no node is selected
    // invalidate the retained cache too.
    eventWindow.addEventListener('oxlyc-model-catalog-changed', invalidateChannelMappings)
  }
  listeners.add(listener)
  void loadChannelMappings()
  return () => { listeners.delete(listener) }
}
