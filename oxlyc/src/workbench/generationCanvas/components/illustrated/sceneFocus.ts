// Only a curious pet needs a projection. Keep Three and the scene graph in
// the lazy background module and leave the renderer's frame loop untouched.
type Project = () => { x: number; y: number; z: number }
const targets = new WeakMap<HTMLCanvasElement, Project>()
const unobstructed = '.generation-canvas-v2__stage, .generation-canvas-v2__canvas, .generation-canvas-v2__nodes, .generation-canvas-v2__edges'

export function registerSceneFocus(canvas: HTMLCanvasElement, project: Project) {
  targets.set(canvas, project)
  return () => {
    if (targets.get(canvas) === project) targets.delete(canvas)
  }
}

/** Client coordinates of the visible subject in this workspace, in CSS pixels. */
export function readSceneFocus(host: HTMLElement) {
  const canvas = host.querySelector<HTMLCanvasElement>(
    '.generation-canvas-v2__stage > .canvas-illustrated[data-scene-status="ready"] > canvas',
  )
  if (!canvas) return
  const projected = targets.get(canvas)?.()
  if (!projected || !(Math.abs(projected.x) < 1 && Math.abs(projected.y) < 1 && Math.abs(projected.z) <= 1)) return
  const rect = canvas.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  const x = rect.left + (1 + projected.x) * rect.width / 2
  const y = rect.top + (1 - projected.y) * rect.height / 2
  // The transparent scene ignores pointer hits. Don't watch a shuttle
  // while it is behind a card, a dialog or another workspace.
  const hit = host.ownerDocument.elementFromPoint(x, y)
  if (!hit?.matches(unobstructed) || hit.closest('.generation-canvas-v2__stage') !== canvas.closest('.generation-canvas-v2__stage')) return
  return { x, y }
}
