import React from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import type { PortableRuntimeBridge, PortableRuntimeSource, PortableRuntimeStatus } from '../../../../electron/shared/portableRuntime'
import { getDesktopBridge } from '../../../desktop/bridge'

type RuntimeState = {
  status?: PortableRuntimeStatus
  action?: 'prepare' | 'source'
  issue?: 'status' | 'source' | 'prepare'
}

function canChat({ status, action }: RuntimeState) {
  if (!status || action) return false
  // A failed update check does not invalidate an installed, working version.
  return !status.enabled || status.phase === 'ready' ||
    (status.phase === 'error' && !!status.version && status.failedPhase === 'checking')
}

function observeRuntime(bridge?: PortableRuntimeBridge) {
  const store = createStore<RuntimeState>(() => ({}))
  let revision = 0
  const receive = (status: PortableRuntimeStatus) => {
    revision++
    store.setState({ status, issue: undefined })
  }
  // An event from another window can arrive before an older status() reply.
  const refresh = async () => {
    if (!bridge) return
    const read = ++revision
    store.setState({ issue: undefined })
    try {
      const status = await bridge.status()
      if (revision === read) receive(status)
    } catch {
      if (revision === read) store.setState({ issue: 'status' })
    }
  }
  const subscribe = () => {
    if (!bridge) return
    const off = bridge.onStatus(receive)
    void refresh()
    return () => { revision++; off() }
  }
  const run = async (source?: PortableRuntimeSource) => {
    const { status, action } = store.getState()
    if (!bridge || action || !status?.enabled || !['missing', 'error'].includes(status.phase)) return
    const read = ++revision
    store.setState({ action: source ? 'source' : 'prepare', issue: undefined })
    try {
      if (source) {
        const next = await bridge.setSource(source)
        if (revision === read) receive(next)
      } else {
        // Only the download button authorizes installation. Never replay a draft.
        const result = await bridge.prepare()
        await refresh()
        if (!result.ok && store.getState().status?.phase !== 'ready') store.setState({ issue: 'prepare' })
      }
    } catch {
      store.setState({ issue: source ? 'source' : 'prepare' })
    } finally {
      store.setState({ action: undefined })
    }
  }
  // Queue completion runs in the closure of the previous turn. Read live state there.
  return { store, subscribe, refresh, run, canSend: () => !bridge || canChat(store.getState()) }
}

export function useHermesCanvasRuntime(enabled: boolean) {
  const bridge = enabled ? getDesktopBridge()?.agentRuntime?.portable : undefined
  const observer = React.useMemo(() => observeRuntime(bridge), [bridge])
  React.useEffect(() => observer.subscribe(), [observer])
  const state = useStore(observer.store)
  return { ...state, ...observer, ready: !bridge || canChat(state) }
}
