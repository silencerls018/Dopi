import type { PetPoint } from './petPaths'
import type { NodeVisit } from './petVisits'

// Feet and teeth stay a fixed distance apart even as the node zooms.
export const GRIP_MOUTH = 46

function translation(element: HTMLElement | null) {
  const [x, y] = element?.style.translate.split(' ') ?? []
  return { x: parseFloat(x) || 0, y: parseFloat(y) || 0 }
}

/** Track the painted card, including the drag preview before the store commits.
 * Read layout at resize only. Inline camera, drag and foliage writes are batched
 * by the observer and mirrored before paint, with no second animation frame. */
export function trackGrip(scene: NodeVisit, layer: HTMLElement, place: (point: PetPoint) => void, lost: () => void) {
  const { card, id, edge, anchor, rect } = scene
  const mouth = GRIP_MOUTH * scene.actorScale
  const camera = card.closest<HTMLElement>('.generation-canvas-v2__canvas')
  const stage = card.closest<HTMLElement>('.generation-canvas-v2__stage')
  const nodes = card.parentElement
  const gap = edge === 'top' ? anchor.y - rect.top : anchor.x - rect[edge]
  const fraction = edge === 'top' ? (anchor.x - rect.left) / (rect.right - rect.left)
    : (anchor.y - mouth - rect.top) / (rect.bottom - rect.top)
  let base: { x: number; y: number; width: number; height: number; viewWidth: number; viewHeight: number } | undefined
  let disposed = false
  const changes = new MutationObserver(() => sync(false))
  const resize = new ResizeObserver(() => sync(true))
  function release() {
    disposed = true
    changes.disconnect()
    resize.disconnect()
  }
  function detach() {
    release()
    lost()
  }
  function sync(measure: boolean) {
    if (disposed) return
    if (!card.isConnected || !layer.isConnected || card.dataset.nodeId !== id ||
        card.parentElement !== nodes || nodes?.dataset.tidying === 'true') return detach()
    const view = new DOMMatrixReadOnly(camera?.style.transform)
    const node = new DOMMatrixReadOnly(card.style.transform)
    const drag = translation(card)
    const shift = translation(stage)
    const x = shift.x + view.e + view.a * (node.e + drag.x)
    const y = shift.y + view.f + view.d * (node.f + drag.y)
    if (measure || !base) {
      const root = layer.getBoundingClientRect()
      const box = card.getBoundingClientRect()
      const viewWidth = layer.clientWidth, viewHeight = layer.clientHeight
      if (!viewWidth || !viewHeight || !root.width || !root.height || !box.width || !box.height) return detach()
      const scale = root.width / viewWidth
      base = {
        x: (box.left - root.left) / scale - x, y: (box.top - root.top) / scale - y,
        width: box.width / scale / view.a, height: box.height / scale / view.d, viewWidth, viewHeight,
      }
    }
    const left = base.x + x, top = base.y + y
    const right = left + base.width * view.a, bottom = top + base.height * view.d
    if (right <= 0 || bottom <= 0 || left >= base.viewWidth || top >= base.viewHeight) return detach()
    scene.origin = shift
    scene.rect = { left, top, right, bottom }
    scene.anchor = edge === 'top'
      ? { x: left + (right - left) * fraction, y: top + gap }
      : { x: scene.rect[edge] + gap, y: top + (bottom - top) * fraction + mouth }
    place(scene.anchor)
  }
  changes.observe(card, { attributeFilter: ['style', 'data-node-id'] })
  if (nodes) changes.observe(nodes, { childList: true, attributeFilter: ['data-tidying'] })
  if (camera) changes.observe(camera, { attributeFilter: ['style'] })
  if (stage) changes.observe(stage, { attributeFilter: ['style'] })
  resize.observe(card)
  resize.observe(layer)
  return release
}
