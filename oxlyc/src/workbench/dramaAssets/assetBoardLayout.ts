import type { DramaAssetCategory } from './model'
import type { Point } from './librarySession'

export const reportNodeId = 'report:master'
const gap = 16

type Section = { category: DramaAssetCategory; ids: string[] }
type Heading = Point & { category: DramaAssetCategory; count: number; width: number }
type Rect = { left: number; right: number; top: number; bottom: number }

function availableTop(x: number, top: number, width: number, height: number, pinned: Rect[]) {
  let y = top
  for (const rect of pinned) {
    if (x >= rect.right + gap || x + width + gap <= rect.left) continue
    if (y + height + gap <= rect.top) break
    if (y < rect.bottom + gap) y = rect.bottom + gap
  }
  return y
}

export function layoutAssetBoard(
  ids: readonly string[],
  viewportWidth: number,
  heights: ReadonlyMap<string, number>,
  saved: Readonly<Record<string, Point>>,
  sections?: Section[],
) {
  const padding = viewportWidth < 540 ? 12 : 24
  const available = Math.max(1, viewportWidth - padding * 2)
  const groups = sections?.filter(section => section.ids.length > 0)
  const lanes = groups && groups.length > 1 && (available - gap * (groups.length - 1)) / groups.length >= 212
    ? groups.length : 1
  const sectionWidth = Math.floor((available - gap * (lanes - 1)) / lanes)
  const columns = Math.max(1, Math.floor((sectionWidth + gap) / (244 + gap)))
  const cardWidth = Math.max(1, Math.floor((sectionWidth - gap * (columns - 1)) / columns))
  // Reserve a full-width report only on an automatic board. A manual board can have assets placed beside it.
  const wideReport = !!groups && !ids.some(id => saved[id])
  const nodeWidth = (id: string) => wideReport && id === reportNodeId ? available : cardWidth
  const heightOf = (id: string) => heights.get(id) || (id === reportNodeId ? (groups ? 66 : 152) : 190)
  const positions = new Map<string, Point>()
  const headings: Heading[] = []
  const pinned: Rect[] = []

  for (const id of ids) {
    const point = saved[id]
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) continue
    positions.set(id, point)
    pinned.push({ left: point.x, top: point.y, right: point.x + nodeWidth(id), bottom: point.y + heightOf(id) })
  }
  pinned.sort((a, b) => a.top - b.top)

  function placeCards(items: readonly string[], left: number, top: number) {
    const nextTop = Array<number>(columns).fill(top)
    let prior = { x: left, y: top }
    for (const id of items) {
      if (positions.has(id)) continue
      let best = { x: left, y: Infinity }
      let bestColumn = 0
      for (let column = 0; column < columns; column++) {
        const x = left + column * (cardWidth + gap)
        const start = Math.max(nextTop[column], prior.y)
        const y = availableTop(x, start === prior.y && x < prior.x ? start + gap : start, cardWidth, heightOf(id), pinned)
        if (y < best.y) {
          best = { x, y }
          bestColumn = column
        }
      }
      positions.set(id, best)
      nextTop[bestColumn] = best.y + heightOf(id) + gap
      prior = best
    }
    return Math.max(...nextTop)
  }

  let top = 20
  if (groups) {
    if (ids.includes(reportNodeId) && !positions.has(reportNodeId)) {
      const y = availableTop(padding, top, nodeWidth(reportNodeId), heightOf(reportNodeId), pinned)
      positions.set(reportNodeId, { x: padding, y })
      top = y + heightOf(reportNodeId) + gap
    }
    for (const [index, group] of groups.entries()) {
      const left = padding + (lanes === 1 ? 0 : index * (sectionWidth + gap))
      const y = availableTop(left, top, sectionWidth, 32, pinned)
      headings.push({ category: group.category, count: group.ids.length, x: left, y, width: sectionWidth })
      const bottom = placeCards(group.ids, left, y + 42)
      if (lanes === 1) top = bottom + 12
    }
  } else placeCards(ids, padding, top)

  let width = viewportWidth
  let height = 0
  for (const heading of headings) height = Math.max(height, heading.y + 52)
  for (const [id, point] of positions) {
    width = Math.max(width, point.x + nodeWidth(id) + padding)
    height = Math.max(height, point.y + heightOf(id) + 20)
  }
  return { positions, cardWidth, nodeWidth, width, height, headings }
}

/** A drop can displace automatically arranged cards. Keep previously pinned cards accessible. */
export function clearPinnedCards(
  id: string, drop: Point, width: number, height: number,
  positions: ReadonlyMap<string, Point>, heights: ReadonlyMap<string, number>, saved: Readonly<Record<string, Point>>,
  nodeWidth: (id: string) => number = () => width,
): Point {
  const occupied = [...positions].flatMap(([otherId, point]) => {
    if (id === otherId || !saved[otherId]) return []
    return [{ left: point.x - width, right: point.x + nodeWidth(otherId), top: point.y - height,
      bottom: point.y + (heights.get(otherId) || (otherId === reportNodeId ? 152 : 190)) }]
  })
  const crosses = (point: Point) => occupied.some(rect => point.x > rect.left && point.x < rect.right
    && point.y > rect.top && point.y < rect.bottom)
  if (!crosses(drop)) return drop
  const candidates = occupied.flatMap(rect => [
    { x: rect.left - gap, y: drop.y }, { x: rect.right + gap, y: drop.y },
    { x: drop.x, y: rect.top - gap }, { x: drop.x, y: rect.bottom + gap },
  ]).filter(point => point.x >= 0 && point.y >= 0 && !crosses(point))
  return candidates.reduce((best, point) =>
    Math.hypot(point.x - drop.x, point.y - drop.y) < Math.hypot(best.x - drop.x, best.y - drop.y) ? point : best,
    candidates[0])
}
