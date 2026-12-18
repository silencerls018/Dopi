import { CanvasOperationRejected } from './canvasOperationRejected'
import { CANVAS_COLUMN_GAP as HORIZONTAL, NODE_RENDER_SAFETY as GAP, storedFootprint, visibleInsertionPosition } from './canvasInsertionGeometry'
import { canvasLayoutProtection } from './canvasLayoutProtection'
import { indexGroupLayoutLocks } from './groupLayoutLocks'
import { MAX_ROW, arrangeBlocks, combine, shelf, type Block, type Point, type Relation } from './canvasWorkflowGraph'

export const GROUP_BOX_PADDING = 24
export const GROUP_BOX_LABEL_HEIGHT = 40
export const COLLAPSED_GROUP_WIDTH = 220
export const COLLAPSED_GROUP_HEIGHT = 48
const ORIGIN = 160
type Size = { width: number; height: number }
type Rect = Size & Point
type Node = {
  id: string; kind: string; position: Point; size?: Size; status?: string; categoryId?: string
  groupId?: unknown; locked?: unknown; result?: unknown; runs?: unknown
  regeneratedFrom?: unknown; derivedFrom?: unknown; shotIndex?: unknown; meta?: Record<string, unknown>
}
type Group = {
  id: string; name?: string; categoryId?: string; nodeIds: readonly string[]
  parentGroupId?: unknown; collapsed?: unknown; layoutLocked?: boolean
}
type Graph = {
  nodes: readonly Node[]
  edges: readonly { source: string; target: string }[]
  groups?: readonly Group[]
  capabilityLayout?: { sizes: Record<string, Size>; busyNodeIds: readonly string[] }
}
type Options = { mode?: 'type' | 'flow'; categoryId?: string; targetAspect?: number }
type Branch = { group?: Group; children: Branch[]; nodes: Node[]; members: Node[] }
type Region = { rect: Rect; branch: Branch }
const category = (n: Node | Group) => n.categoryId || 'shots'
const numeric = (v: unknown) => typeof v === 'number' && Number.isFinite(v) ? v : Infinity
const validSize = (v?: Size) => !!v && numeric(v.width) < Infinity && v.width > 0 && numeric(v.height) < Infinity && v.height > 0
const blank = (group?: Group): Branch => ({ group, children: [], nodes: [], members: [] })

// Frame rendering uses group.nodeIds. Older snapshots may carry only node.groupId.
// Don't repair membership here: contradictory or cyclic hierarchy must never be saved by a tidy.
function hierarchy(nodes: readonly Node[], groups: readonly Group[]) {
  const byId = new Map(groups.map(g => [g.id, g]))
  const owners = new Map<string, Group>()
  for (const group of groups) for (const id of group.nodeIds) {
    if (owners.has(id) && owners.get(id) !== group) throw new CanvasOperationRejected('同一节点属于多个分组，请先核对分组。原位置已保留。', 'layout_invalid')
    owners.set(id, group)
  }
  const tree = blank(), created = new Map<string, Branch>()
  for (const node of nodes) {
    let group = owners.get(node.id) ?? (typeof node.groupId === 'string' ? byId.get(node.groupId) : undefined)
    const path: Group[] = []
    while (group) {
      if (path.length >= 128 || path.includes(group)) throw new CanvasOperationRejected('分组层级异常，已保留原位置。请检查嵌套分组。', 'layout_invalid')
      path.push(group)
      group = typeof group.parentGroupId === 'string' ? byId.get(group.parentGroupId) : undefined
    }
    let branch = tree
    for (const item of path.reverse()) {
      let child = created.get(item.id)
      if (!child) {
        child = blank(item)
        created.set(item.id, child)
        branch.children.push(child)
      }
      branch = child
      branch.members.push(node)
    }
    if (branch === tree) {
      const child = blank()
      tree.children.push(child)
      child.members.push(node)
      branch = child
    }
    branch.nodes.push(node)
  }
  return tree.children
}

