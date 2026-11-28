export type NodePointerSample = Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons' | 'pointerId' | 'preventDefault' | 'stopPropagation'> & { currentTarget: HTMLElement }

/** Before drag capture, a fast first move can already land outside the card. */
export function watchPendingNodePointer(origin: HTMLElement, pointerId: number,
  onMove: (event: NodePointerSample) => void, onUp: (event: NodePointerSample) => void): () => void {
  const sample = (event: PointerEvent): NodePointerSample => ({
    currentTarget: origin, pointerId: event.pointerId, buttons: event.buttons,
    clientX: event.clientX, clientY: event.clientY,
    preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation(),
  })
  const outside = (event: PointerEvent) => event.pointerId === pointerId &&
    (!(event.target instanceof Node) || !origin.contains(event.target))
  const move = (event: PointerEvent) => { if (outside(event)) onMove(sample(event)) }
  const up = (event: PointerEvent) => { if (outside(event)) onUp(sample(event)) }
  window.addEventListener('pointermove', move, { capture: true })
  window.addEventListener('pointerup', up, { capture: true })
  window.addEventListener('pointercancel', up, { capture: true })
  return () => {
    window.removeEventListener('pointermove', move, { capture: true })
    window.removeEventListener('pointerup', up, { capture: true })
    window.removeEventListener('pointercancel', up, { capture: true })
  }
}

