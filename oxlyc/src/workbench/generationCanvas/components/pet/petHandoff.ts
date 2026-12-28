import type { PetNodePin } from './petNodeReference'

export const PET_HANDOFF_EVENT = 'dopi:pet-handoff'
export type CatchOrigin = { x: number; y: number; side: -1 | 1; toss?: { lift: number } }
export type PetHandoffDetail = PetNodePin & { phase: 'enter' | 'leave' | 'drop'; from?: CatchOrigin }

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>

// A menu can reach the pet across the whole board. Use rendered rectangles
// so camera zoom, a resized actor and app scaling share one coordinate space.
export function menuThrowOrigin(card: DOMRect, actor: DOMRect, area: DOMRect): CatchOrigin | undefined {
  if (!actor.width || !actor.height || !card.width || !card.height) return
  const x = (Math.max(area.left, card.left) + Math.min(area.right, card.right)) / 2
  const y = (Math.max(area.top, card.top) + Math.min(area.bottom, card.bottom)) / 2
  if (x < area.left || x > area.right || y < area.top || y > area.bottom) return
  const dx = x - (actor.left + actor.width / 2)
  const dy = y - (actor.top + actor.height * .6)
  const lift = Math.min(155, 36 + Math.hypot(dx, dy) * .14, Math.max(0, Math.min(y, y - dy) - area.top - 28))
  return { x: (x - actor.left) / actor.width, y: (y - actor.top) / actor.height, side: dx > 0 ? 1 : -1,
    toss: { lift: lift / actor.height } }
}

/** The reference has already been committed. A presentation must never pin a second time. */
export function presentPetHandoff(actor: HTMLButtonElement, pin: PetNodePin, toss: boolean) {
  const host = actor.closest('.workbench-generation__canvas')
  if (!host || actor.disabled || actor.closest('[hidden], [data-carrying]') || !actor.checkVisibility({ visibilityProperty: true })) return false
  const node = toss && host.querySelector('.generation-canvas-v2-node[data-node-id="' + CSS.escape(pin.nodeId) + '"]')
  const from = node ? menuThrowOrigin(node.getBoundingClientRect(), actor.getBoundingClientRect(), host.getBoundingClientRect()) : undefined
  return !actor.dispatchEvent(new CustomEvent<PetHandoffDetail>(PET_HANDOFF_EVENT, {
    detail: { ...pin, phase: 'drop', from }, cancelable: true,
  }))
}

// A captured pointer still targets the source card. The pet layer is inert
// during canvas gestures, so hit-test the actor in viewport coordinates.
function hits(rect: DOMRect, pointer: Point) {
  const x = (pointer.clientX - rect.left) / rect.width - .5
  const y = (pointer.clientY - rect.top) / rect.height - .5
  return x * x + y * y <= .25
}

export function createPetHandoff(origin: HTMLElement, nodeId: string, wireSide?: PetNodePin['wireSide']) {
  const host = origin.closest('.workbench-generation__canvas')
  const actor = host?.querySelector<HTMLButtonElement>(':scope > [data-pet-layer] > [data-canvas-pet]')
  if (!actor) return
  const available = () => actor.isConnected && !actor.disabled &&
    actor.dataset.petGrip !== nodeId && !actor.matches('[aria-disabled="true"], [data-carrying]') &&
    !actor.closest('[hidden], [data-pet-layer][data-playing="true"]')
  const visible = () => actor.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  if (!available() || !visible()) return
  const stage = origin.closest('.generation-canvas-v2__stage')
  const inReach = (rect: DOMRect, pointer: Point) => {
    if (!hits(rect, pointer) || !available()) return false
    // During a wire drag the inert actor exposes the stage beneath her. A
    // floating chat, menu or modal covering the actor still owns that point.
    const front = origin.ownerDocument.elementFromPoint(pointer.clientX, pointer.clientY)
    return !!front && (actor.contains(front) || !!stage?.contains(front))
  }

  // A toy chase may still be moving as a handoff starts. Static poses use
  // the original hit box. Always confirm the current position on release.
  let area = actor.getBoundingClientRect()
  let moving = false
  if (!area.width || !area.height) return
  let inside = false
  let side: -1 | 1 = -1
  const notify = (phase: PetHandoffDetail['phase'], from?: CatchOrigin) => actor.dispatchEvent(
    new CustomEvent<PetHandoffDetail>(PET_HANDOFF_EVENT, { detail: { nodeId, phase, wireSide, from }, cancelable: phase === 'drop' }),
  )
  const cancel = () => {
    if (inside) notify('leave')
    inside = false
  }
  return {
    move(pointer: Point) {
      const traveling = actor.dataset.petPose === 'walk' || !!actor.dataset.petGrip
      if (moving || traveling) area = actor.getBoundingClientRect()
      moving = traveling
      const over = inReach(area, pointer)
      const offset = (pointer.clientX - area.left) / area.width - .5
      if (!inside && Math.abs(offset) > .08) side = offset > 0 ? 1 : -1
      if (over !== inside) notify(over ? 'enter' : 'leave')
      inside = over
      return over
    },
    drop(pointer: Point) {
      // Only the live assistant can accept the node via preventDefault().
      // An absent or unavailable listener leaves the usual move intact.
      const rect = actor.getBoundingClientRect()
      if (visible() && inReach(rect, pointer)) {
        // Keep the release in the actor's own coordinates. The draft may
        // open or the viewport may move while the print is still airborne.
        const x = (pointer.clientX - rect.left) / rect.width
        const y = (pointer.clientY - rect.top) / rect.height
        if (Math.abs(x - .5) > .08) side = x > .5 ? 1 : -1
        if (!notify('drop', wireSide ? undefined : { x, y, side })) {
          inside = false
          return true
        }
      }
      cancel()
      return false
    },
    cancel,
  }
}
