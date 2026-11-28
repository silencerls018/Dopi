import type { DesktopBridge } from './desktopBridgeContract'

export type * from './bridgeSharedTypes'
export type { DesktopBridge } from './desktopBridgeContract'

export function getDesktopBridge(): DesktopBridge | null {
  if (typeof window === 'undefined') return null
  return window.oxlycDesktop || null
}

export function isDesktopRuntime(): boolean {
  return Boolean(getDesktopBridge())
}
