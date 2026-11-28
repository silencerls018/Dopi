import { describe, expect, it } from 'vitest'
import { createGenerationNode } from './graphOps'
import { reconcileAutomaticImageModes } from './automaticImageMode'
import type { GenerationCanvasEdge } from './generationCanvasTypes'

describe('automatic image mode', () => {
  const setup = () => [createGenerationNode({ id: 'source', kind: 'image' }), { ...createGenerationNode({ id: 'target', kind: 'image' }), meta: { modelKey: 'lib-image-2.5-s', modelVendor: 'libtv-live', archetype: { id: 'libtv-lib-image-25-pro', modeId: 't2i' } } }]
  const edge: GenerationCanvasEdge = { id: 'edge', source: 'source', target: 'target', mode: 'reference' }
  it('promotes on connection, reverts on last removal and preserves prompt/results', () => {
    const nodes = setup()
    nodes[1].prompt = 'Keep this prompt'
    reconcileAutomaticImageModes(nodes, [edge])
    expect(nodes[1].meta?.archetype).toMatchObject({ modeId: 'i2i' })
    reconcileAutomaticImageModes(nodes, [])
    expect(nodes[1].meta?.archetype).toMatchObject({ modeId: 't2i' })
    expect(nodes[1].prompt).toBe('Keep this prompt')
  })
  it('keeps edit mode with local references and reverts when those are removed', () => {
    const nodes = setup()
    nodes[1].meta = { ...nodes[1].meta, referenceImageUrls: ['upload.png'] }
    reconcileAutomaticImageModes(nodes, [])
    expect(nodes[1].meta?.archetype).toMatchObject({ modeId: 'i2i' })
    nodes[1].meta = { ...nodes[1].meta, referenceImageUrls: [] }
    reconcileAutomaticImageModes(nodes, [])
    expect(nodes[1].meta?.archetype).toMatchObject({ modeId: 't2i' })
  })
  it('ignores dangling edges and leaves text-only models unchanged', () => {
    const nodes = setup()
    reconcileAutomaticImageModes(nodes, [{ ...edge, source: 'missing' }])
    expect(nodes[1].meta?.archetype).toMatchObject({ modeId: 't2i' })
    nodes[1].meta = { archetype: { id: 'imagen-4', modeId: 't2i' } }
    const original = nodes[1].meta
    reconcileAutomaticImageModes(nodes, [edge])
    expect(nodes[1].meta).toBe(original)
  })
})
