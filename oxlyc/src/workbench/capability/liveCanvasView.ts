import { canvasZoomRange } from '../../../electron/shared/canvasControl'
import type { CanvasViewport } from '../generationCanvas/components/canvasViewportCommitter'

type View = CanvasViewport & { categoryId: string; width: number; height: number }
type Camera = {
  projectId: string
  canvasId: string
  read: () => View
  set: (zoom: number, offset: CanvasViewport['offset']) => void
  fit: () => void
  hasVisibleContent: (view: View) => boolean
}

let mounted: Camera | undefined

export function registerCanvasCamera(camera: Camera) {
  mounted = camera
  return () => { if (mounted === camera) mounted = undefined }
}

/** After React has mounted the new positions, reveal a blank viewport only.
 * Never take over the camera if the user has already panned or switched scenes. */
export function requestTidyViewportCheck(projectId: string, canvasId: string, categoryId?: string): void {
  if (!mounted || mounted.projectId !== projectId || mounted.canvasId !== canvasId || typeof requestAnimationFrame !== 'function') return
  const before = mounted.read()
  if ((categoryId && categoryId !== before.categoryId) || before.width <= 0 || before.height <= 0) return
  requestAnimationFrame(() => {
    const camera = mounted
    if (!camera || camera.projectId !== projectId || camera.canvasId !== canvasId) return
    const view = camera.read()
    if (view.categoryId !== before.categoryId || view.width <= 0 || view.height <= 0 ||
        view.zoom !== before.zoom || view.offset.x !== before.offset.x || view.offset.y !== before.offset.y) return
    if (!camera.hasVisibleContent(view)) camera.fit()
  })
}

/** Read and move the same camera the canvas uses for pointer events and rendering. */
export function controlCanvasCamera(projectId: string, canvasId: string, params: Record<string, unknown>): View {
  const camera = mounted
  if (!camera || camera.projectId !== projectId || camera.canvasId !== canvasId) throw new Error('请先打开目标画布视图。')
  const view = camera.read()
  if (view.width <= 0 || view.height <= 0) throw new Error('请先显示目标画布视图。')
  if (params.action === 'get_view') return view
  if (params.action === 'fit_view') {
    camera.fit()
  } else if (params.action === 'set_view') {
    const { zoom, offset } = params
    if (zoom === undefined && offset === undefined) throw new Error('set_view 需要 zoom 或 offset。')
    if (zoom !== undefined && (typeof zoom !== 'number' || !Number.isFinite(zoom) || zoom < canvasZoomRange.min || zoom > canvasZoomRange.max)) {
      throw new Error(`zoom 范围为 ${canvasZoomRange.min}–${canvasZoomRange.max}。`)
    }
    let point = view.offset
    if (offset !== undefined) {
      if (!offset || typeof offset !== 'object' || !('x' in offset) || !('y' in offset)
        || typeof offset.x !== 'number' || typeof offset.y !== 'number' || !Number.isFinite(offset.x) || !Number.isFinite(offset.y)) {
        throw new Error('offset 必须包含有限的 x 和 y 像素坐标。')
      }
      point = { x: offset.x, y: offset.y }
    }
    camera.set(zoom ?? view.zoom, point)
  } else throw new Error('未知视口操作')
  return camera.read()
}
