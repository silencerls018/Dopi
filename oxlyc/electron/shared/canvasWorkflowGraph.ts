import { CANVAS_COLUMN_GAP as HORIZONTAL, NODE_RENDER_SAFETY as GAP, packCanvasRows } from './canvasInsertionGeometry'

export type Point = { x: number; y: number }
export type Block = {
  positions: Map<string, Point>
  width: number
  height: number
  order: number
  shot: number
  time: number
  lane: number
  work?: string
}
export type Relation = { source: string; target: string; round?: boolean }
export type LayoutStats = { wrapCount: number; cycleCount: number }
type Placement = Point & { block: Block }
type Arc = { from: Block; to: Block; round: boolean }

const SECTION = GAP + 64
export const MAX_ROW = 4800
const compare = (a: Block, b: Block) => a.shot - b.shot || a.time - b.time || a.order - b.order

/** A block is temporary geometry only. It never creates a group in the project. */
export function combine(rows: Placement[]): Block {
  const positions = new Map<string, Point>()
  let width = 0, height = 0
  let first = rows[0].block
  let work: string | undefined
  for (const { block, x, y } of rows) {
    width = Math.max(width, x + block.width)
    height = Math.max(height, y + block.height)
    if (compare(block, first) < 0) first = block
    work ??= block.work
    for (const [id, p] of block.positions) positions.set(id, { x: p.x + x, y: p.y + y })
  }
  return { ...first, positions, work, width, height }
}

export function shelf(items: Block[], width: number, gap = GAP): Block {
  const horizontal = Math.max(HORIZONTAL, gap)
  const { placements } = packCanvasRows(items, width + horizontal, Infinity,
    b => ({ width: b.width + horizontal, height: b.height + gap }))
  return combine(placements.map(({ item: block, x, y }) => ({ block, x, y })))
}

function gridWidth(items: Block[], aspect: number) {
  const area = items.reduce((sum, b) => sum + (b.width + HORIZONTAL) * (b.height + GAP), 0)
  // An area estimate alone stacks even a pair of wide previews or audio strips.
  const pair = items.length > 1 ? items[0].width + HORIZONTAL + items[1].width : 0
  return Math.min(MAX_ROW, Math.max(pair, Math.sqrt(area * Math.min(4, Math.max(0.8, aspect))) - HORIZONTAL))
}

// Group only by explicit connections. Similar titles can belong to unrelated scenes.
function families(items: Block[], arcs: Arc[]): Block[][] {
  const neighbours = new Map(items.map(b => [b, [] as Block[]]))
  for (const { from, to } of arcs) {
    neighbours.get(from)!.push(to)
    neighbours.get(to)!.push(from)
  }
  const seen = new Set<Block>()
  const result: Block[][] = []
  for (const block of items) {
    if (seen.has(block)) continue
    const group = [block]
    seen.add(block)
    for (const b of group) for (const follower of neighbours.get(b)!) {
      if (!seen.has(follower)) { group.push(follower); seen.add(follower) }
    }
    result.push(group)
  }
  return result
}

type ColumnItem = {
  blocks: Block[]; inputs: { item: ColumnItem; round: boolean }[]
  rank: number; row: number
}

/** Iterative SCC traversal avoids stack overflow on large imported chains.
 * Each cycle occupies one column. The returned components are in dependency order. */
function components(blocks: Block[], arcs: Arc[]): ColumnItem[] {
  const incoming = new Map(blocks.map(b => [b, [] as Block[]]))
  const outgoing = new Map(blocks.map(b => [b, [] as Block[]]))
  for (const { from, to } of arcs) {
    outgoing.get(from)!.push(to)
    incoming.get(to)!.push(from)
  }
  const seen = new Set<Block>(), finish: Block[] = []
  for (const start of blocks) {
    if (seen.has(start)) continue
    seen.add(start)
    const stack = [{ block: start, next: 0 }]
    while (stack.length) {
      const top = stack[stack.length - 1]
      const next = outgoing.get(top.block)![top.next++]
      if (!next) { finish.push(top.block); stack.pop() }
      else if (!seen.has(next)) { seen.add(next); stack.push({ block: next, next: 0 }) }
    }
  }
  const index = new Map<Block, ColumnItem>(), order: ColumnItem[] = []
  for (const start of finish.reverse()) {
    if (index.has(start)) continue
    const item: ColumnItem = { blocks: [start], inputs: [], rank: 0, row: 0 }
    index.set(start, item)
    for (const b of item.blocks) for (const next of incoming.get(b)!) {
      if (!index.has(next)) { index.set(next, item); item.blocks.push(next) }
    }
    item.blocks.sort(compare)
    order.push(item)
  }
  for (const arc of arcs) {
    const from = index.get(arc.from)!, to = index.get(arc.to)!
    if (from !== to) to.inputs.push({ item: from, round: arc.round })
  }
  return order
}

