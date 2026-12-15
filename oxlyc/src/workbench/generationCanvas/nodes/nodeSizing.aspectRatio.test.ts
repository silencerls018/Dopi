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

  it('keeps current geometry for auto and only updates meta', () => {
    const patch = buildAspectRatioNodePatch(imageNode(), { aspect_ratio: 'auto' }, null, 'bottom')

    expect(patch).toEqual({ meta: { aspect_ratio: 'auto' } })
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
