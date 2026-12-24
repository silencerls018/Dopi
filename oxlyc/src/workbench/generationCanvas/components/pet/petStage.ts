import { petLanding, type PetPoint, type PetRect } from './petPaths'

export const PET_SIZE = 98
export const petPanels = '[data-pet-chat], [data-pet-reply]'
const obstacles = [
  '.generation-canvas-v2-node[data-node-id]', '[data-canvas-node-title]', '[data-inline-composer]',
  '[data-node-floating-toolbar]', '.node-inline-composer__tools', '.node-inline-composer__run-controls',
  '.node-inline-composer__array-row', '.node-inline-composer__references', '[data-inline-expand]',
  '.generation-canvas-v2-node__composer', '.generation-canvas-v2__group-box-label',
  '.generation-canvas-v2__navigation-stack', '.generation-canvas-v2__background-controls',
  '.generation-canvas-v2__zoom-bar', '.canvas-scene-switcher', '.canvas-category-strip', '.canvas-category-manager',
  '.generation-canvas-empty-state', '.generation-canvas-v2__minimap', '[data-canvas-pointer-lock="true"]:not(.canvas-category-navigation)',
  '[data-expanded-node-prompt]', '.generation-canvas-v2__context-node-menu', petPanels,
].join(',')

export const moving = '[data-dragging="true"], [data-panning], [data-viewport-moving="true"], [data-connecting="true"], [data-space-pan]'

export const distance = (p: PetPoint, q: PetPoint) => Math.hypot(p.x - q.x, p.y - q.y)
export const at = ({ x, y }: PetPoint) => `translate3d(${x}px, ${y}px, 0)`

/** The overlay is a sibling of the zoomed stage. Read screen rectangles only
 * when the layout changes or before a stride, never on animation frames. */
export function measureGarden(host: HTMLElement, requestedSize = PET_SIZE) {
  const viewport = host.getBoundingClientRect()
  const width = host.clientWidth, height = host.clientHeight
  const scale = width && viewport.width ? viewport.width / width : 1
  const raw: PetRect[] = []
  const nodes: (PetRect & { element?: HTMLElement })[] = []
  for (const el of host.querySelectorAll<HTMLElement>(obstacles)) {
    // The conversation stays put as the pet walks away. Count its outer
    // rectangle once, even when the controls inside it also lock the pointer.
    const panel = el.closest(petPanels)
    if ((panel ? panel !== el : el.closest('[data-pet-layer]')) || el.closest('[data-pet-choices]')) continue
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height || r.right <= viewport.left || r.left >= viewport.right ||
      r.bottom <= viewport.top || r.top >= viewport.bottom) continue
    const rect = {
      left: (r.left - viewport.left) / scale, top: (r.top - viewport.top) / scale,
      right: (r.right - viewport.left) / scale, bottom: (r.bottom - viewport.top) / scale,
    }
    raw.push(rect)
    if (el.matches('.generation-canvas-v2-node[data-node-id]')) nodes.push(Object.assign(rect, { element: el }))
  }
  // Keep all distances in stage pixels. Only Ranran's footprint changes.
  // Reuse this obstacle snapshot when the requested size doesn't fit.
  const layout = (size: number) => {
    const half = size / 2
    const bounds = { left: half + 6, right: width - half - 6, top: size + 12, bottom: height - 18 }
    const blocks = raw.map(b => ({
      left: b.left - half - 4, right: b.right + half + 4, top: b.top - 12, bottom: b.bottom + size + 6,
    }))
    const margin = Math.max(87, half + 6)
    const mailMargin = Math.max(87, half + 38)
    const home = petLanding(
      { ...bounds, left: margin, right: width - mailMargin, bottom: height - 33 },
      raw.map(b => ({ left: b.left - mailMargin + 2, right: b.right + margin - 2, top: b.top - 26, bottom: b.bottom + size + 6 })),
      { x: width - 130, y: height - 99 },
    )
    return { bounds, blocks, home, size }
  }
  const fits = (area: ReturnType<typeof layout>) => area.home ||
    petLanding(area.bounds, area.blocks, { x: width / 2, y: height / 2 })
  let area = layout(requestedSize)
  if (requestedSize > PET_SIZE && !fits(area)) {
    // Find the largest step that fits without changing the saved preference.
    let low = 10, high = Math.round(requestedSize / PET_SIZE * 10)
    area = layout(PET_SIZE)
    if (fits(area)) {
      while (high - low > 1) {
        const step = Math.floor((low + high) / 2)
        const candidate = layout(Math.round(step * PET_SIZE / 10))
        if (fits(candidate)) { area = candidate; low = step }
        else high = step
      }
    }
  }
  return { ...area, raw, width, height, scale, viewport, nodes, nodeCount: nodes.length }
}
export type Garden = ReturnType<typeof measureGarden>
export type PetBubble = PetPoint & { width?: number; rise?: number }

/** A narrower speech bubble fits between adjacent frames. If a title is
 * in the way, lift it just above that title without covering another card. */
export function visitBubble(field: Garden, foot: PetPoint): PetBubble | undefined {
  const standard = bubbleOffset(field, foot)
  if (standard) return standard
  for (const rise of [0, 34, 68]) {
    const bottom = foot.y - field.size - 6 - rise
    const top = bottom - 72
    if (top < 6) break
    let left = 6, right = field.width - 6
    for (const block of field.raw) {
      if (block.bottom <= top || block.top >= bottom) continue
      if (block.right <= foot.x) left = Math.max(left, block.right + 4)
      else if (block.left >= foot.x) right = Math.min(right, block.left - 4)
      else { right = left; break }
    }
    if (right - left < 108) continue
    const width = Math.min(166, right - left)
    const x = Math.max(left, Math.min(foot.x - width / 2, right - width))
    return { x: x - foot.x, y: top - foot.y, width, rise }
  }
}

export function bubbleOffset({ raw, width, height, size = PET_SIZE }: Garden, foot: PetPoint, w = 166): PetPoint | undefined {
  const h = 62
  const center = Math.max(8, Math.min(foot.x - w / 2, width - w - 8))
  const side = foot.y - size + 2
  const gap = size / 2 - 4
  for (const [x, y] of [[center, foot.y - size - h - 6], [foot.x - w - gap, side], [foot.x + gap, side]]) {
    if (x < 6 || y < 6 || x + w > width - 6 || y + h > height - 6) continue
    if (!raw.some(r => r.left < x + w && r.right > x && r.top < y + h && r.bottom > y)) {
      return { x: x - foot.x, y: y - foot.y }
    }
  }
}
