import { describe, expect, it } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize, getGenerationNodeFootprintSize } from '../model/generationNodeKinds'
import {
  anchorNodePosition,
  buildAspectRatioNodePatch,
  resolveAreaPreservingSize,
  resolveNodeVisualSize,
} from './nodeSizing'

const bounds = {
  minWidth: 240,
  maxWidth: 680,
  minHeight: 120,
  maxHeight: 520,
}

describe('resolveAreaPreservingSize', () => {
  it.each([1, 21 / 9, 9 / 16])('keeps ratio and perceived area for %s', (ratio) => {
    const next = resolveAreaPreservingSize({ width: 381, height: 381 }, ratio, bounds)

    expect(next.width / next.height).toBeCloseTo(ratio, 2)
    expect(next.width * next.height).toBeCloseTo(381 * 381, -3)
  })

  it('scales both axes together when the target exceeds maximum bounds', () => {
    const next = resolveAreaPreservingSize({ width: 680, height: 520 }, 21 / 9, bounds)

    expect(next.width).toBeLessThanOrEqual(bounds.maxWidth)
    expect(next.height).toBeLessThanOrEqual(bounds.maxHeight)
    expect(next.width / next.height).toBeCloseTo(21 / 9, 2)
  })

  it('preserves an extreme ratio when min and max constraints conflict', () => {
    const next = resolveAreaPreservingSize({ width: 381, height: 381 }, 1 / 3, bounds)

    expect(next.width).toBeLessThanOrEqual(bounds.maxWidth)
    expect(next.height).toBeLessThanOrEqual(bounds.maxHeight)
    expect(next.width / next.height).toBeCloseTo(1 / 3, 2)
  })
})

describe('anchorNodePosition', () => {
  const position = { x: 100, y: 80 }
  const current = { width: 380, height: 380 }
  const next = { width: 580, height: 250 }

  it('keeps the bottom center fixed for a composer below the node', () => {
    const anchored = anchorNodePosition(position, current, next, 'bottom')

    expect(anchored.x + next.width / 2).toBe(position.x + current.width / 2)
    expect(anchored.y + next.height).toBe(position.y + current.height)
  })

  it('keeps the top center fixed for a composer above the node', () => {
    const anchored = anchorNodePosition(position, current, next, 'top')

    expect(anchored.x + next.width / 2).toBe(position.x + current.width / 2)
    expect(anchored.y).toBe(position.y)
  })
})

