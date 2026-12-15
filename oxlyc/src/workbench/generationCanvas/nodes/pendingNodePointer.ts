export type NodePointerSample = Pick<PointerEvent, 'clientX' | 'clientY' | 'buttons' | 'pointerId' | 'preventDefault' | 'stopPropagation'> & { currentTarget: HTMLElement }

/** Before drag capture, a fast first move can already land outside the card. */
export function watchPendingNodePointer(origin: HTMLElement, pointerId: number,
  onMove: (event: NodePointerSample) => void, onUp: (event: NodePointerSample) => void,
  cancel: () => void): () => void {
  const sample = (event: PointerEvent): NodePointerSample => ({
    currentTarget: origin, pointerId: event.pointerId, buttons: event.buttons,
    clientX: event.clientX, clientY: event.clientY,
    preventDefault: () => event.preventDefault(), stopPropagation: () => event.stopPropagation(),
  })
  const outside = (event: PointerEvent) => event.pointerId === pointerId &&
    (!(event.target instanceof Node) || !origin.contains(event.target))
  const move = (event: PointerEvent) => { if (outside(event)) onMove(sample(event)) }
  const up = (event: PointerEvent) => { if (outside(event)) onUp(sample(event)) }
  // Cancel before either the regular or overview card's pointerup handler
  // can interpret an interruption as a release over the assistant.
  const interrupted = (event: PointerEvent) => { if (event.pointerId === pointerId) cancel() }
  const lost = (event: PointerEvent) => { if (event.target === origin) interrupted(event) }
  const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') cancel() }
  const scope = new AbortController()
  const capture = { capture: true, signal: scope.signal }
  window.addEventListener('pointermove', move, capture)
  window.addEventListener('pointerup', up, capture)
  window.addEventListener('pointercancel', interrupted, capture)
  window.addEventListener('lostpointercapture', lost, capture)
  window.addEventListener('keydown', escape, capture)
  window.addEventListener('blur', cancel, { signal: scope.signal })
  return () => scope.abort()
}