function inspect(graph: Graph, only?: string) {
  const categories = new Map<string, Node[]>()
  const fixed = new Set<string>()
  const pending = new Set(graph.capabilityLayout?.busyNodeIds ?? [])
  const skippedGroupNames: string[] = []
  const seen = new Set<string>()
  const roots = new Map<string, Branch[]>()
  const { byNode: lockedMembers } = indexGroupLayoutLocks(graph.groups ?? [], graph.nodes)
  let lockedCount = 0, busyCount = 0
  for (const node of graph.nodes) {
    const key = category(node)
    if (only && key !== only) continue
    if (seen.has(node.id) || !Number.isFinite(node.position?.x) || !Number.isFinite(node.position?.y))
      throw new CanvasOperationRejected('节点标识重复或坐标无效，未调整画布。', 'layout_invalid')
    seen.add(node.id)
    if (!categories.has(key)) categories.set(key, [])
    categories.get(key)!.push(node)
    const reason = canvasLayoutProtection(node, pending) ?? (lockedMembers.has(node.id) ? 'locked' : undefined)
    if (reason === 'locked') lockedCount++
    if (reason === 'active') busyCount++
    if (reason) fixed.add(node.id)
  }
  for (const [key, nodes] of categories) {
    const list = hierarchy(nodes, (graph.groups ?? []).filter(g => category(g) === key))
    roots.set(key, list)
    for (const root of list) {
      if (!root.group || !root.members.some(n => fixed.has(n.id))) continue
      for (const n of root.members) fixed.add(n.id)
      skippedGroupNames.push(root.group.name || '未命名分组')
    }
  }
  return { roots, fixed, summary: {
    categoryCounts: Object.fromEntries([...categories].map(([key, nodes]) => [key, nodes.length])),
    lockedCount, busyCount, protectedCount: fixed.size, fixedGroupMemberCount: fixed.size - lockedCount - busyCount,
    skippedGroupNames, beforeOverlapCount: 0, overlapCount: 0, movedCount: 0, wrapCount: 0, cycleCount: 0,
  } }
}

export function getCanvasLayoutProtection(graph: Graph): ReadonlySet<string> {
  return inspect(graph).fixed
}

function mediaLane(node: Node) {
  const type = (node.result as { type?: string } | undefined)?.type ?? node.kind
  if (type === 'video') return 20
  if (type === 'audio') return node.meta?.audioTag === 'voice' ? 30 : node.meta?.audioTag === 'music' ? 31 : 32
  if (type === 'text' || type === 'shot' || type === 'output') return node.kind === 'shot' ? 41 : node.kind === 'output' ? 42 : 40
  if (node.meta?.visualTag === 'character' || node.kind === 'character') return 10
  if (node.meta?.visualTag === 'scene' || ['scene', 'panorama'].includes(node.kind)) return 11
  if (node.meta?.visualTag === 'prop') return 12
  if (node.kind === 'keyframe' || typeof node.shotIndex === 'number') return 13
  return 14
}

function sizeOf(node: Node, graph: Graph): Size {
  const size = graph.capabilityLayout?.sizes[node.id]
  if (size && validSize(size)) return size
  // Headless calls may have no renderer or older documents without dimensions.
  const estimated = storedFootprint({ ...node, size: validSize(node.size) ? node.size : undefined })
  return { width: estimated.width - GAP, height: estimated.height - GAP }
}

function tile(node: Node, order: number, size: Size): Block {
  const key = node.meta?.crewKey
  const item = node.meta?.crewItemId
  const unit = typeof item === 'string' && /^unit:unit-(\d+)$/u.exec(item)
  const result = node.result as { createdAt?: unknown } | undefined
  return {
    positions: new Map([[node.id, { x: 0, y: 0 }]]), ...size, order,
    work: typeof key === 'string' && key ? JSON.stringify([key, node.meta?.crewSceneId]) : undefined,
    shot: unit && key ? Number(unit[1]) : numeric(node.shotIndex),
    time: numeric(result?.createdAt ?? node.meta?.createdAt ?? node.meta?.importedAt),
    lane: mediaLane(node),
  }
}

function linksFor(graph: Graph) {
  const links: Relation[] = graph.edges.map(({ source, target }) => ({ source, target }))
  for (const node of graph.nodes) {
    const target = node.id
    const add = (source: unknown, round = false) => {
      if (typeof source === 'string' && source && source !== target) links.push({ source, target, round })
    }
    add(node.regeneratedFrom, true)
    add(node.derivedFrom)
    add(node.meta?.sourceNodeId)
    add(node.meta?.blockingBaseImageNodeId)
    const video = node.meta?.blockingForVideoNodeId
    if (typeof video === 'string' && video !== target) links.push({ source: target, target: video })
  }
  return links
}

function intersect(a: Rect, b: Rect, spacing = false) {
  const dx = spacing ? HORIZONTAL : 0, dy = spacing ? GAP : 0
  return a.x < b.x + b.width + dx && b.x < a.x + a.width + dx &&
    a.y < b.y + b.height + dy && b.y < a.y + a.height + dy
}

