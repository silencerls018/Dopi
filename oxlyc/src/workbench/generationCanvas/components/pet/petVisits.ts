import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { paintNodeThumbnail } from '../nodeThumbnail'
import { paletteHint, reactionToNode, visitBeats, type Aside, type Occasion } from './petCritic'
import { findVisitPath, type PetVisitPath } from './petVisitPath'
import { distance, PET_SIZE, type Garden } from './petStage'
import type { PetPoint, PetRect } from './petPaths'
import type { GnawBeat } from './petGnaw'
import { danceAisle } from './petCelebration'

export type NodeVisit = PetVisitPath & {
  id: string
  actorScale: number
  card: HTMLElement
  rect: PetRect
  occasion: Occasion
  noticed?: boolean
  aisle?: boolean
  stage?: HTMLElement | null
  origin: PetPoint
  release?: () => void
}
export type VisitFrame = Aside & Pick<NodeVisit, 'id' | 'edge'> & Partial<Pick<GnawBeat, 'phase' | 'rise' | 'flurry'>> & {
  dashFrom?: PetPoint
  jaw?: 'smile' | 'focused'
}

export function freshSnack(scene: NodeVisit) {
  if (scene.occasion !== 'fresh' || (scene.edge === 'top' && scene.rect.right - scene.rect.left < 96)) return
  const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === scene.id)
  const kind = node?.result?.type
  if (node?.status === 'success' && (kind === 'image' || kind === 'video')) return kind
}

// The pet is capturing the pointer. Ask which card is under it only on
// release, skipping the transparent pet overlay and never clicking the card.
export function dropTarget(host: HTMLElement, event: PointerEvent) {
  const hit = document.elementsFromPoint(event.clientX, event.clientY).find(el => !el.closest('[data-pet-layer]'))
  const card = hit?.closest<HTMLElement>('.generation-canvas-v2-node[data-node-id]')
  return card && host.contains(card) ? card.dataset.nodeId : undefined
}

export function freeToNibble(card: HTMLElement) {
  return !card.matches(':hover, :focus-within, [data-selected="true"], [data-status="error"], [data-status="running"], [data-status="queued"], [data-status="recoverable"]')
}

// Prefer a different card but allow returning to the only reachable one.
// Scan the nearest free sides first and bound pathfinding on large boards.
export function planNibble(field: Garden, feet: PetPoint, lastCard: string) {
  const candidates = field.nodes.filter(n => n.element?.dataset.nodeId && n.right - n.left >= 50 &&
    n.bottom - n.top >= 36 && freeToNibble(n.element))
  const cost = (r: Garden['nodes'][number]) => (r.element?.dataset.nodeId === lastCard ? 360 : 0) +
    Math.hypot(Math.max(0, r.left - feet.x, feet.x - r.right), Math.max(0, r.top - feet.y, feet.y - field.size - r.bottom))
  for (const rect of candidates.sort((a, b) => cost(a) - cost(b)).slice(0, 5)) {
    const scene = planVisit(field, feet, 'wander', rect.element!.dataset.nodeId, undefined, true)
    // A leisurely outing should not spend the last minute threading a maze.
    if (scene && scene.path.length <= 6) return scene
  }
}

export function planVisit(field: Garden, feet: PetPoint, occasion: Occasion, targetId?: string, skipId?: string, sideOnly = false, allowDance = false): NodeVisit | undefined {
  const candidates = field.nodes.filter(({ element }) => {
    if (!element) return false
    if (targetId) return targetId === element.dataset.nodeId
    return element.dataset.nodeId !== skipId && element.dataset.selected !== 'true' &&
      (element.dataset.mediaLayer || ['text', 'audio', 'scene3d', 'model3d', 'whiteboard'].includes(element.dataset.kind ?? ''))
  })
  const gap = (b: PetRect) => Math.hypot(Math.max(b.left - feet.x, 0, feet.x - b.right),
    Math.max(b.top - feet.y, 0, feet.y - field.size - b.bottom))
  if (!targetId) candidates.sort((a, b) => gap(a) - gap(b))
  for (const rect of candidates.slice(0, 3)) {
    const card = rect.element
    const id = card?.dataset.nodeId
    if (!card || !id || (!targetId && gap(rect) > 380)) continue
    const dock = findVisitPath(field, feet, rect, sideOnly, occasion === 'fresh')
    const path = dock ?? (allowDance && danceAisle(field, feet, rect))
    if (path && (targetId || path.travel <= 520)) {
      const stage = card.closest<HTMLElement>('[data-foliage-surface]')
      return { ...path, aisle: !dock, card, id, actorScale: field.size / PET_SIZE, rect, occasion, stage, origin: stageShift(stage) }
    }
  }
}

// Foliage translates the stage a few pixels under the stationary UI. Mirror
// just that presentation offset while gripping a card, without polling layout.
function stageShift(stage?: HTMLElement | null) {
  const [x, y] = stage?.style.translate.split(' ') ?? []
  return { x: parseFloat(x) || 0, y: parseFloat(y) || 0 }
}

export function followCard(visit: NodeVisit, place: (point: PetPoint) => void) {
  const { stage, origin, anchor } = visit
  if (!stage) return
  const sync = () => {
    const offset = stageShift(stage)
    place({ x: anchor.x + offset.x - origin.x, y: anchor.y + offset.y - origin.y })
  }
  const observer = new MutationObserver(sync)
  observer.observe(stage, { attributes: true, attributeFilter: ['style'] })
  visit.release = () => observer.disconnect()
  sync()
}

// A card can change aspect ratio after the image header arrives. Never grip
// the previous rectangle, or a recycled DOM element in another scene.
export function visitValid(visit: NodeVisit, field: Garden) {
  const { card, id, rect } = visit
  if (!card.isConnected || card.dataset.nodeId !== id) return false
  const r = card.getBoundingClientRect()
  const origin = { x: (r.left - field.viewport.left) / field.scale, y: (r.top - field.viewport.top) / field.scale }
  const offset = stageShift(visit.stage)
  return distance(origin, { x: rect.left + offset.x - visit.origin.x, y: rect.top + offset.y - visit.origin.y }) < 2 &&
    Math.abs(r.width / field.scale - (rect.right - rect.left)) < 2 &&
    Math.abs(r.height / field.scale - (rect.bottom - rect.top)) < 2
}

export function critique(visit: NodeVisit, turn: number, reduced: boolean) {
  const node = useGenerationCanvasStore.getState().nodes.find(item => item.id === visit.id)
  if (!node) return []
  let tint: ReturnType<typeof paletteHint>
  if (turn % 2 && node.result?.type === 'image' && node.status === 'success') {
    const sample = document.createElement('canvas')
    try {
      if (paintNodeThumbnail(sample, node.id, node.result, undefined, visit.card)) {
        const data = sample.getContext('2d')?.getImageData(0, 0, sample.width, sample.height)
        if (data) tint = paletteHint(data.data)
      }
    } catch {
      // Cross-origin previews may be displayable but not readable.
    }
  }
  const celebrate = !!node.result && !['error', 'running', 'queued', 'recoverable'].includes(node.status ?? '')
  return visitBeats(reactionToNode(node, visit.occasion, turn, tint), reduced, celebrate)
}
