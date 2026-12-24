import React from 'react'
import type { AssetRef } from '../../../assets/assetTypes'
import { useCanvasPointerInteractions } from '../useCanvasPointerInteractions'
import { canvasDragExceededThreshold } from '../canvasPointerGestureModel'
import { layoutOrbBoard, normalizeOrbBoard, type BoardPoint, type OrbBoardState } from './orbBoardModel'
import type { OrbView } from './orbPreferences'

const ignoreEdge = () => {}
export function useOrbBoard(storageKey: string, assets: AssetRef[], view: Exclude<OrbView, 'all'>) {
  const [state, setState] = React.useState<OrbBoardState>(() => {
    try { return normalizeOrbBoard(JSON.parse(localStorage.getItem(storageKey) || 'null')) } catch { return normalizeOrbBoard(null) }
  })
  const current = React.useRef(state)
  const stage = React.useRef<HTMLDivElement>(null)
  const [size, setSize] = React.useState({ width: 0, height: 0 })
  const [selected, setSelected] = React.useState<Set<string>>(() => new Set())
  const [history, setHistory] = React.useState<OrbBoardState[]>([])
  const [future, setFuture] = React.useState<OrbBoardState[]>([])
  const layout = React.useMemo(() => layoutOrbBoard(assets, view, state.positions), [assets, view, state.positions])
  const zoomRef = React.useRef(state.zoom)
  const offsetRef = React.useRef(state.offset)
  const gesture = React.useRef<{ id: number; capture: Element; start: BoardPoint; initial: OrbBoardState; positions: Record<string, BoardPoint> } | null>(null)
  const pending = React.useRef<number | null>(null)
  const update = React.useCallback((next: OrbBoardState) => {
    current.current = next
    zoomRef.current = next.zoom
    offsetRef.current = next.offset
    if (pending.current === null) pending.current = requestAnimationFrame(() => { pending.current = null; setState(current.current) })
  }, [])
  const remember = React.useCallback((previous: OrbBoardState) => {
    setHistory((items) => [...items.slice(-29), previous]); setFuture([])
  }, [])
  const commit = (next: OrbBoardState) => { remember(current.current); update(next) }
  const undo = () => {
    const previous = history.at(-1)
    if (!previous) return
    const present = current.current
    setFuture((items) => [...items, present]); setHistory((items) => items.slice(0, -1)); update(previous)
  }
  const redo = () => {
    const next = future.at(-1)
    if (!next) return
    const present = current.current
    setHistory((items) => [...items, present]); setFuture((items) => items.slice(0, -1)); update(next)
  }
  const setViewport = React.useCallback<React.Dispatch<React.SetStateAction<{ zoom: number; offset: BoardPoint }>>>((value) => {
    const next = typeof value === 'function' ? value(current.current) : value
    update({ ...current.current, ...next })
  }, [update])
  const clearSelection = React.useCallback(() => setSelected(new Set()), [])
  const selectNodesInRect = React.useCallback((rect: { x1: number; y1: number; x2: number; y2: number }, _categoryId?: string, additive?: boolean) => {
    const left = Math.min(rect.x1, rect.x2), top = Math.min(rect.y1, rect.y2)
    const right = Math.max(rect.x1, rect.x2), bottom = Math.max(rect.y1, rect.y2)
    const ids = layout.nodes.filter(({ position: p, width, height }) => p.x <= right && p.x + width >= left && p.y <= bottom && p.y + height >= top).map(({ asset }) => asset.id)
    setSelected((previous) => new Set([...(additive ? previous : []), ...ids]))
  }, [layout.nodes])
  const interactions = useCanvasPointerInteractions({ readOnly: false, stageRef: stage, zoomRef, offsetRef, setViewport,
    activeCategoryId: storageKey, clearSelection, selectNodesInRect, setContextNodeMenu: ignoreEdge, setActiveEdge: ignoreEdge, activeEdgeId: null })
  React.useEffect(() => {
    const save = () => { try { localStorage.setItem(storageKey, JSON.stringify(current.current)) } catch { /* Keep session layout if storage is full. */ } }
    window.addEventListener('pagehide', save)
    return () => { save(); window.removeEventListener('pagehide', save); if (pending.current !== null) cancelAnimationFrame(pending.current) }
  }, [storageKey])
  React.useEffect(() => {
    const timer = setTimeout(() => { try { localStorage.setItem(storageKey, JSON.stringify(current.current)) } catch { /* Session remains usable. */ } }, 300)
    return () => clearTimeout(timer)
  }, [state, storageKey])
  React.useLayoutEffect(() => {
    const el = stage.current
    if (!el) return
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    observer.observe(el); return () => observer.disconnect()
  }, [])
  const end = React.useCallback(() => {
    const previous = gesture.current
    gesture.current = null
    stage.current?.removeAttribute('data-dragging')
    if (previous?.capture.hasPointerCapture(previous.id)) previous.capture.releasePointerCapture(previous.id)
    if (previous && current.current.positions !== previous.initial.positions) remember(previous.initial)
  }, [remember])
  React.useEffect(() => {
    window.addEventListener('blur', end)
    return () => window.removeEventListener('blur', end)
  }, [end])
  const begin = (event: React.PointerEvent, node: { id: string; position: BoardPoint }) => {
    if (gesture.current || event.button !== 0) return
    event.preventDefault(); event.stopPropagation(); stage.current?.focus({ preventScroll: true })
    const ids = event.shiftKey ? new Set([...selected, node.id]) : selected.has(node.id) ? selected : new Set([node.id])
    setSelected(ids)
    // A child such as the waveform can own the click while its drag bubbles up.
    const capture = event.target instanceof Element && event.target.hasPointerCapture(event.pointerId) ? event.target : event.currentTarget
    gesture.current = { id: event.pointerId, capture, start: { x: event.clientX, y: event.clientY }, initial: current.current,
      positions: Object.fromEntries(layout.nodes.filter(({ asset }) => ids.has(asset.id)).map(({ asset, position }) => [asset.id, position])) }
    stage.current?.setAttribute('data-dragging', 'true')
    capture.setPointerCapture(event.pointerId)
  }
  const move = (event: React.PointerEvent) => {
    const drag = gesture.current
    if (!drag || event.pointerId !== drag.id) return
    if (stage.current?.hasAttribute('data-panning')) { end(); return }
    if (current.current.positions === drag.initial.positions &&
      !canvasDragExceededThreshold(drag.start.x, drag.start.y, event.clientX, event.clientY)) return
    const dx = (event.clientX - drag.start.x) / drag.initial.zoom, dy = (event.clientY - drag.start.y) / drag.initial.zoom
    update({ ...current.current, positions: { ...current.current.positions,
      ...Object.fromEntries(Object.entries(drag.positions).map(([id, p]) => [id, { x: p.x + dx, y: p.y + dy }])) } })
  }
  return { state, current, update, commit, undo, redo, canUndo: history.length > 0, canRedo: future.length > 0,
    stage, size, layout, selected, setSelected, clearSelection, zoomRef, offsetRef, begin, move, end, interactions }
}
