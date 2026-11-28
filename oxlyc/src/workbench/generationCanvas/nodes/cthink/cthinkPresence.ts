import React from 'react'
import { getDesktopBridge } from '../../../../desktop/bridge'

let running = false
let timer: ReturnType<typeof setTimeout> | undefined
let inFlight: Promise<void> | null = null
let revision = 0
const listeners = new Set<() => void>()

export function publishCThinkRunning(value: boolean) {
  revision++
  if (running === value) return
  running = value
  listeners.forEach((listener) => listener())
}

export function refreshCThinkPresence(): Promise<void> {
  if (inFlight) return inFlight
  clearTimeout(timer)
  const bridge = getDesktopBridge()?.simpai
  if (!bridge) {
    publishCThinkRunning(false)
    return Promise.resolve()
  }
  const requestedRevision = revision
  inFlight = (bridge.presence ? bridge.presence() : bridge.discover())
    .then((response) => {
      if (revision === requestedRevision) publishCThinkRunning(response.ok)
    })
    .catch(() => {
      if (revision === requestedRevision) publishCThinkRunning(false)
    })
    .finally(() => {
      inFlight = null
      if (listeners.size) timer = setTimeout(() => void refreshCThinkPresence(), 4000)
    })
  return inFlight
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  if (listeners.size === 1) {
    void refreshCThinkPresence()
    window.addEventListener('focus', refreshCThinkPresence)
  }
  return () => {
    listeners.delete(listener)
    if (!listeners.size) {
      clearTimeout(timer)
      window.removeEventListener('focus', refreshCThinkPresence)
    }
  }
}

export function useCThinkRunning() {
  return React.useSyncExternalStore(subscribe, getCThinkRunning, () => false)
}

export function getCThinkRunning() {
  return running
}