function frame(content: Rect, group?: Group): Rect {
  if (!group) return content
  return {
    x: content.x - GROUP_BOX_PADDING, y: content.y - GROUP_BOX_PADDING - GROUP_BOX_LABEL_HEIGHT,
    width: Math.max(group.collapsed ? COLLAPSED_GROUP_WIDTH : 0, content.width + GROUP_BOX_PADDING * 2),
    height: content.height + GROUP_BOX_PADDING * 2 + GROUP_BOX_LABEL_HEIGHT,
  }
}

// Measure both nodes and the frames that the UI draws around them. Parent/child
// containment is intentional, so only compare siblings at each level.
function inspectBoxes(roots: Branch[], positions: Map<string, Point>, sizes: Map<string, Size>, measureOnly = false) {
  let overlaps = 0
  function count(boxes: Rect[]) {
    if (measureOnly) return
    const sorted = boxes.slice().sort((a, b) => a.x - b.x)
    for (let i = 0; i < sorted.length; i++) {
      const a = sorted[i]
      for (let j = i + 1; j < sorted.length && sorted[j].x < a.x + a.width; j++) {
        if (intersect(a, sorted[j])) overlaps++
      }
    }
  }
  function bounds(branch: Branch): Rect {
    const boxes = branch.nodes.map(n => ({ ...positions.get(n.id)!, ...sizes.get(n.id)! }))
    for (const child of branch.children) boxes.push(bounds(child))
    count(boxes)
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity
    for (const n of branch.members) {
      const p = positions.get(n.id)!, size = sizes.get(n.id)!
      x = Math.min(x, p.x); y = Math.min(y, p.y)
      right = Math.max(right, p.x + size.width); bottom = Math.max(bottom, p.y + size.height)
    }
    const visible = branch.members.length > 1 ? branch.group : undefined
    return frame({ x, y, width: right - x, height: bottom - y }, visible)
  }
  const regions = roots.map(branch => ({ rect: bounds(branch), branch }))
  count(regions.map(r => r.rect))
  return { regions, overlaps }
}

// A dependency on a fixed group can constrain the available horizontal range.
// If no such range exists (two fixed ends too close), preserve the protected
// positions and favour a clear row below over covering either endpoint.
function findSpace(block: Size, y: number, occupied: Rect[], min: number, max: number, originX = ORIGIN): Point {
  const start = min <= max ? Math.max(min, Math.min(max, originX)) : originX
  const limit = Math.min(max, Math.max(start, originX + MAX_ROW - block.width))
  let x = start
  for (;;) {
    const box = { x, y, width: block.width, height: block.height }
    const obstacle = occupied.find(r => intersect(box, r, true))
    if (!obstacle) return { x, y }
    const next = obstacle.x + obstacle.width + HORIZONTAL
    if (next > x && next <= limit) x = next
    else {
      const nextRow = Math.max(y + GAP, obstacle.y + obstacle.height + GAP)
      if (!Number.isFinite(nextRow) || nextRow <= y) throw new CanvasOperationRejected('画布坐标超出范围，已保留原位置。', 'layout_invalid')
      y = nextRow
      x = start
    }
  }
}

/** Shared by automatic drafts, single-node gestures and rigid clipboard copies.
 * Inputs exclude the gap, just like measured Tidy footprints. */
export function findCanvasInsertionOrigin(anchor: Point, size: Size, occupied: Rect[], view?: Rect): Point {
  if (!view) return findSpace(size, anchor.y, occupied, -Infinity, Infinity, anchor.x)
  const footprint = { width: Math.ceil(size.width) + HORIZONTAL, height: Math.ceil(size.height) + GAP }
  const viewWidth = view.width + HORIZONTAL - GAP
  const start = visibleInsertionPosition(anchor, footprint,
    occupied.map(r => ({ ...r, width: r.width + HORIZONTAL, height: r.height + GAP })), { ...view, width: viewWidth })
  if (!occupied.some(rect => intersect({ ...start, ...size }, rect, true))) return start
  // The viewport is full. Restart from a stable origin and wrap onto new
  // rows instead of drifting offscreen from a least-overlap sample.
  const left = Math.max(view.x, Math.min(anchor.x, view.x + Math.max(0, viewWidth - footprint.width)))
  const top = Math.max(view.y, Math.min(anchor.y, view.y + Math.max(0, view.height - footprint.height)))
  const max = Math.max(left + size.width + HORIZONTAL, view.x + view.width - size.width)
  return findSpace(size, top, occupied, -Infinity, max, left)
}

