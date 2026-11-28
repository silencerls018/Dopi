import crypto from 'node:crypto'
import type { CatalogState, Model } from './types'
import { decryptApiKeyRecord } from './secrets'

const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' ? value as Record<string, unknown> : {}
export { RUNNINGHUB_ACCESS_MESSAGE, isRunningHubStandardAccessDenied } from './runninghubAccessMessage'

// Bind the observation to the saved credential and destination without exposing either.
export function runningHubCredentialIdentity(state: CatalogState): string {
  const key = state.apiKeysByVendor.runninghub
  if (!key?.enabled || !key.apiKey) return ''
  const plain = decryptApiKeyRecord(key)
  if (!plain) return ''
  return crypto.createHash('sha256').update(JSON.stringify([plain, state.vendors.find(v => v.key === 'runninghub')?.baseUrlHint])).digest('hex')
}

export function runningHubAccessStatus(state: CatalogState): 'allowed' | 'denied' | undefined {
  const identity = runningHubCredentialIdentity(state)
  const access = record(record(state.vendors.find(v => v.key === 'runninghub')?.meta).runninghubStandardAccess)
  return identity && access.credentialIdentity === identity && (access.status === 'allowed' || access.status === 'denied') ? access.status : undefined
}

export function runningHubAccessDenied(state: CatalogState): boolean { return runningHubAccessStatus(state) === 'denied' }

export function isRunningHubStandardModel(state: CatalogState, model: Model): boolean {
  if (model.vendorKey !== 'runninghub' || model.customCall?.script) return false
  const vendor = state.vendors.find(v => v.key === 'runninghub')
  const base = String(vendor?.baseUrlHint || '').replace(/\/+$/, '')
  if (base !== 'https://www.runninghub.cn/openapi/v2') return false
  if (record(model.meta).runninghubSchema) return true
  return state.mappings.some(mapping => mapping.vendorKey === model.vendorKey && mapping.modelKey === model.modelKey
    && /^\/(?!task\/|uc\/)(?:openapi\/v2\/)?[\w-]+\/[\w/-]+$/.test(mapping.create.path))
}

/** Keep saved choices intact; expose an effective disabled state to pickers and settings. */
export function projectRunningHubModelAccess(state: CatalogState): Model[] {
  const status = runningHubAccessStatus(state)
  return state.models.map(model => {
    // A renderer may echo a projected model on edit. Never trust persisted UI flags.
    let clean = model
    const meta = record(model.meta)
    if ('runninghubAccessDenied' in meta || 'runninghubAccessStatus' in meta) {
      const next = { ...meta }; delete next.runninghubAccessDenied; delete next.runninghubAccessStatus
      clean = { ...model, meta: next }
    }
    return status && isRunningHubStandardModel(state, clean)
      ? { ...clean, enabled: status === 'denied' ? false : clean.enabled, meta: { ...record(clean.meta), runninghubAccessDenied: status === 'denied', runninghubAccessStatus: status } } : clean
  })
}