function offsets(sizes: number[], gap: number) {
  let start = 0
  return sizes.map(size => { const result = start; start += size + gap; return result })
}

/** Compact parallel alternatives with identical inputs and outputs. When a
 * keyframe has its own terminal video, keep the pair together in one cell. */
function packSiblings(blocks: Block[], arcs: Arc[]) {
  if (blocks.length < 5) return { blocks, arcs }
  const index = new Map(blocks.map((b, i) => [b, i]))
  const inputs = new Map(blocks.map(b => [b, new Set<Block>()]))
  const outputs = new Map(blocks.map(b => [b, new Set<Block>()]))
  const rounds = new Set<Block>()
  for (const { from, to, round } of arcs) {
    if (round) { rounds.add(from); rounds.add(to) }
    outputs.get(from)!.add(to)
    inputs.get(to)!.add(from)
  }
  const signature = (items: Set<Block>) => [...items].map(b => index.get(b)!).sort((a, b) => a - b).join(',')
  const pairs = new Map<Block, Block>()
  const sets = new Map<string, Block[]>()
  for (const block of blocks) {
    if (rounds.has(block)) continue
    const targets = outputs.get(block)!
    const only = targets.size === 1 ? [...targets][0] : undefined
    const paired = only && inputs.get(only)!.size === 1 && !outputs.get(only)!.size && !rounds.has(only)
    if (paired) pairs.set(block, only)
    const key = [block.lane, signature(inputs.get(block)!), paired ? 'pair' + only.lane : signature(targets)].join(':')
    if (!sets.has(key)) sets.set(key, [])
    sets.get(key)!.push(block)
  }
  const owner = new Map<Block, Block>()
  for (const siblings of sets.values()) {
    if (siblings.length < 4) continue
    const cells = siblings.sort(compare).map(b => {
      const tail = pairs.get(b)
      return tail ? combine([{ block: b, x: 0, y: 0 }, { block: tail, x: b.width + HORIZONTAL, y: 0 }]) : b
    })
    const batch = shelf(cells, gridWidth(cells, 1.6))
    for (const b of siblings) {
      owner.set(b, batch)
      const tail = pairs.get(b)
      if (tail) owner.set(tail, batch)
    }
  }
  if (!owner.size) return { blocks, arcs }
  const packed = (b: Block) => owner.get(b) ?? b
  return { blocks: [...new Set(blocks.map(packed))],
    arcs: arcs.map(({ from, to, round }) => ({ from: packed(from), to: packed(to), round })).filter(a => a.from !== a.to) }
}

/** Give a simple chain one row. Fan-outs take available rows below their source,
 * fan-ins share the first input's row, and re-runs start a new row at the same step. */
