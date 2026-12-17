import type { FlowEdge } from './connectionFlow'

// A stage owns one optional raster painter. Both single-node and group drags
// feed it the same live curves used for SVG hit testing, within their own RAF.
type DragPainter = (edges: FlowEdge[]) => void
const dragPainters = new WeakMap<Element, DragPainter>()
export function registerEdgeDragPainter(stage: Element, paint: DragPainter) {
  dragPainters.set(stage, paint)
  return () => dragPainters.delete(stage)
}

export type CanvasDragPreviewTarget = {
  element: HTMLElement
  previousTranslate: string
  previousWillChange: string
}

type CanvasNodeBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type CanvasEdgeDragPreviewTarget = {
  stage?: Element
  element: SVGGElement
  paths: Array<{ element: SVGPathElement; previousPath: string | null }>
  dot: { element: SVGCircleElement; previousCx: string | null; previousCy: string | null } | null
  sourceId: string
  targetId: string
  sourceBounds: CanvasNodeBounds
  targetBounds: CanvasNodeBounds
  sourceMoves: boolean
  targetMoves: boolean
  previousPreviewFlag: string | null
}

function finiteDatasetNumber(element: HTMLElement | SVGElement, key: string): number | null {
  const value = Number(element.dataset[key])
  return Number.isFinite(value) ? value : null
}

function readBounds(element: SVGGElement, prefix: 'source' | 'target'): CanvasNodeBounds | null {
  const x = finiteDatasetNumber(element, `${prefix}X`)
  const y = finiteDatasetNumber(element, `${prefix}Y`)
  const width = finiteDatasetNumber(element, `${prefix}Width`)
  const height = finiteDatasetNumber(element, `${prefix}Height`)
  if (x === null || y === null || width === null || height === null) return null
  return { x, y, width, height }
}

function shiftedBounds(bounds: CanvasNodeBounds, moves: boolean, delta: { x: number; y: number }): CanvasNodeBounds {
  return moves ? { ...bounds, x: bounds.x + delta.x, y: bounds.y + delta.y } : bounds
}

export function resolveCanvasEdgePreviewGeometry(source: CanvasNodeBounds, target: CanvasNodeBounds): {
  path: string
  startX: number
  startY: number
  endX: number
  endY: number
  bend: number
} {
  const targetIsLeft = target.x + target.width / 2 < source.x + source.width / 2
  const startX = targetIsLeft ? source.x : source.x + source.width
  const startY = source.y + source.height / 2
  const endX = targetIsLeft ? target.x + target.width : target.x
  const endY = target.y + target.height / 2
  const control = Math.max(64, Math.min(140, Math.abs(endX - startX) * 0.45))
  const bend = targetIsLeft ? -control : control
  return {
    path: `M ${startX} ${startY} C ${startX + bend} ${startY}, ${endX - bend} ${endY}, ${endX} ${endY}`,
    bend,
    startX,
    startY,
    endX,
    endY,
  }
}

function captureTargets(elements: readonly HTMLElement[]): CanvasDragPreviewTarget[] {
  return elements.map((element) => ({
    element,
    previousTranslate: element.style.translate,
    previousWillChange: element.style.willChange,
  }))
}

export function collectNodeDragPreviewTargets(origin: HTMLElement, multi: boolean): CanvasDragPreviewTarget[] {
  if (!multi) return captureTargets([origin])
  const stage = origin.closest('.generation-canvas-v2__stage')
  return captureTargets(
    Array.from(stage?.querySelectorAll<HTMLElement>('.generation-canvas-v2-node[data-selected="true"]') || []),
  )
}

export function collectCanvasDragPreviewTargets(
  origin: HTMLElement,
  input: { nodeIds: ReadonlySet<string>; groupIds?: ReadonlySet<string> },
): CanvasDragPreviewTarget[] {
  const stage = origin.closest('.generation-canvas-v2__stage')
  if (!stage) return []
  const elements: HTMLElement[] = []
  for (const element of stage.querySelectorAll<HTMLElement>('.generation-canvas-v2-node[data-node-id]')) {
    if (input.nodeIds.has(element.dataset.nodeId || '')) elements.push(element)
  }
  if (input.groupIds?.size) {
    for (const element of stage.querySelectorAll<HTMLElement>('.generation-canvas-v2__group-box[data-group-id]')) {
      if (input.groupIds.has(element.dataset.groupId || '')) elements.push(element)
    }
  }
  return captureTargets(elements)
}

