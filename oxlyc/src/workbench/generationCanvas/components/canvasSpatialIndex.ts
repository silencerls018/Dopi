import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { getNodeSize } from './generationCanvasGeometry'
import { inlineComposerSideOutset } from '../nodes/inlineComposerLayout'

export type CanvasQueryBounds = { left: number; top: number; right: number; bottom: number }
type Entry = CanvasQueryBounds & { node: GenerationCanvasNode; order: number; cells: string[] }
const CELL_SIZE = 1024
const MAX_CELLS_PER_NODE = 64
const MAX_QUERY_CELLS = 4096

function cellRange(bounds: CanvasQueryBounds) {
  const left = Math.floor(bounds.left / CELL_SIZE)
  const top = Math.floor(bounds.top / CELL_SIZE)
  const right = Math.floor(bounds.right / CELL_SIZE)
  const bottom = Math.floor(bounds.bottom / CELL_SIZE)
  // Beyond safe integer cell coordinates, x++ may stop advancing altogether.
  const safe = [left, top, right, bottom].every(Number.isSafeInteger)
  return { left, top, right, bottom, count: safe ? (right - left + 1) * (bottom - top + 1) : Infinity }
}
function intersects(a: CanvasQueryBounds, b: CanvasQueryBounds): boolean {
  return a.right >= b.left && a.left <= b.right && a.bottom >= b.top && a.top <= b.bottom
}

/** Dynamic spatial hash. Panning only visits nearby cells. Updates reuse cells
 * when media/progress changes without moving a node. Very large nodes/queries
 * fall back to a bounded scan instead of creating millions of cell entries. */
export class CanvasSpatialIndex {
  private entries = new Map<string, Entry>()
  private cells = new Map<string, Set<Entry>>()
  private oversized = new Set<Entry>()

  private remove(entry: Entry) {
    for (const key of entry.cells) {
      const cell = this.cells.get(key)
      cell?.delete(entry)
      if (!cell?.size) this.cells.delete(key)
    }
    this.oversized.delete(entry)
  }

  update(nodes: readonly GenerationCanvasNode[]): void {
    const retained = new Set<string>()
    nodes.forEach((node, order) => {
      retained.add(node.id)
      const size = getNodeSize(node)
      const outset = inlineComposerSideOutset(node)
      const bounds = { left: node.position.x - outset, top: node.position.y,
        right: node.position.x + size.width + outset, bottom: node.position.y + size.height }
      const old = this.entries.get(node.id)
      if (old && old.left === bounds.left && old.top === bounds.top && old.right === bounds.right && old.bottom === bounds.bottom) {
        old.node = node
        old.order = order
        return
      }
      if (old) this.remove(old)
      const entry: Entry = { ...bounds, node, order, cells: [] }
      this.entries.set(node.id, entry)
      const range = cellRange(bounds)
      if (!Number.isFinite(range.count) || range.count > MAX_CELLS_PER_NODE || range.count < 1) {
        this.oversized.add(entry)
        return
      }
      for (let x = range.left; x <= range.right; x++) for (let y = range.top; y <= range.bottom; y++) {
        const key = `${x},${y}`
        let cell = this.cells.get(key)
        if (!cell) { cell = new Set(); this.cells.set(key, cell) }
        cell.add(entry)
        entry.cells.push(key)
      }
    })
    for (const [id, entry] of this.entries) if (!retained.has(id)) {
      this.remove(entry)
      this.entries.delete(id)
    }
  }

  query(bounds: CanvasQueryBounds): GenerationCanvasNode[] {
    const range = cellRange(bounds)
    let candidates: Iterable<Entry>
    if (!Number.isFinite(range.count) || range.count > MAX_QUERY_CELLS || range.count > this.entries.size) {
      candidates = this.entries.values()
    } else {
      const found = new Set(this.oversized)
      for (let x = range.left; x <= range.right; x++) for (let y = range.top; y <= range.bottom; y++) {
        for (const entry of this.cells.get(`${x},${y}`) ?? []) found.add(entry)
      }
      candidates = found
    }
    return Array.from(candidates).filter((entry) => intersects(entry, bounds))
      .sort((a, b) => a.order - b.order).map((entry) => entry.node)
  }
}