function chain(blocks: Block[], arcs: Arc[], stats: LayoutStats): Block {
  const columns: ColumnItem[][] = []
  for (const item of components(blocks, arcs)) {
    if (item.blocks.length > 1) stats.cycleCount++
    for (const { item: parent, round } of item.inputs) {
      item.rank = Math.max(item.rank, parent.rank + (round ? 0 : 1))
    }
    ;(columns[item.rank] ??= []).push(item)
  }
  const widths: number[] = [], heights: number[] = []
  const slots = new Map<Block, { rank: number; row: number }>()
  for (const [rank, column] of columns.entries()) {
    const preferred = new Map<ColumnItem, number>()
    for (const item of column) {
      let row = Infinity
      for (const input of item.inputs) if (input.item.rank < rank) row = Math.min(row, input.item.row)
      preferred.set(item, Number.isFinite(row) ? row : 0)
    }
    // Stable ordering for siblings, including when the stored node array is reversed.
    const depth = new Map<ColumnItem, number>()
    for (const item of column) {
      let step = 0
      for (const p of item.inputs) if (p.item.rank === rank) step = Math.max(step, (depth.get(p.item) ?? 0) + 1)
      depth.set(item, step)
    }
    column.sort((a, b) => depth.get(a)! - depth.get(b)! || preferred.get(a)! - preferred.get(b)! || compare(a.blocks[0], b.blocks[0]))
    let next = 0
    for (const item of column) {
      let row = Math.max(next, preferred.get(item)!)
      for (const p of item.inputs) if (p.round) row = Math.max(row, p.item.row + p.item.blocks.length)
      item.row = row
      for (const block of item.blocks) {
        slots.set(block, { rank, row })
        widths[rank] = Math.max(widths[rank] || 0, block.width)
        heights[row] = Math.max(heights[row] || 0, block.height)
        row++
      }
      next = row
    }
  }
  const y = offsets(heights, GAP)
  const left: number[] = [], top: number[] = []
  let start = 0, x = 0, bottom = 0
  for (const [rank, width] of widths.entries()) {
    if (rank > start && (x + width > MAX_ROW || rank - start >= 10)) {
      stats.wrapCount++
      start = rank
      x = 0
      bottom += heights.reduce((sum, height) => sum + height + GAP, 0) + GAP
    }
    left.push(x)
    top.push(bottom)
    x += width + HORIZONTAL
  }
  return combine(blocks.map(block => {
    const { rank, row } = slots.get(block)!
    return { block, x: left[rank], y: top[rank] + y[row] }
  }))
}

function lanes(items: Block[], aspect: number, arcs: Arc[]) {
  const width = gridWidth(items, aspect)
  const groups = new Map<number, Block[]>()
  const siblings = families(items, arcs.filter(a => a.round && a.from.lane === a.to.lane))
  for (const family of siblings) family.sort(compare)
  for (const family of siblings.sort((a, b) => compare(a[0], b[0]))) {
    const lane = family[0].lane
    if (!groups.has(lane)) groups.set(lane, [])
    for (const block of family) groups.get(lane)!.push(block)
  }
  return [...groups.keys()].sort((a, b) => a - b).map(lane => shelf(groups.get(lane)!, width))
}

/** Collapse nested groups at the boundary, keeping inter-group links directional.
 * Each independent production gets a separate block. Loose files stay below. */
export function arrangeBlocks(items: Block[], relations: Relation[], mode: 'flow' | 'type', aspect: number, stats: LayoutStats) {
  const owners = new Map<string, Block>()
  for (const block of items) for (const id of block.positions.keys()) owners.set(id, block)
  const arcs: Arc[] = []
  for (const link of relations) {
    const from = owners.get(link.source), to = owners.get(link.target)
    if (from && to && from !== to) arcs.push({ from, to, round: !!link.round })
  }
  if (mode === 'type') return lanes(items, aspect, arcs)
  const links = new Map<Block, Arc[]>()
  for (const arc of arcs) {
    if (!links.has(arc.from)) links.set(arc.from, [])
    links.get(arc.from)!.push(arc)
  }
  const productions: Block[] = [], loose: Block[] = []
  for (const group of families(items, arcs)) {
    if (group.length === 1) {
      const block = group[0]
      if (block.positions.size > 1 || block.work) productions.push(block)
      else loose.push(block)
    } else {
      const packed = packSiblings(group, group.flatMap(b => links.get(b) ?? []))
      productions.push(chain(packed.blocks, packed.arcs, stats))
    }
  }
  const byWork = new Map<string | Block, Block[]>()
  for (const item of productions.sort(compare)) {
    const key = item.work || item
    if (!byWork.has(key)) byWork.set(key, [])
    byWork.get(key)!.push(item)
  }
  // Consecutive short chains can share the available width. Keep a wider
  // break between works than between successive steps of one production.
  const result: Block[] = []
  let line: Block[] = [], width = 0
  const flush = () => {
    if (line.length) result.push(line.length === 1 ? line[0] : shelf(line, MAX_ROW, SECTION * 2))
    line = []
    width = 0
  }
  for (const rows of byWork.values()) {
    const item = rows.length > 1 ? shelf(rows, MAX_ROW, SECTION) : rows[0]
    if (item.work?.startsWith('anchor:')) {
      flush()
      result.push(item)
      continue
    }
    if (width + item.width > MAX_ROW) flush()
    line.push(item)
    width += item.width + SECTION * 2
  }
  flush()
  if (loose.length) result.push(...lanes(loose, aspect, []))
  return result
}