export function collectCanvasEdgeDragPreviewTargets(
  origin: HTMLElement,
  movedNodeIds: ReadonlySet<string>,
): CanvasEdgeDragPreviewTarget[] {
  const stage = origin.closest('.generation-canvas-v2__stage')
  if (!stage || !movedNodeIds.size) return []
  const targets: CanvasEdgeDragPreviewTarget[] = []
  for (const element of stage.querySelectorAll<SVGGElement>('.generation-canvas-v2__edge[data-edge-id]')) {
    const sourceId = element.dataset.sourceId || ''
    const targetId = element.dataset.targetId || ''
    const sourceMoves = movedNodeIds.has(sourceId)
    const targetMoves = movedNodeIds.has(targetId)
    if (!sourceMoves && !targetMoves) continue
    const sourceBounds = readBounds(element, 'source')
    const targetBounds = readBounds(element, 'target')
    if (!sourceBounds || !targetBounds) continue
    const paths = Array.from(element.querySelectorAll<SVGPathElement>('path')).map((path) => ({
      element: path,
      previousPath: path.getAttribute('d'),
    }))
    const dotElement = element.querySelector<SVGCircleElement>('.generation-canvas-v2__edge-dot')
    targets.push({
      stage,
      element,
      paths,
      dot: dotElement
        ? {
            element: dotElement,
            previousCx: dotElement.getAttribute('cx'),
            previousCy: dotElement.getAttribute('cy'),
          }
        : null,
      sourceId,
      targetId,
      sourceBounds,
      targetBounds,
      sourceMoves,
      targetMoves,
      previousPreviewFlag: element.getAttribute('data-drag-preview'),
    })
    element.setAttribute('data-drag-preview', 'true')
  }
  return targets
}

export function applyCanvasDragPreview(
  targets: readonly CanvasDragPreviewTarget[],
  delta: { x: number; y: number },
  promoteLayer = true,
): void {
  const translate = `${delta.x}px ${delta.y}px`
  for (const target of targets) {
    if (promoteLayer) target.element.style.willChange = 'transform'
    target.element.style.translate = translate
  }
}

export function applyCanvasEdgeDragPreview(
  targets: readonly CanvasEdgeDragPreviewTarget[],
  delta: { x: number; y: number },
): void {
  const stage = targets[0]?.stage
  // Keep large group drags on the lightweight SVG preview.
  const painter = stage && targets.length <= 32 ? dragPainters.get(stage) : undefined
  const moved: FlowEdge[] = []
  for (const target of targets) {
    const source = shiftedBounds(target.sourceBounds, target.sourceMoves, delta)
    const destination = shiftedBounds(target.targetBounds, target.targetMoves, delta)
    const geometry = resolveCanvasEdgePreviewGeometry(source, destination)
    if (painter) moved.push({ id: target.element.dataset.edgeId!, curve: geometry,
      active: target.element.dataset.active === 'true', incident: true, dot: Boolean(target.dot) })
    for (const path of target.paths) path.element.setAttribute('d', geometry.path)
    if (target.dot) {
      target.dot.element.setAttribute('cx', String(geometry.endX))
      target.dot.element.setAttribute('cy', String(geometry.endY))
    }
  }
  painter?.(moved)
}

export function clearCanvasDragPreview(targets: readonly CanvasDragPreviewTarget[]): void {
  for (const target of targets) {
    target.element.style.translate = target.previousTranslate
    target.element.style.willChange = target.previousWillChange
  }
}

export function clearCanvasEdgeDragPreview(targets: readonly CanvasEdgeDragPreviewTarget[]): void {
  for (const target of targets) {
    for (const path of target.paths) {
      if (path.previousPath === null) path.element.removeAttribute('d')
      else path.element.setAttribute('d', path.previousPath)
    }
    if (target.dot) {
      if (target.dot.previousCx === null) target.dot.element.removeAttribute('cx')
      else target.dot.element.setAttribute('cx', target.dot.previousCx)
      if (target.dot.previousCy === null) target.dot.element.removeAttribute('cy')
      else target.dot.element.setAttribute('cy', target.dot.previousCy)
    }
    if (target.previousPreviewFlag === null) target.element.removeAttribute('data-drag-preview')
    else target.element.setAttribute('data-drag-preview', target.previousPreviewFlag)
  }
}
