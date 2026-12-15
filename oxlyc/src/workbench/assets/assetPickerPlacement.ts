const MARGIN = 8
const GAP = 4

export type PickerPlacement = { top: number; left: number; maxHeight: number; placement: 'above' | 'below' | 'left' | 'right' }

export function resolveAssetPickerPlacement(input: {
  anchor: Pick<DOMRect, 'top' | 'bottom' | 'left'> & { right?: number }
  popupWidth: number
  popupHeight: number
  viewportWidth: number
  viewportHeight: number
  preferSide?: boolean
}): PickerPlacement {
  const right = input.anchor.right ?? input.anchor.left
  if (input.preferSide && (input.viewportWidth - MARGIN - right - GAP >= input.popupWidth || input.anchor.left - MARGIN - GAP >= input.popupWidth)) {
    const placement = input.viewportWidth - MARGIN - right - GAP >= input.popupWidth ? 'right' : 'left'
    const maxHeight = Math.max(0, input.viewportHeight - MARGIN * 2)
    return {
      placement, maxHeight,
      left: placement === 'right' ? right + GAP : input.anchor.left - GAP - input.popupWidth,
      top: Math.max(MARGIN, Math.min(input.anchor.top, input.viewportHeight - MARGIN - Math.min(input.popupHeight, maxHeight))),
    }
  }
  const below = Math.max(0, input.viewportHeight - MARGIN - input.anchor.bottom - GAP)
  const above = Math.max(0, input.anchor.top - GAP - MARGIN)
  const placement = input.popupHeight <= below || below >= above ? 'below' : 'above'
  const maxHeight = Math.max(0, placement === 'below' ? below : above)
  const visibleHeight = Math.min(input.popupHeight, maxHeight)
  const top = placement === 'below'
    ? input.anchor.bottom + GAP
    : Math.max(MARGIN, input.anchor.top - GAP - visibleHeight)
  const left = Math.max(
    MARGIN,
    Math.min(input.anchor.left, input.viewportWidth - MARGIN - input.popupWidth),
  )
  return { top, left, maxHeight, placement }
}
