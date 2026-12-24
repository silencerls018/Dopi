import { describe, expect, it } from 'vitest'
import { buildLanguageModelForVendor } from './vendorLanguageModel'
import type { Model, Vendor } from '../catalog/types'

const vendor: Vendor = { key: 'writer', name: 'Writer', baseUrlHint: 'http://127.0.0.1:11434/v1', enabled: true, authType: 'none' }
const model: Model = { vendorKey: 'writer', modelKey: 'writer', labelZh: 'Writer', enabled: true, kind: 'text' }

describe('catalog text providers', () => {
  it.each(['openai-compatible', 'openai-responses', 'anthropic'] as const)('honours explicit keyless HTTP configurations for %s', providerKind => {
    expect(buildLanguageModelForVendor({ ...vendor, providerKind }, model, '').modelId).toBe('writer')
  })
  it.each(['bearer', 'x-api-key', 'query', undefined] as const)('still rejects a missing key for %s', authType => {
    expect(() => buildLanguageModelForVendor({ ...vendor, authType }, model, '')).toThrow(/apiKey is required/u)
  })
  it.each(['local://vendor', 'not-a-url', 'http://', 'http://name:pwd@localhost:11434', 'file:///local/model'])('does not turn %s into a keyless HTTP API', baseUrlHint => {
    expect(() => buildLanguageModelForVendor({ ...vendor, baseUrlHint }, model, '')).toThrow()
  })
  it('does not promote media or local account bridges to keyless text APIs', () => {
    expect(() => buildLanguageModelForVendor(vendor, { ...model, kind: 'image' }, '')).toThrow()
    expect(() => buildLanguageModelForVendor({ ...vendor, key: 'codex-agent' }, model, '')).toThrow()
  })
})
