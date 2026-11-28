import { describe, expect, it } from 'vitest'
import { freeze } from 'immer'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { getGenerationReferenceNodeIndex, getOrderedGenerationInputEdges } from './generationReferenceIndex'

function node(id: string, url?: string): GenerationCanvasNode {
  return { id, kind: 'image', title: id, prompt: '', position: { x: 0, y: 0 },
    ...(url ? { result: { id, type: 'image', url, createdAt: 1 } } : {}) }
}

describe('shared generation reference indexes', () => {
  it('shares graph scans across cards and invalidates on immutable source updates', () => {
    const source = node('source', 'https://example.com/first.png')
    const target = node('target')
    const nodes = freeze([source, target], true)
    const edges = freeze([{ id: 'edge', source: source.id, target: target.id }], true)
    const index = getGenerationReferenceNodeIndex(nodes)
    for (let i = 0; i < 100; i++) {
      expect(getGenerationReferenceNodeIndex(nodes)).toBe(index)
      expect(resolveGenerationReferences(target, { nodes, edges }).referenceImages).toEqual(['https://example.com/first.png'])
    }
    const changed = freeze([{ ...source, result: { ...source.result!, url: 'https://example.com/new.png' } }, target], true)
    expect(resolveGenerationReferences(target, { nodes: changed, edges }).referenceImages).toEqual(['https://example.com/new.png'])
    expect(getGenerationReferenceNodeIndex(changed)).not.toBe(index)
  })

  it('does not cache mutable tool inputs or stale media kinds', () => {
    const source = node('source', 'https://example.com/a.png')
    const target = node('target')
    const nodes = [source, target]
    const edges: GenerationCanvasEdge[] = [{ id: 'e', source: source.id, target: target.id }]
    expect(resolveGenerationReferences(target, { nodes, edges }).referenceImages).toHaveLength(1)
    source.result = { id: 'video', type: 'video', url: 'https://example.com/a.mp4', createdAt: 2 }
    expect(resolveGenerationReferences(target, { nodes, edges }).referenceVideos).toEqual(['https://example.com/a.mp4'])
    edges.splice(0)
    expect(resolveGenerationReferences(target, { nodes, edges }).referenceVideos).toEqual([])
  })

  it('keeps per-target explicit and legacy input order while excluding other targets', () => {
    const edges = freeze([
      { id: 'legacy-a', source: 'a', target: 't' },
      { id: 'other', source: 'a', target: 'other', order: 0 },
      { id: 'second', source: 'b', target: 't', order: 2 },
      { id: 'first', source: 'c', target: 't', order: 1 },
      { id: 'legacy-b', source: 'd', target: 't' },
    ], true)
    const incoming = getOrderedGenerationInputEdges(edges, 't')
    expect(incoming.map((edge) => edge.id)).toEqual(['first', 'second', 'legacy-a', 'legacy-b'])
    expect(getOrderedGenerationInputEdges(edges, 't')).toBe(incoming)
    expect(getOrderedGenerationInputEdges(edges, 'missing')).toEqual([])
  })

  it('preserves the first matching logical asset when multiple nodes share a URL', () => {
    const a = { ...node('a', 'https://example.com/a.png'), meta: { assetId: 'asset-a' } }
    const b = { ...node('b', 'https://example.com/a.png'), meta: { assetId: 'asset-b' } }
    const target = node('t')
    const refs = resolveGenerationReferences(target, { nodes: freeze([a, b, target], true), edges: [{ id: 'e', source: 'b', target: 't' }] })
    expect(refs.referenceImageAssets).toEqual([{ url: 'https://example.com/a.png', assetId: 'asset-a' }])
  })
})
