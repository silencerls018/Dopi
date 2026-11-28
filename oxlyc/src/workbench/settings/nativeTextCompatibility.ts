import { useEffect, useSyncExternalStore } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { NativeCanvasTextCompatibility } from '../../../electron/shared/nativeCanvas'

type Snapshot = { enabled: boolean; loaded: boolean; busy: boolean; error: string; warnings: string[] }
const initial: Snapshot = { enabled: false, loaded: false, busy: false, error: '', warnings: [] }
let snapshot = initial
let pending: Promise<void> | null = null
let revision = 0
const listeners = new Set<() => void>()
let disconnect: (() => void) | undefined
function update(patch: Partial<Snapshot>) { snapshot = { ...snapshot, ...patch }; for (const listener of listeners) listener() }
function apply(value: NativeCanvasTextCompatibility) {
  revision++
  const changed = snapshot.enabled !== value.enabled
  update({ enabled: value.enabled, warnings: value.warnings || [], loaded: true, error: '' })
  if (changed) window.dispatchEvent(new Event('oxlyc-model-catalog-changed'))
}
const subscribe = (listener: () => void) => {
  const first = !listeners.size
  listeners.add(listener)
  if (!disconnect) disconnect = getDesktopBridge()?.nativeCanvas?.onTextCompatibilityChanged?.(apply)
  // A different window may have changed the flag while every settings surface was closed.
  if (first) void refreshNativeTextCompatibility(true)
  return () => { listeners.delete(listener); if (!listeners.size) { disconnect?.(); disconnect = undefined } }
}

export function refreshNativeTextCompatibility(force = false): Promise<void> {
  if (pending) return pending
  if (snapshot.loaded && !force) return Promise.resolve()
  const api = getDesktopBridge()?.nativeCanvas
  if (!api?.textCompatibility) return Promise.resolve()
  const requestedRevision = revision
  pending = api.textCompatibility().then(value => { if (requestedRevision === revision) apply(value) })
    .catch(error => { if (requestedRevision === revision) update({ error: error instanceof Error ? error.message : String(error) }) })
    .finally(() => { pending = null })
  return pending
}

export async function setNativeTextCompatibility(enabled: boolean): Promise<void> {
  const api = getDesktopBridge()?.nativeCanvas
  if (!api?.setTextCompatibility || snapshot.busy) return
  const requestedRevision = ++revision
  update({ busy: true, error: '' })
  try {
    const value = await api.setTextCompatibility(enabled)
    if (requestedRevision === revision) apply(value)
  } catch (error) { update({ error: error instanceof Error ? error.message : String(error) }) }
  finally { update({ busy: false }) }
}

export function useNativeTextCompatibility(): Snapshot {
  const value = useSyncExternalStore(subscribe, () => snapshot, () => initial)
  useEffect(() => { void refreshNativeTextCompatibility() }, [])
  return value
}
