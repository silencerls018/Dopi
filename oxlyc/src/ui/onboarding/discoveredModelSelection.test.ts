import { describe, expect, it } from 'vitest'
import { needsDiscoveredModelVerification as needsVerification } from './discoveredModelSelection'

describe('discovered model selection', () => {
  it('upgrades legacy image 2.5 entries when selected again', () => {
    expect(needsVerification([{ vendorKey: 'apimart', modelKey: 'gpt-image-2.5-flare' }], 'apimart', 'gpt-image-2.5-flare')).toBe(true)
  })
  it('only reuses models belonging to the selected vendor', () => {
    const models = [{ vendorKey: 'other', modelKey: 'image-next' }]
    expect(needsVerification(models, 'apimart', 'image-next')).toBe(true)
    expect(needsVerification(models, 'other', 'image-next')).toBe(false)
  })
  it('does not let reselection enable failed or pending adapters', () => {
    expect(needsVerification([{ vendorKey: 'apimart', modelKey: 'image-next', meta: { adapter: { state: 'failed' } } }], 'apimart', 'image-next')).toBe(true)
    expect(needsVerification([{ vendorKey: 'apimart', modelKey: 'image-next', meta: { parameters: [{ key: 'size' }], adapter: { activeRevision: 'verified' } } }], 'apimart', 'image-next')).toBe(false)
    expect(needsVerification([{ vendorKey: 'apimart', modelKey: 'image-next', meta: { adapter: { activeRevision: 'verified' } } }], 'apimart', 'image-next')).toBe(true)
  })
})
