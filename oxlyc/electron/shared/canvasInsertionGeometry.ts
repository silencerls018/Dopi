type Point = { x: number; y: number }
type Rect = Point & { width: number; height: number }
type Size = { width: number; height: number }
type LayoutNode = { kind: string; position: Point; size?: Size; categoryId?: string; result?: unknown }

export const NODE_RENDER_SAFETY = 64
export const INLINE_COMPOSER_MAX_HEIGHT = 440
/** Generated and imported audio share the horizontal card, including old circular snapshots. */
export const AUDIO_NODE_SIZE = { width: 520, height: 88 } as const

// Headless scene writes cannot measure a renderer's pinned prompt editor.
export function storedFootprint(node: LayoutNode): Size {
  const audio = node.kind === 'audio' || (node.kind === 'asset' && (node.result as { type?: string } | undefined)?.type === 'audio')
  // Old snapshots may omit the kind-specific size. Reserve the largest media footprint in that case.
  const size = audio ? AUDIO_NODE_SIZE : node.size ?? { width: 480, height: 340 }
  return { width: size.width + NODE_RENDER_SAFETY,
    height: size.height + NODE_RENDER_SAFETY + (audio ? 0 : INLINE_COMPOSER_MAX_HEIGHT) }
}

/** Pack variable-sized items in rows. The supplied footprints already include their spacing. */
export function packCanvasGrid<T extends { id: string }>(
  items: readonly T[], maxWidth: number, maxColumns: number, footprint: (item: T) => Size,
) {
  const positions = new Map<string, Point>()
  let x = 0, y = 0, rowHeight = 0, column = 0, width = 0
  for (const item of items) {
    const size = footprint(item)
    if (column > 0 && (x + size.width > maxWidth || column >= maxColumns)) {
      x = 0
      y += rowHeight
      rowHeight = 0
      column = 0
    }
    positions.set(item.id, { x, y })
    x += size.width
    width = Math.max(width, x)
    rowHeight = Math.max(rowHeight, size.height)
    column++
  }
  return { positions, width, height: y + rowHeight }
}

/** Keep a new shot diagram beside its video, with room for both cards' controls. */
export function positionShotDiagram<T extends LayoutNode>(nodes: readonly T[], video: T, image: T,
  footprint: (node: T) => Size = storedFootprint): Point {
  const size = footprint(image)
  const anchor = { x: video.position.x + footprint(video).width, y: video.position.y }
  const occupied = nodes.filter(node => (node.categoryId ?? 'shots') === (video.categoryId ?? 'shots'))
    .map(node => ({ ...node.position, ...footprint(node) }))
  // Include a free column beyond the last obstacle even on densely packed canvases.
  const left = Math.min(anchor.x, ...occupied.map(rect => rect.x)) - size.width
  const top = Math.min(anchor.y, ...occupied.map(rect => rect.y)) - size.height
  const right = Math.max(anchor.x, ...occupied.map(rect => rect.x + rect.width)) + size.width
  const bottom = Math.max(anchor.y, ...occupied.map(rect => rect.y + rect.height)) + size.height
  return visibleInsertionPosition(anchor, size, occupied, { x: left, y: top, width: right - left, height: bottom - top })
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
