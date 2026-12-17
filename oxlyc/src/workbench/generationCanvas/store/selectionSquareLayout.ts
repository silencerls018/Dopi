import { NODE_RENDER_SAFETY, packCanvasGrid } from '../../../../electron/shared/canvasInsertionGeometry'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { canvasLayoutSize } from './canvasLayoutMetrics'

export type SelectionTidyMode = 'time' | 'type'
export type SquareBounds = { x: number; y: number; width: number; height: number }
export type SelectionSquareLayout = {
  bounds: SquareBounds
  columns: number
  positions: Map<string, { x: number; y: number }>
}
export type SelectionTidyResult = {
  count: number
  skipped: number
  protectedCount: number
  changed: boolean
  categoryId: string
  layout?: SelectionSquareLayout
}

const MEDIA_ORDER = { video: 0, image: 1, audio: 2, text: 3 } as const
type MediaType = keyof typeof MEDIA_ORDER

export function selectionMediaType(node: GenerationCanvasNode): MediaType | null {
  const type = node.result?.type
  if (type && type in MEDIA_ORDER) return type as MediaType
  if (type === 'model3d') return null
  if (node.kind === 'video' || node.kind === 'audio') return node.kind
  if (['text', 'shot', 'output'].includes(node.kind)) return 'text'
  if (['image', 'asset', 'character', 'scene', 'keyframe', 'panorama', 'whiteboard'].includes(node.kind)) return 'image'
  return null
}

export function mediaCreationTime(node: GenerationCanvasNode): number {
  // Movement, renaming and progress updates must never make a material newer.
  for (const value of [node.result?.createdAt, node.meta?.importedAt, node.meta?.createdAt]) {
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
  const times = (node.runs ?? []).flatMap(run => [run.completedAt, run.startedAt])
    .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
  return times.length ? Math.max(...times) : Number.NEGATIVE_INFINITY
}

function intersects(a: SquareBounds, b: SquareBounds): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y
}

function findSpace(bounds: SquareBounds, boxes: readonly SquareBounds[]): SquareBounds {
  const free = (candidate: SquareBounds) => boxes.every(box => !intersects(candidate, box))
  if (free(bounds)) return bounds
  // Search whole-block offsets; never push unrelated nodes out of the way.
  const directions = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1]]
  for (let ring = 1; ring <= 8; ring++) {
    for (const [dx, dy] of directions) {
      const candidate = { ...bounds, x: bounds.x + dx * bounds.width * ring, y: bounds.y + dy * bounds.height * ring }
      if (free(candidate)) return candidate
    }
  }
  // Guaranteed free fallback, even on a very dense canvas (no colliding last candidate).
  return { ...bounds, x: Math.ceil(Math.max(bounds.x, ...boxes.map(box => box.x + box.width))) }
}

/** Square refers to the reserved grid including blank cells; material sizes stay intact. */
export function selectionSquareLayout(
  nodes: readonly GenerationCanvasNode[], mode: SelectionTidyMode, obstacles: readonly GenerationCanvasNode[] = [],
  sizes?: Readonly<Record<string, { width: number; height: number }>>, frames: readonly SquareBounds[] = [],
): SelectionSquareLayout | null {
  if (nodes.length < 2) return null
  const ordered = [...nodes].sort((a, b) => {
    if (mode === 'type') {
      const difference = MEDIA_ORDER[selectionMediaType(a)!] - MEDIA_ORDER[selectionMediaType(b)!]
      if (difference) return difference
    }
    const aTime = mediaCreationTime(a)
    const bTime = mediaCreationTime(b)
    return (aTime === bTime ? 0 : aTime > bTime ? -1 : 1) || a.id.localeCompare(b.id)
  })
  const columns = Math.ceil(Math.sqrt(ordered.length))
  const footprint = (node: GenerationCanvasNode) => {
    const size = sizes?.[node.id] ?? canvasLayoutSize(node)
    return { width: Math.ceil(size.width) + NODE_RENDER_SAFETY, height: Math.ceil(size.height) + NODE_RENDER_SAFETY }
  }
  const grid = packCanvasGrid(ordered, Infinity, columns, footprint)
  const boxes = obstacles.map(node => ({ ...node.position, ...footprint(node) }))
  for (const frame of frames) {
    boxes.push({ ...frame, width: frame.width + NODE_RENDER_SAFETY, height: frame.height + NODE_RENDER_SAFETY })
  }
  // Keep a square reserved outline without stretching rows into square cells.
  const side = Math.ceil(Math.max(grid.width, grid.height))
  const bounds = findSpace({
    x: Math.round(Math.min(...nodes.map(node => node.position.x))),
    y: Math.round(Math.min(...nodes.map(node => node.position.y))), width: side, height: side,
  }, boxes)
  return { bounds, columns, positions: new Map([...grid.positions].map(([id, position]) => [id, {
    x: Math.round(bounds.x + position.x),
    y: Math.round(bounds.y + position.y),
  }])) }
}