describe('buildAspectRatioNodePatch', () => {
  const imageNode = (overrides: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode => ({
    id: 'image-1',
    kind: 'image',
    title: 'Image 1',
    position: { x: 100, y: 80 },
    size: { width: 381, height: 381 },
    meta: { aspect_ratio: '1:1' },
    ...overrides,
  })

  it('returns meta, size and position in one patch for an ungenerated node', () => {
    const node = imageNode()
    const patch = buildAspectRatioNodePatch(node, { aspect_ratio: '21:9' }, 21 / 9, 'bottom')

    expect(patch.meta).toEqual({ aspect_ratio: '21:9' })
    expect(patch.size).toBeDefined()
    expect(patch.position).toBeDefined()
    const before = resolveNodeVisualSize(node)
    const after = resolveNodeVisualSize({ ...node, ...patch })
    expect(after).toEqual(patch.size)
    expect(patch.position!.x + after.width / 2).toBeCloseTo(node.position.x + before.width / 2)
    expect(patch.position!.y + after.height).toBeCloseTo(node.position.y + before.height)
  })

  it('matches saved blank nodes, imports and completed media regardless of previous size', () => {
    const expected = { width: 292.5, height: 520 }
    const blank = imageNode({ size: { width: 240, height: 427 }, meta: { aspect_ratio: '9:16', previewHeight: 427 } })
    const result = { id: 'portrait', type: 'image' as const, url: 'asset://portrait', createdAt: 1 }
    for (const node of [
      blank,
      imageNode({ kind: 'video', meta: { ratio: '9:16' } }),
      imageNode({ size: { width: 340, height: 280 }, meta: { image_size: 'portrait_16_9' } }),
      imageNode({ result, meta: { imageWidth: 1080, imageHeight: 1920, aspect_ratio: '16:9' } }),
      imageNode({ kind: 'asset', result: { ...result, width: 720, height: 1280 } }),
      imageNode({ kind: 'video', result: { ...result, type: 'video' }, meta: { videoWidth: 900, videoHeight: 1600 } }),
    ]) {
      expect(resolveNodeVisualSize(node)).toEqual(expected)
      expect(getNodeSize(node)).toEqual(expected)
      expect(getGenerationNodeFootprintSize(node.kind, node.size, node).height).toBeGreaterThan(expected.height)
    }
  })

  it('returns to the same portrait dimensions and anchor after changing ratios repeatedly', () => {
    let node = imageNode({ meta: { aspect_ratio: '9:16' } })
    const original = node
    for (const ratio of ['9:21', '16:9', '1:1', '21:9', '9:16']) {
      const [w, h] = ratio.split(':').map(Number)
      const patch = buildAspectRatioNodePatch(node, { aspect_ratio: ratio }, w / h, 'bottom')
      node = { ...node, ...patch }
      expect(node.size!.width / node.size!.height).toBeCloseTo(w / h, 6)
      expect(node.size).toEqual(resolveNodeVisualSize(node))
    }
    expect(node.size).toEqual({ width: 292.5, height: 520 })
    expect(node.position.x).toBeCloseTo(original.position.x)
    expect(node.position.y).toBeCloseTo(original.position.y)
  })

  it.each(['cast', 'prop'])('keeps %s landscape cards readable from saved draft through final image', categoryId => {
    const draft = imageNode({ categoryId, size: { width: 340, height: 280 },
      meta: { ratio: '16:9', inlineComposerWidth: 200, inlineComposerMediaHeight: 112.5 } })
    const result = { id: 'wide', type: 'image' as const, url: 'asset://wide', createdAt: 1, width: 1920, height: 1080 }
    const expected = { width: 288, height: 162 }
    for (const node of [draft, { ...draft, result, meta: { ratio: '9:16' } }]) {
      expect(resolveNodeVisualSize(node)).toEqual(expected)
      expect(getNodeSize(node)).toEqual(expected)
    }
    expect(draft.size).toEqual({ width: 340, height: 280 })
    expect(resolveNodeVisualSize({ ...draft, meta: { ratio: '9:16' } })).toEqual({ width: 200, height: 200 * 16 / 9 })
    expect(resolveNodeVisualSize({ ...draft, meta: { ratio: '1:1' } })).toEqual({ width: 200, height: 200 })
    expect(resolveNodeVisualSize({ ...draft, meta: { ratio: '21:9' } }).height).toBeGreaterThanOrEqual(120)
    expect(resolveNodeVisualSize({ ...draft, result, size: { width: 480, height: 270 }, meta: { userResized: true } }))
      .toEqual({ width: 480, height: 270 })
    expect(resolveNodeVisualSize({ ...draft, renderKind: 'shot-frame' })).toEqual({ width: 520, height: 292.5 })
  })

  it.each(['top', 'bottom'] as const)('keeps the real %s anchor when a character card changes aspect', side => {
    let node = imageNode({ kind: 'character', meta: { ratio: '9:16' } })
    const before = resolveNodeVisualSize(node)
    const start = node.position
    for (const ratio of ['16:9', '1:1', '21:9', '9:16']) {
      const [w, h] = ratio.split(':').map(Number)
      node = { ...node, ...buildAspectRatioNodePatch(node, { ratio }, w / h, side) }
      const frame = resolveNodeVisualSize(node)
      expect(node.size).toEqual(frame)
      expect(node.position.x + frame.width / 2).toBeCloseTo(start.x + before.width / 2)
      expect(node.position.y).toBeCloseTo(start.y + (side === 'bottom' ? before.height - frame.height : 0))
    }
  })

  it('keeps current geometry for auto and only updates meta', () => {
    const patch = buildAspectRatioNodePatch(imageNode(), { aspect_ratio: 'auto' }, null, 'bottom')

    expect(patch).toEqual({ meta: { aspect_ratio: 'auto' } })
  })

  it.each(['image', 'asset', 'keyframe', 'video'] as const)('fits %s to each current result on a previously resized node', kind => {
    const type = kind === 'video' ? 'video' : 'image'
    const size = { width: 340, height: 280 }
    const meta = { userResized: true, previewHeight: 280, imageWidth: 512, imageHeight: 512, videoAspectRatio: 1, aspect_ratio: '9:16' }
    for (const [width, height] of [[1600, 900], [9, 16], [2047, 1152], [30, 1], [1, 6]]) {
      const result = { id: 'new', type, url: 'asset://new', createdAt: 1, width, height } as const
      const node = imageNode({ kind, meta, size, result })
      const fitted = resolveNodeVisualSize(node)
      expect(getNodeSize(node)).toEqual(fitted)
      expect(fitted.width / fitted.height).toBeCloseTo(width / height, 6)
      expect(fitted.width).toBeLessThanOrEqual(bounds.maxWidth)
      expect(fitted.height).toBeLessThanOrEqual(bounds.maxHeight)
      if (width === 1600) expect(fitted).toEqual({ width: 340, height: 191.25 })
    }
  })

  it('uses the current card result even when an earlier image still owns the cached dimensions', () => {
    for (const categoryId of ['cast', 'scene', 'prop']) {
      const actual = resolveNodeVisualSize(imageNode({ categoryId, meta: { imageWidth: 600, imageHeight: 800 },
        result: { id: 'wide', type: 'image', url: 'asset://wide', createdAt: 2, width: 1920, height: 1080 } }))
      expect(actual.width / actual.height).toBeCloseTo(16 / 9, 6)
    }
  })

  it('does not reshape an existing result while preparing the next generation', () => {
    const patch = buildAspectRatioNodePatch(
      imageNode({
        result: { id: 'result-1', type: 'image', url: 'https://example.com/result.png', createdAt: 1 },
      }),
      { aspect_ratio: '9:16' },
      9 / 16,
      'bottom',
    )

    expect(patch).toEqual({ meta: { aspect_ratio: '9:16' } })
  })
})
