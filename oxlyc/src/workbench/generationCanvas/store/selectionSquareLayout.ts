import { findCanvasInsertionOrigin } from '../../../../electron/shared/canvasWorkflowLayout'
import { CANVAS_COLUMN_GAP, NODE_RENDER_SAFETY, packCanvasGrid } from '../../../../electron/shared/canvasInsertionGeometry'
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
    return { width: Math.ceil(size.width) + CANVAS_COLUMN_GAP, height: Math.ceil(size.height) + NODE_RENDER_SAFETY }
  }
  const grid = packCanvasGrid(ordered, Infinity, columns, footprint)
  const boxes = obstacles.map(node => ({ ...node.position, ...(sizes?.[node.id] ?? canvasLayoutSize(node)) }))
  boxes.push(...frames)
  // Keep a square reserved outline without stretching rows into square cells.
  const side = Math.ceil(Math.max(grid.width, grid.height))
  const anchor = {
    x: Math.round(Math.min(...nodes.map(node => node.position.x))),
    y: Math.round(Math.min(...nodes.map(node => node.position.y))),
  }
  const size = { width: side, height: side }
  const bounds = { ...findCanvasInsertionOrigin(anchor, size, boxes), ...size }
  return { bounds, columns, positions: new Map([...grid.positions].map(([id, position]) => [id, {
    x: Math.round(bounds.x + position.x),
    y: Math.round(bounds.y + position.y),
  }])) }
}