/** Tidy only the new graph. Translate it as a unit per visible category, using
 * the old cards and group frames solely as obstacles, never as tidy targets. */
export function planCanvasInsertion(graph: Graph, newIds: ReadonlySet<string>, options: {
  anchor?: Point
  viewport?: (categoryId: string) => Rect | undefined
  /** Duplicating a selection preserves its internal arrangement. */
  preserveRelative?: boolean
  /** Local tidy keeps the first card, rather than the outer frame, anchored. */
  anchorToNodes?: boolean
} = {}) {
  // Fresh outputs may already be queued. They have no previous position to
  // protect. Existing members, including members of locked groups, stay put.
  const drafts = graph.nodes.filter(n => newIds.has(n.id)).map(n => ({ ...n, locked: false, status: 'idle', runs: undefined }))
  const categories = new Set(drafts.map(category))
  const nodes = graph.nodes.filter(n => categories.has(category(n)))
  const groups = graph.groups ?? []
  const sizes = new Map(nodes.map(n => [n.id, sizeOf(n, graph)]))
  const previous = new Map(nodes.map(n => [n.id, n.position]))
  const positions = options.preserveRelative ? new Map(drafts.map(n => [n.id, n.position])) : planCanvasLayout({
    nodes: drafts, groups: groups.map(g => ({ ...g, layoutLocked: false })),
    edges: graph.edges.filter(e => newIds.has(e.source) && newIds.has(e.target)),
    capabilityLayout: graph.capabilityLayout && { sizes: graph.capabilityLayout.sizes, busyNodeIds: [] },
  }).positions
  for (const key of categories) {
    const local = nodes.filter(n => category(n) === key)
    const frames = groups.filter(g => category(g) === key)
    const boxes = (fresh: boolean) => inspectBoxes(
      hierarchy(local.filter(n => newIds.has(n.id) === fresh), frames), fresh ? positions : previous, sizes, true,
    ).regions.map(region => region.rect)
    const occupied = boxes(false), incoming = boxes(true)
    const x = Math.min(...incoming.map(b => b.x)), y = Math.min(...incoming.map(b => b.y))
    const size = { width: Math.max(...incoming.map(b => b.x + Math.ceil(b.width))) - x,
      height: Math.max(...incoming.map(b => b.y + Math.ceil(b.height))) - y }
    let anchor = options.anchor ?? { x, y }
    if (options.anchorToNodes) {
      const members = local.filter(n => newIds.has(n.id))
      const align = (axis: keyof Point, edge: number) =>
        (options.anchor?.[axis] ?? Math.min(...members.map(n => n.position[axis])))
          - (Math.min(...members.map(n => positions.get(n.id)![axis])) - edge)
      anchor = { x: align('x', x), y: align('y', y) }
    }
    const origin = findCanvasInsertionOrigin(anchor, size, occupied, options.viewport?.(key))
    for (const node of local) {
      const p = positions.get(node.id)
      if (p) positions.set(node.id, { x: origin.x + (p.x - x), y: origin.y + (p.y - y) })
    }
  }
  return positions
}

/** Simulate the whole edit, verify coordinates, then return just positions. The
 * caller commits once against the same graph revision, including any repairs. */
