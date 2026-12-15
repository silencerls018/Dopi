export const PET_HANDOFF_EVENT = 'dopi:pet-handoff'
export type PetHandoffDetail = { phase: 'enter' | 'leave' | 'drop'; nodeId: string }

type Point = Pick<PointerEvent, 'clientX' | 'clientY'>

// A captured pointer still targets the source card. The pet layer is inert
// during canvas gestures, so hit-test the actor in viewport coordinates.
function hits(rect: DOMRect, pointer: Point) {
  const x = (pointer.clientX - rect.left) / rect.width - .5
  const y = (pointer.clientY - rect.top) / rect.height - .5
  return x * x + y * y <= .25
}

export function createPetHandoff(origin: HTMLElement, nodeId: string) {
  const host = origin.closest('.workbench-generation__canvas')
  const actor = host?.querySelector<HTMLButtonElement>(':scope > [data-pet-layer] > [data-canvas-pet]')
  if (!actor) return
  const available = () => actor.isConnected && !actor.disabled &&
    !actor.matches('[aria-disabled="true"], [data-handoff-disabled="true"], [data-carrying]') &&
    !actor.closest('[hidden], [data-pet-layer][data-playing="true"]')
  const visible = () => actor.checkVisibility({ visibilityProperty: true, opacityProperty: true })
  if (!available() || !visible()) return

  // She stays still during a drag. Avoid a layout read on every mouse move;
  // recheck the actual rectangle on release in case the window resized.
  const area = actor.getBoundingClientRect()
  if (!area.width || !area.height) return
  let inside = false
  const notify = (phase: PetHandoffDetail['phase']) => actor.dispatchEvent(
    new CustomEvent<PetHandoffDetail>(PET_HANDOFF_EVENT, { detail: { nodeId, phase }, cancelable: phase === 'drop' }),
  )
  const cancel = () => {
    if (inside) notify('leave')
    inside = false
  }
  return {
    move(pointer: Point) {
      const over = hits(area, pointer) && available()
      if (over !== inside) notify(over ? 'enter' : 'leave')
      inside = over
      return over
    },
    drop(pointer: Point) {
      // Only the live assistant can accept the node via preventDefault().
      // An absent or unavailable listener leaves the usual move intact.
      if (available() && visible() && hits(actor.getBoundingClientRect(), pointer) && !notify('drop')) {
        inside = false
        return true
      }
      cancel()
      return false
    },
    cancel,
  }
}
