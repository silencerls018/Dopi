import { describe, expect, it } from 'vitest'
import { buildBlockingModelInputs } from './blockingModelInputs'
import { blockingReferencePlaceholder } from '../../../electron/shared/blockingGeneration'

describe('站位图模型参数', () => {
  it('opens with text-to-image and wires A to the correct edit slot for Nano Banana', () => {
    const plans = buildBlockingModelInputs({
      value: 'nano-banana',
      vendor: 'kie',
      label: 'Nano Banana',
      meta: { archetypeId: 'nano-banana' },
    })
    expect(plans.A?.kind).toBe('text_to_image')
    expect(plans.B?.kind).toBe('image_edit')
    expect(plans.B?.extras.archetypeInput).toMatchObject({ image_urls: [blockingReferencePlaceholder] })
    expect(JSON.stringify(plans.A)).not.toContain(blockingReferencePlaceholder)
  })
  it('only offers A for catalog models that cannot use image references', () => {
    const plans = buildBlockingModelInputs({
      value: 'custom-text-only',
      label: 'Text only',
      vendor: 'custom',
      meta: { imageOptions: { supportsReferenceImages: false } },
    })
    expect(plans.A).toBeDefined()
    expect(plans.B).toBeUndefined()
  })
})
