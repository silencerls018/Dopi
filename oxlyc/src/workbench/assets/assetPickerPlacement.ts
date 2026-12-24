const MARGIN = 8
const GAP = 4
// Keep the search bar, filters and at least one usable row on short displays.
const MIN_PICKER_HEIGHT = 300

export type PickerPlacement = { top: number; left: number; maxHeight: number; placement: 'above' | 'below' | 'left' | 'right' }
type AnchorRect = Pick<DOMRect, 'top' | 'bottom' | 'left'> & { right?: number }

function clamp(offset: number, viewport: number, size: number) {
  return Math.max(MARGIN, Math.min(offset, viewport - MARGIN - size))
}

export function resolveAssetPickerPlacement(input: {
  anchor: AnchorRect
  popupWidth: number
  popupHeight: number
  viewportWidth: number
  viewportHeight: number
  preferSide?: boolean
  minimumHeight?: number
}): PickerPlacement {
  const { anchor, viewportWidth, viewportHeight, popupWidth, popupHeight } = input
  const right = anchor.right ?? anchor.left
  const room = Math.max(0, viewportHeight - MARGIN * 2)
  const below = Math.max(0, viewportHeight - MARGIN - anchor.bottom - GAP)
  const above = Math.max(0, anchor.top - GAP - MARGIN)
  const fitsRight = viewportWidth - MARGIN - right - GAP >= popupWidth
  const fitsLeft = anchor.left - MARGIN - GAP >= popupWidth
  const minimum = input.minimumHeight ?? 0
  if ((input.preferSide || Math.max(above, below) < Math.min(minimum, popupHeight)) && (fitsRight || fitsLeft)) {
    return {
      placement: fitsRight ? 'right' : 'left', maxHeight: room,
      left: clamp(fitsRight ? right + GAP : anchor.left - GAP - popupWidth, viewportWidth, popupWidth),
      top: clamp(anchor.top, viewportHeight, Math.min(popupHeight, room)),
    }
  }
  const placement = popupHeight <= below || below >= above ? 'below' : 'above'
  // If no side is usable, allow a little overlap instead of leaving only the header visible.
  const maxHeight = Math.min(room, Math.max(minimum, placement === 'below' ? below : above))
  const visibleHeight = Math.min(popupHeight, maxHeight)
  const top = placement === 'below' ? anchor.bottom + GAP : anchor.top - GAP - visibleHeight
  return { top: clamp(top, viewportHeight, visibleHeight), left: clamp(anchor.left, viewportWidth, popupWidth), maxHeight, placement }
}

/** The + rail and the editor's @ decoration share the same viewport and size tracking. */
export function positionAssetPicker(
  popup: HTMLElement, anchor: HTMLElement, getRect: () => AnchorRect | null = () => anchor.getBoundingClientRect(),
) {
  popup.style.position = 'fixed'
  popup.style.width = 'max-content'
  popup.style.visibility = 'hidden'
  popup.style.zIndex = '60'
  const update = () => {
    const rect = getRect()
    if (!rect) return
    const { width, height } = popup.getBoundingClientRect()
    if (!width || !height) return
    const next = resolveAssetPickerPlacement({
      anchor: rect, popupWidth: width, popupHeight: height, minimumHeight: MIN_PICKER_HEIGHT,
      viewportWidth: window.innerWidth, viewportHeight: window.innerHeight,
      preferSide: anchor.closest('[data-reference-rail-orientation]')?.getAttribute('data-reference-rail-orientation') === 'vertical',
    })
    popup.dataset.placement = next.placement
    popup.style.top = `${next.top}px`
    popup.style.left = `${next.left}px`
    popup.style.setProperty('--asset-picker-max-height', `${next.maxHeight}px`)
    popup.style.visibility = 'visible'
  }
  // A new max-height can itself resize the picker. Coalesce layout reads and
  // writes outside the observer's delivery pass, and skip list-internal scroll.
  let frame = 0
  const schedule = () => {
    if (frame) return
    frame = window.requestAnimationFrame(() => { frame = 0; update() })
  }
  const onScroll = (event: Event) => {
    if (!(event.target instanceof Node && popup.contains(event.target))) schedule()
  }
  const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
  observer?.observe(anchor)
  observer?.observe(popup)
  window.addEventListener('resize', schedule)
  window.addEventListener('scroll', onScroll, true)
  update()
  return {
    schedule,
    destroy() {
      observer?.disconnect()
      window.cancelAnimationFrame(frame)
      window.removeEventListener('resize', schedule)
      window.removeEventListener('scroll', onScroll, true)
    },
  }
}

export function onOutsideAssetPicker(popup: HTMLElement, close: () => void, trigger?: HTMLElement) {
  const onDown = (event: PointerEvent) => {
    const target = event.target
    if (!(target instanceof Node) || popup.contains(target) || trigger?.contains(target)) return
    if (target instanceof Element && target.closest('[data-asset-browser-dialog], [data-asset-hover-preview]')) return
    if (target instanceof Element && target.matches('[data-canvas-wheel-lock]') && target.querySelector('[data-asset-browser-dialog]')) return
    close()
  }
  document.addEventListener('pointerdown', onDown, true)
  return () => document.removeEventListener('pointerdown', onDown, true)
}
