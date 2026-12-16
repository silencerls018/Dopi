import { getDesktopBridge } from '../desktop/bridge'
import { isDoubaoMediaVendor, type NativeMediaStatus } from '../desktop/nativeMediaBridgeTypes'
import { listWorkbenchModelCatalogVendors } from '../workbench/api/modelCatalogApi'
import { notifyNativeMediaRefresh } from './modelCatalogCache'

// One schedule per window, regardless of the number of nodes. Wait for the last
// probe to finish before scheduling another one, including after focus changes.
const foregroundMs = 120_000
const browsingMs = 30_000
const minimumGapMs = 2_000
type Listener = (status: NativeMediaStatus) => void
const listeners = new Set<Listener>()
let pickers = 0
let timer: number | undefined
let checking = false
let completedAt = 0
let previousMenu = ''

function pause() {
  window.clearTimeout(timer)
  timer = undefined
}

function schedule(immediate = false) {
  pause()
  if (!listeners.size || checking || document.visibilityState !== 'visible' || !document.hasFocus()) return
  const interval = immediate ? minimumGapMs : pickers ? browsingMs : foregroundMs
  timer = window.setTimeout(check, Math.max(0, interval - (Date.now() - completedAt)))
}

async function check() {
  const api = getDesktopBridge()?.nativeMedia
  if (!api || !listeners.size || checking || document.visibilityState !== 'visible' || !document.hasFocus()) return
  checking = true
  try {
    // A temporarily empty or fully locked model list must still be able to recover.
    const vendors = await listWorkbenchModelCatalogVendors()
    if (!vendors.some(row => row.enabled && isDoubaoMediaVendor(row.key))) {
      previousMenu = ''
      return
    }
    const status = await api.status('doubao')
    if (status.menuUnavailable) return
    const signature = JSON.stringify(status.capabilities)
    if (status.catalogChanged || (previousMenu && previousMenu !== signature)) notifyNativeMediaRefresh()
    previousMenu = signature
    for (const listener of listeners) listener(status)
  } catch {
    // A background lookup must not invalidate the last known good catalog.
  } finally {
    checking = false
    completedAt = Date.now()
    schedule()
  }
}

const resume = () => schedule(true)

export function watchMediaModelCatalog(listener: Listener = () => {}, browsing = false) {
  if (!getDesktopBridge()?.nativeMedia) return
  if (!listeners.size) {
    window.addEventListener('focus', resume)
    window.addEventListener('blur', pause)
    document.addEventListener('visibilitychange', resume)
  }
  listeners.add(listener)
  if (browsing) pickers++
  schedule(true)
  return () => {
    listeners.delete(listener)
    if (browsing) pickers--
    if (listeners.size) return schedule()
    pause()
    window.removeEventListener('focus', resume)
    window.removeEventListener('blur', pause)
    document.removeEventListener('visibilitychange', resume)
  }
}

export const watchMediaModelPicker = () => watchMediaModelCatalog(undefined, true)
