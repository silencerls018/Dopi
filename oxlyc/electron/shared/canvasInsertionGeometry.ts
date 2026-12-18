import { MAX_NODE_HEIGHT, MAX_NODE_WIDTH, mediaFrameSize } from './canvasMediaGeometry'
import type { GenerationNodeResult } from './generationResult'

type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }
type Size = { width: number; height: number }
type LayoutNode = { kind: string; position: Point; size?: Size; categoryId?: string; result?: unknown; meta?: Record<string, unknown> }

export const NODE_RENDER_SAFETY = 64
export const INLINE_COMPOSER_SIDE_OUTSET = 46 // 36px control + 10px offset
export const CANVAS_COLUMN_GAP = INLINE_COMPOSER_SIDE_OUTSET * 2 + 20
export const INLINE_COMPOSER_MAX_HEIGHT = 440
/** Generated and imported audio share the horizontal card, including old circular snapshots. */
export const AUDIO_NODE_SIZE = { width: 520, height: 72 } as const

// Headless scene writes cannot measure a renderer's pinned prompt editor.
export function storedFootprint(node: LayoutNode): Size {
  const result = node.result as GenerationNodeResult | undefined
  const audio = node.kind === 'audio' || (node.kind === 'asset' && result?.type === 'audio')
  let size = audio ? AUDIO_NODE_SIZE : node.size ?? { width: 480, height: 340 }
  // A draft's stored size is only nominal. The preview can grow when the
  // project opens. Keep room for both it and any larger custom card.
  if (!audio && ['image', 'video', 'keyframe', 'asset'].includes(node.kind)) {
    const frame = mediaFrameSize({ ...node, result })
    if (frame) size = { width: Math.max(size.width, frame.width), height: Math.max(size.height, frame.height) }
    else if (node.meta?.userResized !== true && (result?.url || node.kind === 'asset')
      && (result?.type === 'image' || result?.type === 'video')) {
      size = { width: Math.max(size.width, MAX_NODE_WIDTH), height: Math.max(size.height, MAX_NODE_HEIGHT) }
    }
  }
  return { width: size.width + NODE_RENDER_SAFETY,
    height: size.height + NODE_RENDER_SAFETY + (audio ? 0 : INLINE_COMPOSER_MAX_HEIGHT) }
}

/** Pack variable-sized items in rows. The supplied footprints already include their spacing. */
export function packCanvasRows<T>(
  items: readonly T[], maxWidth: number, maxColumns: number, footprint: (item: T) => Size,
) {
  const placements: Array<{ item: T; x: number; y: number }> = []
  let x = 0, y = 0, rowHeight = 0, column = 0, width = 0
  for (const item of items) {
    const size = footprint(item)
    if (column > 0 && (x + size.width > maxWidth || column >= maxColumns)) {
      x = 0
      y += rowHeight
      rowHeight = 0
      column = 0
    }
    placements.push({ item, x, y })
    x += size.width
    width = Math.max(width, x)
    rowHeight = Math.max(rowHeight, size.height)
    column++
  }
  return { placements, width, height: y + rowHeight }
}

export function packCanvasGrid<T extends { id: string }>(
  items: readonly T[], maxWidth: number, maxColumns: number, footprint: (item: T) => Size,
) {
  const { placements, width, height } = packCanvasRows(items, maxWidth, maxColumns, footprint)
  return { positions: new Map(placements.map(({ item, x, y }) => [item.id, { x, y }])), width, height }
}

/** Keep the whole footprint visible when it fits; otherwise keep its top-left controls visible. */
export function visibleInsertionPosition(base: Point, size: { width: number; height: number }, occupied: readonly Rect[], view: Rect): Point {
  const right = view.x + Math.max(0, view.width - size.width)
  const bottom = view.y + Math.max(0, view.height - size.height)
  const clamp = (point: Point) => ({ x: Math.max(view.x, Math.min(right, point.x)), y: Math.max(view.y, Math.min(bottom, point.y)) })
  const anchor = clamp(base)
  const nearby = occupied.filter(box => box.x < view.x + view.width && box.x + box.width > view.x && box.y < view.y + view.height && box.y + box.height > view.y)
  const candidates = [anchor]
  // Include obstacle edges so narrow gaps aren't missed by the regular sampling grid.
  for (const box of nearby) {
    candidates.push(
      clamp({ x: box.x + box.width, y: anchor.y }), clamp({ x: box.x - size.width, y: anchor.y }),
      clamp({ x: anchor.x, y: box.y + box.height }), clamp({ x: anchor.x, y: box.y - size.height }),
    )
  }
  for (let row = 0; row <= 8; row++) for (let col = 0; col <= 8; col++) {
    candidates.push({ x: view.x + (right - view.x) * col / 8, y: view.y + (bottom - view.y) * row / 8 })
  }
  const distance = (point: Point) => (point.x - anchor.x) ** 2 + (point.y - anchor.y) ** 2
  candidates.sort((a, b) => distance(a) - distance(b))
  let best = anchor, leastOverlap = Infinity
  for (const candidate of candidates) {
    const overlap = nearby.reduce((sum, box) => sum
      + Math.max(0, Math.min(candidate.x + size.width, box.x + box.width) - Math.max(candidate.x, box.x))
      * Math.max(0, Math.min(candidate.y + size.height, box.y + box.height) - Math.max(candidate.y, box.y)), 0)
    if (overlap === 0) return candidate
    if (overlap < leastOverlap) { leastOverlap = overlap; best = candidate }
  }
  return best
}
