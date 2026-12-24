import { isNativeMediaVendor } from '../ai/nativeMedia/contract'
import { isJsonRecord } from '../jsonUtils'

// These providers use an API-key record to track a CLI login, a session, or credentials.
const sessionRequired = new Set(['dreamina', 'volcengine-speech', 'sixhome'])

export function isCatalogVendorConnected(vendor: {
  key?: string
  enabled?: boolean
  authType?: string
  hasApiKey?: boolean
  elevenCli?: "connected" | "disconnected"
  meta?: unknown
}): boolean {
  if (!vendor.enabled) return false
  const key = String(vendor.key || '').trim().toLowerCase()
  if (key === 'elevenlabs' && vendor.elevenCli) return vendor.elevenCli === 'connected'
  if (isNativeMediaVendor(key) && isJsonRecord(vendor.meta)) {
    const account = vendor.meta.nativeMedia
    if (isJsonRecord(account) && account.available === false) return false
  }
  return Boolean(vendor.hasApiKey) || (vendor.authType === 'none' && !sessionRequired.has(key))
}
