import { mutateCatalog, readCatalog } from './catalogStore'
import { decryptApiKeyRecord } from './secrets'
import { isRunningHubStandardAccessDenied, runningHubCredentialIdentity } from './runninghubAccess'

/** Record only a denial for the exact key/destination used by the failed request. */
export function rememberRunningHubAccessDenied(error: unknown, apiKey: string, baseUrl: string): boolean {
  if (!isRunningHubStandardAccessDenied(error)) return false
  const state = readCatalog(), vendor = state.vendors.find(v => v.key === 'runninghub')
  if (vendor?.baseUrlHint !== baseUrl || decryptApiKeyRecord(state.apiKeysByVendor.runninghub) !== apiKey) return false
  const credentialIdentity = runningHubCredentialIdentity(state)
  if (!credentialIdentity) return false
  mutateCatalog(tx => tx.upsertVendor({ key: vendor.key, meta: {
    ...(vendor.meta && typeof vendor.meta === 'object' ? vendor.meta : {}),
    runninghubStandardAccess: { status: 'denied', credentialIdentity, checkedAt: new Date().toISOString() },
  } }))
  return true
}
