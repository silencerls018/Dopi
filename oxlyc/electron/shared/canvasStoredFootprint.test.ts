import { describe, expect, it } from 'vitest'
import { addNodes, emptyCanvasSnapshot, normalizeSnapshot } from '../capabilityCore/canvasGraph'
import { automaticMediaSize, MAX_NODE_HEIGHT, MAX_NODE_WIDTH } from '../../src/workbench/generationCanvas/nodes/mediaPreviewSize'
import { CANVAS_COLUMN_GAP, INLINE_COMPOSER_SIDE_OUTSET, INLINE_COMPOSER_MAX_HEIGHT, NODE_RENDER_SAFETY, storedFootprint } from './canvasInsertionGeometry'

describe('headless canvas media layout', () => {
  it.each(['image', 'video'] as const)('keeps 16:9 %s drafts clear after reopening, in one or two calls', kind => {
    const spec = { kind, params: { aspect_ratio: '16:9' } }
    const batch = addNodes(emptyCanvasSnapshot(), [spec, spec]).snapshot
    const first = addNodes(emptyCanvasSnapshot(), [spec]).snapshot
    const repeated = addNodes(first, [spec]).snapshot
    for (const snapshot of [batch, repeated]) {
      const [left, right] = normalizeSnapshot(JSON.parse(JSON.stringify(snapshot))).nodes
      const preview = automaticMediaSize({ kind, meta: left.meta, size: left.size })!
      expect(preview.width).toBe(520)
      expect(left.position.y).toBe(right.position.y)
      expect(right.position.x - left.position.x).toBe(preview.width + CANVAS_COLUMN_GAP)
      expect(CANVAS_COLUMN_GAP).toBeGreaterThan(2 * INLINE_COMPOSER_SIDE_OUTSET)
    }
    expect(repeated.nodes[0]).toEqual(first.nodes[0])
  })

  it('reserves the actual portrait height and lets a decoded result override the next requested ratio', () => {
    const node = { kind: 'image' as const, position: { x: 0, y: 0 }, size: { width: 340, height: 280 },
      meta: { image_size: 'portrait_16_9' } }
    const result = { type: 'image' as const, url: 'asset://wide', width: 1920, height: 1080 }
    const portrait = storedFootprint(node)
    expect(portrait.height).toBe(automaticMediaSize(node)!.height + NODE_RENDER_SAFETY + INLINE_COMPOSER_MAX_HEIGHT)
    expect(storedFootprint({ ...node, result }).width).toBe(automaticMediaSize({ ...node, result })!.width + NODE_RENDER_SAFETY)
  })

  it('keeps manual sizes, while unresolved media has room for later decoding', () => {
    const node = { kind: 'image', position: { x: 0, y: 0 }, size: { width: 440, height: 280 } }
    const manual = { ...node, meta: { userResized: true, aspect_ratio: '16:9' } }
    expect(storedFootprint(manual).width).toBe(440 + NODE_RENDER_SAFETY)
    const result = { type: 'image', url: 'asset://pending' }
    const reserved = {
      width: MAX_NODE_WIDTH + NODE_RENDER_SAFETY,
      height: MAX_NODE_HEIGHT + INLINE_COMPOSER_MAX_HEIGHT + NODE_RENDER_SAFETY,
    }
    expect(storedFootprint({ ...node, result })).toEqual(reserved)
    expect(storedFootprint({ ...node, kind: 'asset', result: { type: 'video' } })).toEqual(reserved)
  })
})
