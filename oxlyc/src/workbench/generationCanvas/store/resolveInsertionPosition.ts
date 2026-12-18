import { findCanvasInsertionOrigin } from '../../../../electron/shared/canvasWorkflowLayout'
import type { GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { canvasLayoutSize } from './canvasLayoutMetrics'
import type { InsertionViewport } from './insertionViewport'

export type NodeBox = Pick<GenerationCanvasNode, 'kind' | 'position' | 'size' | 'meta' | 'prompt' | 'categoryId' | 'renderKind' | 'result'>
type Point = NodeBox['position']
type InsertionOptions = { viewport?: InsertionViewport; node?: Omit<NodeBox, 'position'> }

function bounds(node: NodeBox) {
  return { ...node.position, ...canvasLayoutSize(node) }
}

/** Single-node gestures use the same free-space search as automatic batches. */
export function resolveInsertionPosition(
  newKind: GenerationNodeKind,
  base: Point,
  existing: readonly NodeBox[],
  options: InsertionOptions = {},
): Point {
  const size = canvasLayoutSize(options.node ?? { kind: newKind })
  return findCanvasInsertionOrigin(base, size, existing.map(bounds), options.viewport)
}

/** A paste or move keeps the selected nodes' relative positions intact. */
export function resolveGroupInsertionDelta(
  boxes: readonly NodeBox[],
  existing: readonly NodeBox[],
  { viewport }: Pick<InsertionOptions, 'viewport'> = {},
): Point {
  if (!boxes.length) return { x: 0, y: 0 }
  const rects = boxes.map(bounds)
  const left = Math.min(...rects.map(b => b.x)), top = Math.min(...rects.map(b => b.y))
  const right = Math.max(...rects.map(b => b.x + Math.ceil(b.width)))
  const bottom = Math.max(...rects.map(b => b.y + Math.ceil(b.height)))
  // With a sparse selection the top-left corner can be empty. Anchor a real
  // card on each overflowing axis, while testing the entire copy for collisions.
  const x = viewport && right - left > viewport.width ? rects[0].x : left
  const y = viewport && bottom - top > viewport.height ? rects[0].y : top
  const occupied = existing.map(bounds)
  const point = findCanvasInsertionOrigin({ x, y }, { width: right - x, height: bottom - y }, occupied, viewport)
  const delta = { x: point.x - x, y: point.y - y }
  if (x === left && y === top) return delta
  const origin = findCanvasInsertionOrigin({ x: left + delta.x, y: top + delta.y },
    { width: right - left, height: bottom - top }, occupied)
  return { x: origin.x - left, y: origin.y - top }
}
