import type { projectCharacterGraph } from './characterGraph'

export type GraphPoint = { x: number; y: number }
export const graphLabel = (name: string) => [...name].length > 14 ? [...name].slice(0, 13).join('') + '…' : name
const labelWidth = (name: string) => 28 + [...graphLabel(name)].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 13 : 8), 0)
const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n))

/** Deterministic spring layout. Nearby labels repel using spatial buckets. Idle views use no animation loop. */
export function layoutCharacters(graph: ReturnType<typeof projectCharacterGraph>, pins: Map<string, GraphPoint>) {
  const width = Math.max(650, Math.ceil(Math.sqrt(graph.roles.length) * 168))
  const height = Math.max(340, Math.ceil(width * 0.66))
  const sorted = [...graph.roles].sort((a, b) => a.key.localeCompare(b.key))
  const nodes = sorted.map((role, index) => {
    const radius = Math.sqrt((index + 0.5) / sorted.length) * 0.42
    const phi = index * 2.399963
    const pin = pins.get(role.key)
    return { key: role.key, x: pin?.x ?? width * (0.5 + radius * Math.cos(phi)),
      y: pin?.y ?? height * (0.5 + radius * Math.sin(phi)), w: labelWidth(role.name), vx: 0, vy: 0, fixed: !!pin }
  })
  const index = new Map(nodes.map((node, i) => [node.key, i]))
  const links = graph.edges.flatMap(edge => {
    const a = index.get(edge.from), b = index.get(edge.to)
    return a === undefined || b === undefined ? [] : [[a, b]]
  })
  for (let step = 0; step < 95; step++) {
    const grid = new Map<string, number[]>()
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i]
      const col = Math.floor(a.x / 200), row = Math.floor(a.y / 200)
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
        for (const j of grid.get((col + dx) + ',' + (row + dy)) || []) {
          const b = nodes[j]
          const x = a.x - b.x || 0.01, y = a.y - b.y || 0.01
          const gap = Math.hypot(x, y)
          const overlapX = (a.w + b.w) / 2 + 13 - Math.abs(x)
          const overlapY = 45 - Math.abs(y)
          if (overlapX > 0 && overlapY > 0) {
            if (overlapX < overlapY) {
              const push = Math.sign(x) * overlapX * 0.3
              a.vx += push; b.vx -= push
            } else {
              const push = Math.sign(y) * overlapY * 0.3
              a.vy += push; b.vy -= push
            }
          }
          const repel = 6500 / Math.max(24, gap) ** 2
          a.vx += x / gap * repel; b.vx -= x / gap * repel
          a.vy += y / gap * repel; b.vy -= y / gap * repel
        }
      }
      const cell = col + ',' + row
      const bucket = grid.get(cell) || []
      bucket.push(i)
      grid.set(cell, bucket)
    }
    for (const [i, j] of links) {
      const a = nodes[i], b = nodes[j], dx = a.x - b.x, dy = a.y - b.y
      const d = Math.max(1, Math.hypot(dx, dy))
      const spring = (d - 110 - (a.w + b.w) / 3) * 0.022
      a.vx -= dx / d * spring; b.vx += dx / d * spring
      a.vy -= dy / d * spring; b.vy += dy / d * spring
    }
    for (const node of nodes) {
      if (!node.fixed) {
        node.vx = (node.vx + (width / 2 - node.x) * 0.004) * 0.75
        node.vy = (node.vy + (height / 2 - node.y) * 0.004) * 0.75
        node.x += clamp(node.vx, -14, 14)
        node.y += clamp(node.vy, -14, 14)
      }
      node.x = clamp(node.x, node.w / 2 + 6, width - node.w / 2 - 6)
      node.y = clamp(node.y, 23, height - 23)
    }
  }
  return { width, height, points: new Map(nodes.map(node => [node.key, node])) }
}
