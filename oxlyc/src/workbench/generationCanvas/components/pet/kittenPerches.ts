import { resolveCanvasEdgePreviewGeometry } from '../canvasDragPreview'
import { filmOffset, filmTimes } from '../cinematicPlasma'
import { buildFlowTrack, pointAlongFlow } from '../connectionFlow'
import { isDecoratedStyle } from '../connectionThemes'
import { petLanding, type PetPoint, type PetRect } from './petPaths'
import { measureGarden, type Garden } from './petStage'

export type KittenNode = PetPoint & {
  id: string
  element: HTMLElement
  rect: PetRect
  slide?: PetPoint & { bottom: number }
}
export type KittenWire = PetPoint & { id: string; element: SVGPathElement; angle: number; follow?: () => PetPoint }

// Optical size relative to the centre of the paws. The loaf pose lets its
// front pads hang below the edge, while a standing kitten needs more height.
const halfWidth = 33, standing = 48, resting = 37, pads = 6, gap = 4
const extras = [
  '[data-canvas-pet]', '[data-puppy]', '[data-pet-garden]', '[data-pet-mail]', '[data-pet-choices]',
  '[data-puppy-chain]', '.pet-actions', '.pet-aside', '.pet-script-star',
  '.canvas-node-sticker', '.generation-canvas-v2__edge-control', '[data-shot-blocking-entry]',
  '.generation-canvas-v2__selection-toolbar', '.completion-star',
].join(',')
const busy = [
  ':hover', ':focus-within', '[data-selected="true"]', '[data-status="error"]', '[data-status="recoverable"]',
  '[data-status="running"]', '[data-status="queued"]',
].join(',')
const visible = (el: Element) => el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) !== false

function obstacles(host: HTMLElement, field: Garden) {
  const { raw, viewport, scale } = field
  const blocks = raw.slice()
  // The agent/model picker can be portalled out of the garden.
  const popups = host.ownerDocument?.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"]') ?? []
  for (const el of [...host.querySelectorAll(extras), ...popups]) {
    const box = el.getBoundingClientRect()
    if (!box.width || !box.height || box.right <= viewport.left || box.left >= viewport.right ||
      box.bottom <= viewport.top || box.top >= viewport.bottom || !visible(el)) continue
    blocks.push({
      left: (box.left - viewport.left) / scale, top: (box.top - viewport.top) / scale,
      right: (box.right - viewport.left) / scale, bottom: (box.bottom - viewport.top) / scale,
    })
  }
  return blocks.sort((a, b) => a.left - b.left)
}

// Choose from the actual open intervals, even if a title or floating editor
// covers the middle of the rim. For a slide the whole vertical strip must fit.
function freeX(blocks: PetRect[], card: PetRect, area: PetRect, half: number, random: () => number) {
  const { top, bottom, right } = area
  let start = area.left
  if (start > right) return
  const gaps: [number, number][] = []
  for (const block of blocks) {
    if (block.left - half > right) break
    if (block === card || block.top >= bottom || block.bottom <= top) continue
    if (block.left - half > start) gaps.push([start, block.left - half])
    start = Math.max(start, block.right + half)
    if (start > right) break
  }
  if (start <= right) gaps.push([start, right])
  let offset = gaps.reduce((sum, [a, b]) => sum + b - a, 0) * random()
  for (const [a, b] of gaps) {
    if (offset <= b - a) return a + offset
    offset -= b - a
  }
}

function nodePerches(field: Garden, blocks: PetRect[], scale: number, random: () => number) {
  const nodes: KittenNode[] = []
  const half = halfWidth * scale + gap
  for (const rect of field.nodes) {
    if (nodes.length >= 64) break
    const element = rect.element
    const id = element?.dataset.nodeId
    const y = rect.top
    const rim = {
      left: Math.max(0, rect.left) + half, right: Math.min(field.width, rect.right) - half,
      top: y - standing * scale - gap, bottom: y + pads * scale + gap,
    }
    if (!id || !element || rim.left > rim.right || rim.top < 0 || rim.bottom > field.height ||
      rect.bottom - y < 24 * scale || element.matches(busy) || !visible(element)) continue
    const bottom = rect.bottom + 44 * scale
    const claw = bottom <= field.height && rect.bottom - y >= 62 * scale
      ? freeX(blocks, rect, { ...rim, bottom }, half, random) : undefined
    const x = claw ?? freeX(blocks, rect, rim, half, random)
    if (x === undefined) continue
    nodes.push({ x, y, id, rect, element, slide: claw === undefined ? undefined : { x, y, bottom: rect.bottom } })
  }
  return nodes
}

