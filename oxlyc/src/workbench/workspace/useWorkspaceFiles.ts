import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import type { WorkspaceFileListResult } from '../../../electron/workspace/workspaceFileIndex'
import { createAsyncResourceCache } from '../common/asyncResourceCache'

export type WorkspaceFilesState = WorkspaceFileListResult & { loading: boolean; error: string | null }
const cache = createAsyncResourceCache<WorkspaceFileListResult>({ items: [], truncated: false })
const WORKSPACE_FILE_LIMIT = 2000
let observedBridge: ReturnType<typeof getDesktopBridge>
let disconnect: (() => void) | undefined
function observeAssetUpdates(): void {
  const bridge = getDesktopBridge()
  if (!bridge || bridge === observedBridge) return
  disconnect?.()
  observedBridge = bridge
  disconnect = bridge.assets?.onUpdated?.(({ projectId }) => {
    void cache.load(projectId, () => bridge.workspace.listFiles({ projectId, limit: WORKSPACE_FILE_LIMIT }), true)
  })
}
;(import.meta as ImportMeta & { hot?: { dispose: (callback: () => void) => void } }).hot?.dispose(() => disconnect?.())

export function useWorkspaceFiles(projectId: string | null): WorkspaceFilesState & { refresh: () => Promise<void> } {
  const key = projectId || ''
  const subscribe = React.useCallback((listener: () => void) => cache.subscribe(key, listener), [key])
  const read = React.useCallback(() => cache.read(key), [key])
  const state = React.useSyncExternalStore(subscribe, read, read)
  const load = React.useCallback((force = false) => {
    const bridge = getDesktopBridge()
    if (!projectId || !bridge?.workspace?.listFiles) return
    return cache.load(key, () => bridge.workspace.listFiles({ projectId, limit: WORKSPACE_FILE_LIMIT }), force)
  }, [key, projectId])
  const refresh = React.useCallback(async () => {
    const refreshed = load(true)
    window.dispatchEvent(new CustomEvent('oxlyc:all-project-assets:refresh', { detail: { projectId } }))
    await refreshed
  }, [load, projectId])
  React.useEffect(() => {
    observeAssetUpdates()
    load()
    const onFocus = () => load()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [load])
  return { ...state.data, loading: state.loading, error: state.error, refresh }
}
