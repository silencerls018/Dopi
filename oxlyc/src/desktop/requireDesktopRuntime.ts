import { getDesktopBridge, type DesktopBridge } from './bridge'

/** Resolve the active bridge at call time so browser-only consumers can still import the API. */
export function requireDesktopRuntime(feature: string): DesktopBridge {
  const desktop = getDesktopBridge()
  if (!desktop) throw new Error(`${feature} requires the Electron desktop runtime`)
  return desktop
}