function wirePerches(host: HTMLElement, field: Garden, blocks: PetRect[], scale: number) {
  const wires: KittenWire[] = []
  const svg = host.querySelector<SVGSVGElement>('.generation-canvas-v2__edges')
  if (!svg || svg.closest('[data-edges-hidden="true"]') || !visible(svg)) return wires
  const matrix = svg.getScreenCTM()
  if (!matrix) return wires
  const zoom = Math.hypot(matrix.a, matrix.b) / field.scale
  const local = ({ x, y }: PetPoint) => ({
    x: (x * matrix.a + y * matrix.c + matrix.e - field.viewport.left) / field.scale,
    y: (x * matrix.b + y * matrix.d + matrix.f - field.viewport.top) / field.scale,
  })
  const art = svg.dataset.rasterReady === 'true' && svg.dataset.connectionStyle
  const raster = art === 'plasmaFilm' && host.querySelector<HTMLCanvasElement>('canvas[data-connection-style="plasmaFilm"]')
  let inspected = 0
  for (const edge of svg.querySelectorAll<SVGGElement>('.generation-canvas-v2__edge[data-edge-id]')) {
    if (wires.length >= 32 || inspected++ >= 120) break
    const data = edge.dataset, id = data.edgeId
    // Lightweight/read-only edges have no hit lane. Both renderers share
    // these endpoint bounds and the raster's curve, including floral bends.
    const element = edge.querySelector<SVGPathElement>('.generation-canvas-v2__edge-hit') ??
      edge.querySelector<SVGPathElement>('.generation-canvas-v2__edge-path')
    if (!id || !element) continue
    const box = (prefix: string) => ({
      x: Number(data[prefix + 'X']), y: Number(data[prefix + 'Y']),
      width: Number(data[prefix + 'Width']), height: Number(data[prefix + 'Height']),
    })
    const curve = resolveCanvasEdgePreviewGeometry(box('source'), box('target'))
    if (!Number.isFinite(curve.startX + curve.endX + curve.startY + curve.endY)) continue
    const active = !!data.active, incident = !!data.incident
    const track = buildFlowTrack({ id, curve, active, incident }, art && isDecoratedStyle(art) ? art : undefined)
    if (track.length * zoom < 2 * halfWidth * scale) continue
    const weight = active ? 1.32 : incident ? 1.12 : 1
    const length = track.length * zoom / weight
    // The film strand can drift either side of the hit lane. Reserve its
    // entire excursion before allowing an actor to follow the moving arc.
    const drift = raster ? 11 * Math.min(1, length / 145) * weight : 0
    for (const t of [.5, .32, .68, .17, .83, .07, .93]) {
      const { x, y } = local(pointAlongFlow(track, track.length * t))
      const q = local(pointAlongFlow(track, track.length * t + .5))
      const rad = Math.atan2(q.y - y, q.x - x)
      const angle = (rad * 180 / Math.PI + 270) % 180 - 90
      if (Math.abs(angle) > 33) continue
      const tilt = Math.abs(Math.sin(rad))
      const half = (halfWidth + resting * tilt) * scale + gap + drift * tilt
      const top = y - (resting + halfWidth * tilt) * scale - gap - drift
      const bottom = y + (pads + halfWidth * tilt) * scale + gap + drift
      if (x < half || x + half > field.width || top < 0 || bottom > field.height) continue
      if (blocks.some(b => b.left < x + half && b.right > x - half && b.top < bottom && b.bottom > top)) continue
      const follow = raster ? () => {
        const shift = weight * filmOffset(length, track.phase, t, filmTimes.get(raster))
        return { x: x - Math.sin(rad) * shift, y: y + Math.cos(rad) * shift }
      } : undefined
      wires.push({ id, element, angle, follow, ...(follow?.() ?? { x, y }) })
      break
    }
  }
  return wires
}

/** A single snapshot in local CSS pixels at the centre of the paws.
 * Calling land again reuses this geometry without touching the DOM. */
export function kittenPerches(host: HTMLElement, scale = 1, random = Math.random) {
  const field = measureGarden(host)
  const { width, height } = field
  const blocks = obstacles(host, field)
  const half = halfWidth * scale + gap, above = standing * scale + gap, below = pads * scale + gap
  const bounds = { left: half, right: width - half, top: above, bottom: height - below }
  const padded = blocks.map(b => ({
    left: b.left - half, right: b.right + half, top: b.top - below, bottom: b.bottom + above,
  }))
  const land = (desired: PetPoint) => petLanding(bounds, padded, desired)
  const nodes = nodePerches(field, blocks, scale, random)
  const wires = wirePerches(host, field, blocks, scale)
  return { width, height, nodes, wires, floor: land({ x: random() * width, y: random() * height }), land }
}
