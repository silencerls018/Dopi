import { NODE_RENDER_SAFETY, packCanvasGrid, visibleInsertionPosition } from '../../../../electron/shared/canvasInsertionGeometry'
import { canvasLayoutProtection } from '../../../../electron/shared/canvasLayoutProtection'
import { COLLAPSED_GROUP_WIDTH, GROUP_BOX_LABEL_HEIGHT, GROUP_BOX_PADDING } from '../../../../electron/shared/canvasWorkflowLayout'
import { getCanvasGroupBoxes } from '../components/generationCanvasGeometry'
import type { GenerationCanvasNode, NodeGroup } from '../model/generationCanvasTypes'
import { getGroupDescendantNodeIds } from '../model/groupHierarchy'
import { canvasLayoutMetrics } from './canvasLayoutMetrics'
import { mediaCreationTime } from './selectionSquareLayout'

type Point = { x: number; y: number }
type Tile = {
  id: string
  width: number
  height: number
  positions: Map<string, Point>
  first: GenerationCanvasNode
}

const gap = NODE_RENDER_SAFETY
const padding = GROUP_BOX_PADDING
const header = GROUP_BOX_LABEL_HEIGHT

function order(a: Tile, b: Tile) {
  return (a.first.shotIndex ?? Infinity) - (b.first.shotIndex ?? Infinity)
    || mediaCreationTime(a.first) - mediaCreationTime(b.first)
}

/** Reuse the canvas grid and insertion geometry. Only positions change, never
 * the membership/edge order used by reference prompts and group connections. */
export function planGroupLock(group: NodeGroup, allGroups: readonly NodeGroup[], allNodes: readonly GenerationCanvasNode[]) {
  const groups = allGroups.filter(g => g.categoryId === group.categoryId)
  const nodes = allNodes.filter(n => (n.categoryId || 'shots') === group.categoryId)
  const ids = new Set(getGroupDescendantNodeIds(group.id, groups))
  const members = nodes.filter(n => ids.has(n.id))
  const { sizes, busyNodeIds } = canvasLayoutMetrics(nodes)
  const pending = new Set(busyNodeIds)
  if (members.length < 2 || members.some(n => canvasLayoutProtection(n, pending))) return null

  const byId = new Map(members.map(n => [n.id, n]))
  const visited = new Set<string>()
  function pack(current: NodeGroup): Tile | undefined {
    if (visited.has(current.id)) throw new Error('Cyclic group layout')
    visited.add(current.id)
    const tiles: Tile[] = []
    for (const id of current.nodeIds) {
      const node = byId.get(id)
      if (node) tiles.push({ id, first: node, ...sizes[id], positions: new Map([[id, { x: 0, y: 0 }]]) })
    }
    for (const child of groups) {
      if (child.parentGroupId !== current.id) continue
      const tile = pack(child)
      if (tile) tiles.push(tile)
    }
    if (tiles.length < 2) return tiles[0]
    tiles.sort(order)
    const columns = tiles.length <= 3 ? tiles.length : Math.ceil(Math.sqrt(tiles.length))
    const grid = packCanvasGrid(tiles, Infinity, columns, tile => ({ width: tile.width + gap, height: tile.height + gap }))
    const positions = new Map<string, Point>()
    for (const tile of tiles) {
      const origin = grid.positions.get(tile.id)!
      for (const [id, point] of tile.positions) {
        if (positions.has(id)) throw new Error('Duplicate group member')
        positions.set(id, { x: padding + origin.x + point.x, y: padding + header + origin.y + point.y })
      }
    }
    const result = {
      id: current.id, first: tiles[0].first, positions,
      width: Math.max(current.collapsed ? COLLAPSED_GROUP_WIDTH : 0, grid.width - gap + 2 * padding),
      height: grid.height - gap + 2 * padding + header,
    }
    if (!current.layoutLocked) return result
    // A locked nested group moves as one tile. Preserve its exact internal offsets.
    const fixed = [...positions.keys()].map(id => byId.get(id)!)
    const left = Math.min(...fixed.map(n => n.position.x)) - padding
    const top = Math.min(...fixed.map(n => n.position.y)) - padding - header
    for (const n of fixed) positions.set(n.id, { x: n.position.x - left, y: n.position.y - top })
    result.width = Math.max(...fixed.map(n => n.position.x + sizes[n.id].width - left + padding))
    result.height = Math.max(...fixed.map(n => n.position.y + sizes[n.id].height - top + padding))
    return result
  }
  const block = pack(group)
  if (!block || block.positions.size !== members.length) return null
  const anchor = {
    x: Math.min(...members.map(n => n.position.x)) - padding,
    y: Math.min(...members.map(n => n.position.y)) - padding - header,
  }
  const occupied = nodes.filter(n => !ids.has(n.id)).map(n => ({ ...n.position, ...sizes[n.id] }))
  for (const box of getCanvasGroupBoxes(groups, nodes)) {
    if (getGroupDescendantNodeIds(box.group.id, groups).some(id => ids.has(id))) continue
    occupied.push({ x: box.left, y: box.top, width: box.width, height: box.height })
  }
  const obstacles = occupied.map(b => ({ x: b.x - padding, y: b.y - padding, width: b.width + padding * 2, height: b.height + padding * 2 }))
  const left = Math.min(anchor.x, ...obstacles.map(b => b.x)) - block.width
  const top = Math.min(anchor.y, ...obstacles.map(b => b.y)) - block.height
  const origin = visibleInsertionPosition(anchor, block, obstacles, {
    x: left, y: top,
    width: Math.max(anchor.x + block.width, ...obstacles.map(b => b.x + b.width)) + block.width - left,
    height: Math.max(anchor.y + block.height, ...obstacles.map(b => b.y + b.height)) + block.height - top,
  })
  for (const p of block.positions.values()) {
    p.x += origin.x
    p.y += origin.y
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error('Invalid group position')
  }
  return block.positions
}
