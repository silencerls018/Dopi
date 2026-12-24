import { useSyncExternalStore } from 'react'
import { MODEL_REFRESH_EVENT } from '../../config/modelCatalogCache'
import { getDesktopBridge } from '../../desktop/bridge'
import type { ElevenConnectionAction, ElevenConnectionView } from '../../../electron/catalog/elevenConnectionContract'

type Action = Exclude<ElevenConnectionAction, 'status'>
type Snapshot = { view?: ElevenConnectionView; busy?: Action; error?: string; message?: string }
let snapshot: Snapshot = {}
let revision = 0
let pendingLogin: Promise<ElevenConnectionView> | undefined
const listeners = new Set<() => void>()

function publish(next: Snapshot) {
  snapshot = next
  listeners.forEach(listener => listener())
}

function errorText(error: unknown) {
  return (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method 'oxlyc:music:eleven-connection': (?:Error: )?/, '')
}

// Settings and canvas badges share a single local read. Never verify with the provider on mount.
export async function readElevenConnection() {
  const request = getDesktopBridge()?.music?.elevenConnection
  if (!request || snapshot.busy) return
  const id = ++revision
  try {
    const view = await request('status')
    if (id === revision) publish({ view })
  } catch (error) {
    if (id === revision) publish({ error: errorText(error) })
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    window.addEventListener(MODEL_REFRESH_EVENT, readElevenConnection)
    void readElevenConnection()
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) {
      window.removeEventListener(MODEL_REFRESH_EVENT, readElevenConnection)
      if (!snapshot.busy) {
        revision++
        snapshot = {}
      }
    }
  }
}

const getSnapshot = () => snapshot
const idle: Snapshot = {}
const getIdle = () => idle
const skip = () => () => {}
export function useElevenConnection(enabled = true) {
  return useSyncExternalStore(enabled ? subscribe : skip, enabled ? getSnapshot : getIdle)
}

export async function changeElevenConnection(action: Action, onChanged: () => void) {
  const request = getDesktopBridge()?.music?.elevenConnection
  if (!request || (snapshot.busy && !(snapshot.busy === 'login' && action === 'cancel'))) return
  const id = ++revision
  publish({ view: snapshot.view, busy: action })
  let next: Snapshot
  try {
    const operation = request(action)
    if (action === 'login') pendingLogin = operation
    let view = await operation
    // The account may already have been bound while model refresh is finishing.
    if (action === 'cancel' && view.connected && pendingLogin) {
      publish({ view, busy: 'refresh', message: view.message })
      view = await pendingLogin
    }
    next = { view, message: view.message }
  } catch (error) {
    if (id !== revision) return
    // A failed verification can change local availability. Do not infer a fallback here.
    const view = await request('status').catch(() => undefined)
    next = { view, error: errorText(error) }
  }
  // Cancelling takes precedence over a late login response.
  if (id !== revision) return
  pendingLogin = undefined
  try {
    onChanged()
  } finally {
    publish(next)
  }
}
