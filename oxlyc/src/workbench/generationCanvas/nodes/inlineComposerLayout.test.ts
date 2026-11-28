import { afterEach, describe, expect, it } from 'vitest'
import { createGenerationNode } from '../model/graphOps'
import { CanvasSpatialIndex } from '../components/canvasSpatialIndex'
import { INLINE_COMPOSER_LAYOUT_VERSION, inlineComposerHeight, inlinePromptMaxHeight, usesInlineNodeComposer } from './inlineComposerLayout'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { createVisibleCanvasNodesSelector } from '../components/useCanvasViewport'
import { resolveNodeFootprintSize, resolveNodeVisualSize } from './nodeSizing'
import { inlineReferencePresentation } from './inlineReferencePresentation'
import { inlineGenerationModes } from './inlineGenerationModes'

describe('attached node editor geometry and inactive cost', () => {
  afterEach(() => useCanvasComposerPreference.setState({ pinned: true }))
  it('keeps a normal-size prompt in both orientations and ignores older enlarged measurements', () => {
    const node = { ...createGenerationNode({ id: 'video', kind: 'video', x: 0, y: 0 }), prompt: '长文本。\n'.repeat(80), size: { width: 320, height: 568 }, meta: { inlineComposerHeight: 400, inlineComposerWidth: 320, inlineComposerPromptLength: 400 } }
    expect(inlinePromptMaxHeight(node.size, 'video')).toBe(168)
    expect(inlineComposerHeight(node)).toBe(256)
    expect(inlinePromptMaxHeight({ width: 600, height: 338 }, 'video')).toBe(168)
    expect(inlinePromptMaxHeight(node.size, 'image')).toBe(168)
    expect(inlinePromptMaxHeight({ width: 600, height: 338 }, 'image')).toBe(168)
  })
  it('invalidates a measured footprint when moving references to the bottom', () => {
    const node = { ...createGenerationNode({ id: 'video', kind: 'video', x: 0, y: 0 }), size: { width: 600, height: 280 }, prompt: '', meta: { inlineComposerLayoutVersion: INLINE_COMPOSER_LAYOUT_VERSION, inlineComposerHeight: 256, inlineComposerWidth: 600, inlineComposerMediaHeight: 280, inlineComposerPromptLength: 0, inlineComposerReferenceDock: 'left' } }
    expect(inlineComposerHeight(node)).toBe(256)
    expect(inlineComposerHeight({ ...node, meta: { ...node.meta, inlineReferenceDock: 'bottom' } })).toBe(302)
  })
  it('retains external pendants at either viewport edge in small and indexed canvases', () => {
    const first = { ...createGenerationNode({ id: 'video', kind: 'video', x: 100, y: 0 }), size: { width: 420, height: 260 } }
    for (const count of [1, 128]) {
      const nodes = [first, ...Array.from({ length: count - 1 }, (_, i) => ({ ...first, id: `far-${i}`, position: { x: 10000 + i * 1000, y: 0 } }))]
      const select = createVisibleCanvasNodesSelector()
      for (const x of [60, 550]) {
        const view = { nodes, zoom: 1, offset: { x: -x, y: -300 }, stageSize: { width: 10, height: 10 }, overscanScreens: 0 }
        useCanvasComposerPreference.setState({ pinned: true })
        expect(select(view)).toEqual([first])
        useCanvasComposerPreference.setState({ pinned: false })
        expect(select(view)).toEqual([])
      }
    }
  })
  it('retains a node when only its prompt area is in view, without moving media anchors', () => {
    const node = { ...createGenerationNode({ id: 'video', kind: 'video', x: 0, y: 0 }), prompt: '一行很长的提示词。\n'.repeat(80), size: { width: 420, height: 260 } }
    const media = resolveNodeVisualSize(node)
    const index = new CanvasSpatialIndex()
    index.update([node])
    const y = media.height + inlineComposerHeight(node) - 20
    expect(index.query({ left: 0, right: 100, top: y, bottom: y + 10 })).toEqual([node])
    expect(media.height).toBe(260)
    expect(inlineComposerHeight(node)).toBeLessThanOrEqual(440)
  })
  it('leaves non-generating assets and specialized editors in their original modes', () => {
    const node = createGenerationNode({ id: 'image', kind: 'image', x: 0, y: 0 })
    expect(usesInlineNodeComposer(node)).toBe(true)
    for (const kind of ['asset', 'audio', 'text', 'whiteboard', 'panorama', 'scene3d', 'model3d', 'cthink', 'comfyui'] as const) {
      expect(usesInlineNodeComposer({ ...node, kind, categoryId: 'cast' })).toBe(false)
    }
    expect(usesInlineNodeComposer({ ...node, kind: 'video', meta: { localProcessor: 'video-depth' } })).toBe(false)
  })
  it.each(['image', 'video', 'character', 'scene', 'keyframe'] as const)('includes the %s editor in classified node geometry without moving media anchors', kind => {
    for (const categoryId of [undefined, 'cast', 'scene', 'prop', 'shots']) {
      const node = { ...createGenerationNode({ id: kind, kind, x: 0, y: 0 }), categoryId, size: { width: 420, height: 260 } }
      const media = resolveNodeVisualSize(node)
      expect(usesInlineNodeComposer(node)).toBe(true)
      expect(usesInlineNodeComposer({ ...node, renderKind: 'character-card' })).toBe(true)
      const index = new CanvasSpatialIndex()
      index.update([node])
      expect(index.query({ left: 0, right: media.width, top: media.height + 20, bottom: media.height + 40 })).toEqual([node])
      expect(resolveNodeFootprintSize(node)).toEqual({ width: media.width, height: media.height + inlineComposerHeight(node) })
      useCanvasComposerPreference.setState({ pinned: false })
      expect(resolveNodeFootprintSize(node)).toEqual(media)
      expect(resolveNodeVisualSize(node)).toEqual(media)
      useCanvasComposerPreference.setState({ pinned: true })
    }
  })
  it('shows the same image mode for dormant character, scene and keyframe generators', () => {
    const meta = { modelKey: 'fixture-image-pro', archetype: { id: 'libtv-general-image-pro', modeId: 'i2i' } }
    const expected = inlineGenerationModes({ kind: 'image', meta })
    expect(expected?.activeId).toBe('i2i')
    for (const kind of ['character', 'scene', 'keyframe'] as const) {
      expect(inlineGenerationModes({ kind, meta })).toEqual(expected)
    }
  })
  it('reuses reference presentation during unrelated node updates', () => {
    const target = createGenerationNode({ id: 'target', kind: 'image', x: 0, y: 0 })
    const source = createGenerationNode({ id: 'source', kind: 'asset', x: 0, y: 0 })
    const edges = [{ id: 'edge', source: source.id, target: target.id }]
    const first = inlineReferencePresentation(target, [target, source], edges)
    expect(inlineReferencePresentation(target, [target, source, { ...source, id: 'unrelated' }], edges)).toBe(first)
    const ready = { ...source, result: { type: 'image' as const, url: '/reference.png', createdAt: 1 } }
    expect(inlineReferencePresentation(target, [target, ready], edges)[0]?.url).toBe('/reference.png')
  })
})

it('global unpin removes editor footprints and refreshes a cached spatial query without changing nodes', () => {
  const nodes = Array.from({ length: 128 }, (_, i) => ({ ...createGenerationNode({ id: `video-${i}`, kind: 'video', x: i * 1000, y: 0 }), size: { width: 420, height: 260 }, prompt: 'Long prompt\n'.repeat(50) }))
  const first = nodes[0]
  const select = createVisibleCanvasNodesSelector()
  const view = { nodes, zoom: 1, offset: { x: 0, y: -400 }, stageSize: { width: 100, height: 10 }, overscanScreens: 0 }
  try {
    expect(resolveNodeFootprintSize(first).height).toBeGreaterThan(400)
    expect(select(view)).toEqual([first])
    useCanvasComposerPreference.setState({ pinned: false })
    expect(resolveNodeFootprintSize(first)).toEqual(resolveNodeVisualSize(first))
    expect(select(view)).toEqual([])
    useCanvasComposerPreference.setState({ pinned: true })
    expect(select(view)).toEqual([first])
  } finally { useCanvasComposerPreference.setState({ pinned: true }) }
})
