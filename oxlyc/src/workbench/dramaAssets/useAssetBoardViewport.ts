import React from 'react'
import { canvasBackgroundGridSize, clampNumber, getWheelZoomFactor } from '../generationCanvas/components/generationCanvasGeometry'
import { canvasDragExceededThreshold, isCanvasCapturePanPointer, CANVAS_INTERACTIVE_TARGET_SELECTOR, isCanvasPanButtonHeld } from '../generationCanvas/components/canvasPointerGestureModel'
import type { Point } from './librarySession'
import { registerCanvasSpacePan } from '../../media/mediaSpaceGesture'

type Viewport = { zoom: number; offset: Point }
type Pan = { pointerId: number; button: 0 | 1 | 2; space: boolean; start: Point; last: Point; moved: boolean }
const home: Viewport = { zoom: 1, offset: { x: 0, y: 0 } }

export function useAssetBoardViewport(viewKey?: string) {
  const board = React.useRef<HTMLDivElement>(null)
  const percentage = React.useRef<HTMLSpanElement>(null)
  const current = React.useRef(home)
  const pan = React.useRef<Pan | null>(null)
  const spaceHeld = React.useRef(false)
  const suppressMenu = React.useRef(false)
  const lastPointer = React.useRef<Point | null>(null)

  // Keep camera movement independent of card layout and avoid re-rendering every image on pointermove.
  const apply = React.useCallback((view: Viewport) => {
    current.current = view
    const stage = board.current
    if (!stage) return
    stage.dataset.zoom = String(view.zoom)
    stage.style.setProperty('--drama-zoom', String(view.zoom))
    stage.style.setProperty('--drama-offset-x', view.offset.x + 'px')
    stage.style.setProperty('--drama-offset-y', view.offset.y + 'px')
    stage.style.setProperty('--drama-grid-size', canvasBackgroundGridSize(view.zoom) + 'px')
    if (percentage.current) percentage.current.textContent = Math.round(view.zoom * 100) + '%'
  }, [])
  const panBy = React.useCallback((dx: number, dy: number) => {
    if (!dx && !dy) return
    const { zoom, offset } = current.current
    apply({ zoom, offset: { x: offset.x + dx, y: offset.y + dy } })
  }, [apply])
  const zoomAt = React.useCallback((factor: number, point?: Point) => {
    const stage = board.current
    if (!stage) return
    const { zoom, offset } = current.current
    const next = clampNumber(zoom * factor, .2, 3)
    if (next === zoom) return
    const anchor = point || { x: stage.clientWidth / 2, y: stage.clientHeight / 2 }
    const ratio = next / zoom
    apply({ zoom: next, offset: { x: anchor.x - (anchor.x - offset.x) * ratio, y: anchor.y - (anchor.y - offset.y) * ratio } })
  }, [apply])
  const worldPoint = (client: Point) => {
    const bounds = board.current!.getBoundingClientRect()
    const { zoom, offset } = current.current
    return { x: (client.x - bounds.left - offset.x) / zoom, y: (client.y - bounds.top - offset.y) / zoom }
  }
  const end = React.useCallback(() => {
    const gesture = pan.current
    pan.current = null
    const stage = board.current
    if (!stage || !gesture) return
    delete stage.dataset.panning
    if (stage.hasPointerCapture(gesture.pointerId)) stage.releasePointerCapture(gesture.pointerId)
  }, [])

  React.useLayoutEffect(() => {
    end()
    // Each filter opens at its first row, at the reader's chosen magnification.
    apply({ zoom: current.current.zoom, offset: { x: 0, y: 0 } })
  }, [apply, end, viewKey])
  React.useEffect(() => {
    const stage = board.current
    if (!stage) return
    const wheel = (event: WheelEvent) => {
      if ((event.target as Element)?.closest('[data-board-controls]')) return
      event.preventDefault()
      event.stopPropagation()
      if (event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? stage.clientWidth : 1
        panBy(-(event.deltaY || event.deltaX) * unit, 0)
      } else if (event.deltaY) {
        const rect = stage.getBoundingClientRect()
        zoomAt(getWheelZoomFactor(event), { x: event.clientX - rect.left, y: event.clientY - rect.top })
      } else panBy(-event.deltaX, 0)
    }
    stage.addEventListener('wheel', wheel, { passive: false })
    const host = stage.ownerDocument.defaultView
    host?.addEventListener('blur', end)
    const releaseSpace = registerCanvasSpacePan(stage, {
      start() { spaceHeld.current = true; stage.dataset.spacePan = 'true' },
      end() {
        spaceHeld.current = false
        delete stage.dataset.spacePan
        if (pan.current?.space) end()
      },
    })
    return () => {
      stage.removeEventListener('wheel', wheel)
      host?.removeEventListener('blur', end)
      releaseSpace()
      end()
    }
  }, [end, panBy, zoomAt])

  const stageEvents = {
    onPointerDownCapture(event: React.PointerEvent<HTMLDivElement>) {
      const target = event.target as Element
      if (!event.isPrimary || target.closest('[data-board-controls]')) return
      if (pan.current?.space && spaceHeld.current) end()
      if (pan.current) return
      suppressMenu.current = false
      const acrossNodes = isCanvasCapturePanPointer({ button: event.button, spaceHeld: spaceHeld.current })
      if (!acrossNodes && (event.button !== 0 || target.closest('[data-board-node]') || target.closest(CANVAS_INTERACTIVE_TARGET_SELECTOR))) return
      if (event.button !== 2) event.preventDefault()
      event.stopPropagation()
      const point = { x: event.clientX, y: event.clientY }
      lastPointer.current = point
      pan.current = { pointerId: event.pointerId, button: event.button as 0 | 1 | 2, space: spaceHeld.current && event.button === 0,
        start: point, last: point, moved: false }
      event.currentTarget.focus({ preventScroll: true })
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event: React.PointerEvent<HTMLDivElement>) {
      const previous = lastPointer.current
      const cursor = { x: event.clientX, y: event.clientY }
      lastPointer.current = cursor
      if (!pan.current && event.pointerType === 'mouse' && !event.buttons && spaceHeld.current) {
        const start = previous || cursor
        pan.current = { pointerId: event.pointerId, button: 0, space: true, start, last: start, moved: false }
      }
      const p = pan.current
      if (p?.pointerId !== event.pointerId) return
      if (!(p.space && spaceHeld.current) && !isCanvasPanButtonHeld(p.button, event)) { end(); return }
      if (!p.moved && !canvasDragExceededThreshold(p.start.x, p.start.y, event.clientX, event.clientY)) return
      p.moved = true
      if (p.button === 2) suppressMenu.current = true
      event.currentTarget.dataset.panning = 'true'
      panBy(event.clientX - p.last.x, event.clientY - p.last.y)
      p.last = cursor
    },
    onPointerLeave(event: React.PointerEvent) { if (!event.buttons) { lastPointer.current = null; end() } },
    onPointerUp(event: React.PointerEvent) { if (pan.current?.pointerId === event.pointerId) end() },
    onPointerCancel(event: React.PointerEvent) { if (pan.current?.pointerId === event.pointerId) end() },
    onLostPointerCapture(event: React.PointerEvent) { if (pan.current?.pointerId === event.pointerId) end() },
    onContextMenu(event: React.MouseEvent) { if (suppressMenu.current) { event.preventDefault(); suppressMenu.current = false } },
    onAuxClick(event: React.MouseEvent) { if (event.button === 1) event.preventDefault() },
    onFocusCapture(event: React.FocusEvent) {
      const stage = board.current
      const card = (event.target as Element).closest<HTMLElement>('[data-board-node]')
      if (!stage || !card || pan.current) return
      const bounds = stage.getBoundingClientRect()
      const target = (event.target as Element).getBoundingClientRect()
      if (target.right > bounds.left && target.left < bounds.right && target.bottom > bounds.top && target.top < bounds.bottom) return
      const rect = card.getBoundingClientRect()
      panBy(bounds.left + (bounds.width - rect.width) / 2 - rect.left, bounds.top + (bounds.height - rect.height) / 2 - rect.top)
    },
    onKeyDown(event: React.KeyboardEvent) {
      const stage = board.current
      if (event.key === 'Escape' && pan.current) { event.preventDefault(); event.stopPropagation(); end(); return }
      if ((event.ctrlKey || event.metaKey) && ['-', '+', '=', '0'].includes(event.key)) {
        event.preventDefault()
        event.stopPropagation()
        if (event.key === '0') apply(home)
        else zoomAt(event.key === '-' ? 1 / 1.24 : 1.24)
      } else if (event.target === stage && !event.altKey && !event.ctrlKey && !event.metaKey) {
        const directions: Record<string, Point> = { ArrowDown: { x: 0, y: -64 }, ArrowUp: { x: 0, y: 64 }, ArrowLeft: { x: 64, y: 0 }, ArrowRight: { x: -64, y: 0 } }
        const delta = directions[event.key]
        if (delta) { event.preventDefault(); panBy(delta.x, delta.y) }
      }
    },
  }
  return { board, percentage, current, stageEvents, worldPoint, panBy, zoomAt, reset: () => apply(home) }
}