export function planCanvasLayout(graph: Graph, options: Options = {}) {
  const { fixed, roots, summary } = inspect(graph, options.categoryId)
  const mode = options.mode ?? 'flow'
  const aspect = mode === 'type' && Number.isFinite(options.targetAspect) ? options.targetAspect! : 1.6
  const positions = new Map<string, Point>(), sizes = new Map<string, Size>()
  const tiles = new Map<string, Block>()
  for (const [i, node] of graph.nodes.entries()) {
    if (!roots.has(category(node))) continue
    const size = sizeOf(node, graph)
    sizes.set(node.id, size)
    positions.set(node.id, { ...node.position })
    tiles.set(node.id, tile(node, i, size))
  }
  const links = linksFor(graph)
  const byEndpoint = new Map<string, Relation[]>()
  for (const link of links) for (const id of [link.source, link.target]) {
    if (!byEndpoint.has(id)) byEndpoint.set(id, [])
    byEndpoint.get(id)!.push(link)
  }
  // Category views have separate visible graphs. A hidden actor should not
  // displace a shot when the assistant lays out every view in one transaction.
  // Keep the pre-existing global type grid for legacy category operations.
  const views = mode === 'flow' ? [...roots.values()].map(list => [list]) : [[...roots.values()]]
  for (const view of views) arrangeView(view)
  for (const node of graph.nodes) {
    const next = positions.get(node.id)
    if (!next) continue
    if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) throw new CanvasOperationRejected('画布尺寸异常，已保留原位置。', 'layout_invalid')
    if (next.x !== node.position.x || next.y !== node.position.y) summary.movedCount++
  }
  return { positions, summary }

  function arrangeView(view: Branch[][]) {
    const all = view.flat()
    const before = inspectBoxes(all, positions, sizes)
    summary.beforeOverlapCount += before.overlaps
    const occupied: Rect[] = before.regions.filter(r => fixed.has(r.branch.members[0].id)).map(r => r.rect)
    const placed = new Set(all.flatMap(b => b.members.filter(n => fixed.has(n.id)).map(n => n.id)))
    const arrange = (items: Block[]) => {
      const internal: Relation[] = []
      for (const item of items) for (const id of item.positions.keys()) {
        for (const link of byEndpoint.get(id) ?? []) {
          if (link.source === id) internal.push(link)
          if (mode === 'flow' && (placed.has(link.source) || placed.has(link.target))) item.work ??= 'anchor:' + id
        }
      }
      return arrangeBlocks(items, internal, mode, aspect, summary)
    }
    const build = (branch: Branch): Block => {
      const parts = branch.nodes.map(n => tiles.get(n.id)!)
      for (const child of branch.children) parts.push(build(child))
      if (!branch.group || branch.members.length < 2) return parts[0]
      // Leave room for child headers even when the parent is later expanded.
      const content = shelf(arrange(parts), 0, GAP + 48)
      const outer = frame({ ...content, x: 0, y: 0 }, branch.group)
      const result = combine([{ block: content, x: -outer.x, y: -outer.y }])
      result.width = outer.width
      result.height = outer.height
      return result
    }

    for (const list of view) {
      const movable = list.filter(b => !fixed.has(b.members[0].id))
      let y = ORIGIN
      for (const block of arrange(movable.map(build))) {
        let min = -Infinity, max = Infinity
        if (mode === 'flow') for (const [id, offset] of block.positions) {
          for (const { source, target, round } of byEndpoint.get(id) ?? []) {
            if (id === target && placed.has(source)) {
              const p = positions.get(source)!, size = sizes.get(source)!
              if (round) y = Math.max(y, p.y + size.height + GAP - offset.y)
              else min = Math.max(min, p.x + size.width + HORIZONTAL - offset.x)
            } else if (id === source && placed.has(target) && !round) {
              max = Math.min(max, positions.get(target)!.x - HORIZONTAL - sizes.get(id)!.width - offset.x)
            }
          }
        }
        const origin = findSpace(block, y, occupied, min, max)
        for (const [id, point] of block.positions) {
          positions.set(id, { x: origin.x + point.x, y: origin.y + point.y })
          placed.add(id)
        }
        occupied.push({ ...origin, width: block.width, height: block.height })
        y = origin.y + block.height + GAP + 64
      }
    }

    const after = inspectBoxes(all, positions, sizes)
    if (after.overlaps) {
      // Never move a locked/busy group to fix a pre-existing collision. Retry
      // movable frames as units and check the final result before the commit.
      const stationary = (region: Region) => fixed.has(region.branch.members[0].id)
      const obstacles = after.regions.filter(stationary).map(r => r.rect)
      for (const { branch, rect } of after.regions) {
        if (fixed.has(branch.members[0].id)) continue
        for (const other of obstacles.slice().sort((a, b) => a.y - b.y)) {
          if (!intersect(rect, other)) continue
          const dy = other.y + other.height + GAP - rect.y
          for (const n of branch.members) positions.get(n.id)!.y += dy
          rect.y += dy
        }
        obstacles.push(rect)
      }
      const final = inspectBoxes(all, positions, sizes)
      const frozen = inspectBoxes(all.filter(b => fixed.has(b.members[0].id)), positions, sizes)
      if (final.overlaps > frozen.overlaps) throw new CanvasOperationRejected('仍有分组或节点重叠，已保留原位置。请先核对分组。', 'layout_invalid')
      summary.overlapCount += final.overlaps
    }
  }
}
