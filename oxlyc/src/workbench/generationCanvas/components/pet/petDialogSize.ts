export type DialogSize = { width?: number; height?: number }
export type DialogBox = { x: number; y: number; width: number; height: number }
export const resizeEdges = ['n', 's', 'e', 'w', 'ne', 'nw', 'sw', 'se'] as const
export type ResizeEdge = typeof resizeEdges[number]

const storageKey = 'oxlyc.pet-dialog-size.v1'
export const margin = 8
export const minWidth = 272
type Content = { history?: boolean; attachment?: boolean; skill?: boolean }
// The selected skill is one compact row. An existing conversation can give
// up that space, but a collapsed empty composer has no message area to shrink.
const minHeight = ({ history, attachment, skill }: Content) =>
  (history ? 240 : skill ? 184 : 150) + (attachment ? 80 : 0)
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, Math.round(value)))

// Persist only axes the user changed. Clamping to a smaller canvas is temporary.
export function loadDialogSize(): DialogSize {
  try {
    const saved = JSON.parse(window.localStorage.getItem(storageKey) || '{}')
    const size: DialogSize = {}
    if (Number.isSafeInteger(saved?.width) && saved.width >= minWidth) size.width = saved.width
    if (Number.isSafeInteger(saved?.height) && saved.height >= minHeight({})) size.height = saved.height
    return size
  } catch { return {} }
}

export function saveDialogSize(size: DialogSize) {
  try {
    if (size.width || size.height) window.localStorage.setItem(storageKey, JSON.stringify(size))
    else window.localStorage.removeItem(storageKey)
  } catch { /* The current window remains adjustable when storage is unavailable. */ }
}

export function dialogBounds(width: number, height: number, size: DialogSize, preferredWidth: number, content: Content) {
  const available = Math.max(0, height - 2 * margin)
  const preferredHeight = size.height ? Math.max(minHeight(content), size.height) : clamp(height * 0.76, 340, 760)
  const fit = Math.min(available, preferredHeight)
  return {
    width: Math.max(0, Math.min(width - 2 * margin, size.width ?? preferredWidth)),
    height: size.height ? fit : undefined,
    maxHeight: fit,
  }
}

/** Preserve the opposite edge in canvas coordinates, including under UI zoom. */
export function dragDialogEdge(start: DialogBox, edge: ResizeEdge, dx: number, dy: number,
  hostWidth: number, hostHeight: number, saved: DialogSize, content: Content) {
  let { x, y } = start
  const size = { ...saved }
  const west = edge.includes('w'), north = edge.includes('n')
  if (dx && (west || edge.includes('e'))) {
    const max = (west ? x + start.width : hostWidth - x) - margin
    const width = clamp(start.width + (west ? -dx : dx), minWidth, max)
    if (width >= minWidth && width !== start.width) {
      if (west) x += start.width - width
      size.width = width
    }
  }
  if (dy && (north || edge.includes('s'))) {
    const max = (north ? y + start.height : hostHeight - y) - margin
    const floor = minHeight(content)
    const height = clamp(start.height + (north ? -dy : dy), floor, max)
    if (height >= floor && height !== start.height) {
      if (north) y += start.height - height
      size.height = height
    }
  }
  return { x, y, size }
}
