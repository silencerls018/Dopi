import type { PetNodePin } from './petNodeReference'

export const PET_HANDOFF_EVENT = 'dopi:pet-handoff'
export type PetHandoffDetail = PetNodePin & { phase: 'enter' | 'leave' | 'drop' }

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>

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
  const notify = (phase: PetHandoffDetail['phase']) => actor.dispatchEvent(
    new CustomEvent<PetHandoffDetail>(PET_HANDOFF_EVENT, { detail: { nodeId, phase, wireSide }, cancelable: phase === 'drop' }),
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
      if (over !== inside) notify(over ? 'enter' : 'leave')
      inside = over
      return over
    },
    drop(pointer: Point) {
      // Only the live assistant can accept the node via preventDefault().
      // An absent or unavailable listener leaves the usual move intact.
      if (visible() && inReach(actor.getBoundingClientRect(), pointer) && !notify('drop')) {
        inside = false
        return true
      }
      cancel()
      return false
    },
    cancel,
  }
}
