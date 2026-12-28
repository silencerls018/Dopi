import React from 'react'
import { useCanvasPerformanceStore } from '../../../media/canvasPerformanceStore'
import { CANVAS_INTERACTIVE_TARGET_SELECTOR, canvasDragExceededThreshold } from './canvasPointerGestureModel'
import { blowStarWind, createStarWindField, resetStarWind, rippleStarWind, stepStarWind } from './canvasStarWindModel'
import './canvasStarWind.css'

const INTERACTIVE = `${CANVAS_INTERACTIVE_TARGET_SELECTOR}, .orb-board-node, .generation-canvas-v2__group-box, [data-board-controls], a, audio, video, [contenteditable="true"], [role="dialog"], [role="listbox"]`
const GESTURE = '[data-panning], [data-space-pan], [data-viewport-moving="true"], [data-dragging="true"]'

export function CanvasStarWind(): React.JSX.Element {
  const baseRef = React.useRef<HTMLCanvasElement>(null)
  const motionRef = React.useRef<HTMLCanvasElement>(null)
  React.useEffect(() => {
    const base = baseRef.current, motion = motionRef.current
    const stage = base?.parentElement?.parentElement
    const baseCtx = base?.getContext('2d'), ctx = motion?.getContext('2d')
    if (!base || !motion || !stage || !baseCtx || !ctx) return
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let field = createStarWindField(0, 0), width = 0, height = 0, frame = 0, lastDraw = 0
    let visible = true, held = false, blockedUntil = 0
    let previous: { x: number; y: number; time: number } | null = null
    let press: { x: number; y: number; id: number; time: number; dragged: boolean } | null = null
    let dirty: { x: number; y: number; width: number; height: number } | null = null
    const allowed = () => visible && !document.hidden && !reduced.matches && !held
      && !useCanvasPerformanceStore.getState().enabled && !stage.matches(GESTURE)
      && performance.now() >= blockedUntil
    const emptyTarget = (target: EventTarget | null) => target instanceof Element && stage.contains(target)
      && !target.closest(INTERACTIVE)
      && (!target.closest('[data-canvas-pointer-lock="true"]') || target.closest('[data-canvas-pointer-lock="true"]') === stage)
    const clear = () => { if (dirty) { ctx.clearRect(dirty.x, dirty.y, dirty.width, dirty.height); dirty = null } }
    const stop = () => {
      cancelAnimationFrame(frame); frame = 0; lastDraw = 0; previous = null
      resetStarWind(field); clear()
    }
    const reset = () => { press = null; held = false; stop() }
    const draw = () => {
      clear()
      if (!field.active.size) return
      let left = width, top = height, right = 0, bottom = 0
      ctx.fillStyle = '#82cfb6'
      for (const p of field.active) {
        const displacement = Math.hypot(p.dx, p.dy)
        const brightness = Math.min(.9, displacement / 15 + p.glow * .6)
        left = Math.min(left, p.x - 18); top = Math.min(top, p.y - 18)
        right = Math.max(right, p.x + 18); bottom = Math.max(bottom, p.y + 18)
        if (displacement > 3) for (let step = 1; step <= 3; step++) {
          ctx.globalAlpha = brightness * (.12 + .09 * step)
          ctx.fillRect(p.x + p.dx * step / 4 - .8, p.y + p.dy * step / 4 - .8, 1.6, 1.6)
        }
        ctx.globalAlpha = Math.min(1, displacement / .6 + p.glow) * (.25 + brightness * .65)
        const size = 1.8 + brightness * .8
        ctx.fillRect(p.x + p.dx - size / 2, p.y + p.dy - size / 2, size, size)
      }
      ctx.globalAlpha = 1
      dirty = { x: left, y: top, width: right - left, height: bottom - top }
    }
    const animate = (time: number) => {
      frame = 0
      if (!allowed()) { stop(); return }
      const moving = stepStarWind(field, (time - (lastDraw || time - 16)) / 1000)
      lastDraw = time; draw()
      if (moving) frame = requestAnimationFrame(animate)
      else lastDraw = 0
    }
    const wake = () => { if (!frame && allowed()) { lastDraw = 0; frame = requestAnimationFrame(animate) } }
    const position = (event: PointerEvent) => {
      const rect = stage.getBoundingClientRect()
      return { x: event.clientX - rect.left, y: event.clientY - rect.top, time: performance.now() }
    }
    const move = (event: PointerEvent) => {
      const point = position(event)
      if (press && canvasDragExceededThreshold(press.x, press.y, point.x, point.y)) press.dragged = true
      if (!allowed() || event.buttons || event.pointerType === 'touch') { stop(); return }
      if (!emptyTarget(event.target)) { previous = null; return }
      if (previous) { blowStarWind(field, previous, point, point.time - previous.time); wake() }
      previous = point
    }
    const down = (event: PointerEvent) => {
      const clickable = allowed() && event.button === 0 && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey && emptyTarget(event.target)
      stop(); held = true
      press = clickable ? { ...position(event), id: event.pointerId, dragged: false } : null
    }
    const up = (event: PointerEvent) => {
      const start = press; press = null; held = false; previous = null
      if (!start || start.id !== event.pointerId || start.dragged || event.button !== 0 || !emptyTarget(event.target)) return
      const point = position(event)
      if (point.time - start.time > 450 || canvasDragExceededThreshold(start.x, start.y, point.x, point.y) || !allowed()) return
      rippleStarWind(field, point); wake()
    }
    const leave = () => { previous = null; if (!held) press = null }
    const quiet = () => { blockedUntil = performance.now() + 180; reset() }
    const resize = () => {
      reset(); width = base.clientWidth; height = base.clientHeight
      const dpr = Math.min(devicePixelRatio || 1, 1.5)
      for (const canvas of [base, motion]) { canvas.width = Math.max(1, Math.round(width * dpr)); canvas.height = Math.max(1, Math.round(height * dpr)) }
      baseCtx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      field = createStarWindField(width, height)
      baseCtx.fillStyle = 'rgba(45, 212, 191, .24)'
      for (const p of field.points) baseCtx.fillRect(p.x - .8, p.y - .8, 1.6, 1.6)
    }
    const resizeObserver = new ResizeObserver(resize)
    const intersection = new IntersectionObserver(entries => { visible = entries[0].isIntersecting; if (!visible) reset() })
    const gestureObserver = new MutationObserver(() => { if (stage.matches(GESTURE)) quiet() })
    gestureObserver.observe(stage, { attributes: true, attributeFilter: ['data-panning', 'data-space-pan', 'data-viewport-moving', 'data-dragging'] })
    const unsubscribe = useCanvasPerformanceStore.subscribe(state => { if (state.enabled) reset() })
    // Capture only observes gestures; canvas selection, menus and dragging retain their events.
    stage.addEventListener('pointermove', move, { capture: true, passive: true })
    stage.addEventListener('pointerdown', down, { capture: true, passive: true })
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', reset, true)
    window.addEventListener('blur', reset)
    stage.addEventListener('pointerleave', leave)
    stage.addEventListener('wheel', quiet, { capture: true, passive: true })
    stage.addEventListener('keydown', quiet, true)
    document.addEventListener('visibilitychange', reset)
    reduced.addEventListener('change', reset)
    resizeObserver.observe(base); intersection.observe(base); resize()
    return () => {
      reset(); unsubscribe(); resizeObserver.disconnect(); intersection.disconnect(); gestureObserver.disconnect()
      stage.removeEventListener('pointermove', move, true); stage.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true); window.removeEventListener('pointercancel', reset, true)
      window.removeEventListener('blur', reset); stage.removeEventListener('pointerleave', leave)
      stage.removeEventListener('wheel', quiet, true); stage.removeEventListener('keydown', quiet, true)
      document.removeEventListener('visibilitychange', reset); reduced.removeEventListener('change', reset)
      base.width = base.height = motion.width = motion.height = 0
    }
  }, [])
  return <div className="canvas-star-wind" aria-hidden="true">
    <canvas ref={baseRef} className="canvas-star-wind__base" />
    <canvas ref={motionRef} className="canvas-star-wind__motion" />
  </div>
}
