import React from 'react'
import { useTranslation } from 'react-i18next'
import type { CanvasViewportSource } from './canvasViewportCommitter'
import { CANVAS_INTERACTIVE_TARGET_SELECTOR } from './canvasPointerGestureModel'
import type { EndTimeScene } from './endTime/endTimeScene'
import './canvasEndTime.css'

const BLOCKED_TARGET = `${CANVAS_INTERACTIVE_TARGET_SELECTOR}, [data-canvas-pointer-lock="true"], [role="dialog"], [contenteditable="true"]`
const COVERING_OVERLAY = '[data-canvas-orb-board], [role="dialog"][aria-modal="true"]'

export type EndTimeViewControl = { adjust: () => void }

/** Passive during editing; camera gestures belong to an explicit adjustment surface. */
export function CanvasEndTimeBackground({ zoom, offset, liveViewport, onViewControlChange }: {
  zoom: number
  offset: { x: number; y: number }
  liveViewport?: CanvasViewportSource
  onViewControlChange?: (control: EndTimeViewControl | null) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const canvasRef = React.useRef<HTMLCanvasElement>(null)
  const sceneRef = React.useRef<EndTimeScene | null>(null)
  const viewportRef = React.useRef({ zoom, offset })
  const [status, setStatus] = React.useState<'loading' | 'ready' | 'unavailable'>('loading')
  const [adjusting, setAdjusting] = React.useState(false)
  const cameraSurfaceRef = React.useRef<HTMLDivElement>(null)
  const cameraToolbarRef = React.useRef<HTMLDivElement>(null)
  const dragRef = React.useRef<{ id: number; x: number; y: number } | null>(null)
  const instructionId = React.useId()
  const finishAdjusting = React.useCallback(() => {
    const drag = dragRef.current
    const surface = cameraSurfaceRef.current
    if (drag && surface?.hasPointerCapture(drag.id)) surface.releasePointerCapture(drag.id)
    dragRef.current = null
    setAdjusting(false)
    canvasRef.current?.closest('.generation-canvas-v2__main')
      ?.querySelector<HTMLButtonElement>('[data-canvas-appearance-trigger="true"]')?.focus({ preventScroll: true })
  }, [])

  React.useLayoutEffect(() => {
    if (status !== 'ready' || !sceneRef.current) {
      onViewControlChange?.(null)
      return
    }
    let active = true
    onViewControlChange?.({ adjust: () => {
      if (active && sceneRef.current) setAdjusting(true)
    } })
    return () => {
      active = false
      onViewControlChange?.(null)
    }
  }, [status, onViewControlChange])

  React.useEffect(() => {
    const surface = cameraSurfaceRef.current
    if (!adjusting || !surface) return
    sceneRef.current?.setPointer(0, 0)
    surface.focus({ preventScroll: true })
    const onWheel = (event: WheelEvent) => {
      event.preventDefault()
      event.stopPropagation()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1
      sceneRef.current?.dolly(Math.max(-600, Math.min(600, event.deltaY * unit)))
    }
    const onKey = (event: KeyboardEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-end-time-interaction="true"]')) return
      // Do not send editing shortcuts (Delete, paste, Space-pan) to the underlying nodes.
      event.stopImmediatePropagation()
      if (event.key === 'Tab') {
        event.preventDefault()
        const stops = [surface, ...Array.from(cameraToolbarRef.current?.querySelectorAll<HTMLButtonElement>('button') ?? [])]
        const current = stops.indexOf(document.activeElement as HTMLDivElement | HTMLButtonElement)
        stops[(current + (event.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus({ preventScroll: true })
        return
      }
      if ((event.key === 'Enter' || event.key === ' ') && event.target.closest('button')) return
      event.preventDefault()
      if (event.key === 'Escape') finishAdjusting()
      else if (event.key === 'ArrowLeft') sceneRef.current?.orbit(-28, 0)
      else if (event.key === 'ArrowRight') sceneRef.current?.orbit(28, 0)
      else if (event.key === 'ArrowUp') sceneRef.current?.orbit(0, -28)
      else if (event.key === 'ArrowDown') sceneRef.current?.orbit(0, 28)
      else if (event.key === '+' || event.key === '=') sceneRef.current?.dolly(-100)
      else if (event.key === '-') sceneRef.current?.dolly(100)
    }
    const cancelDrag = () => {
      const pointer = dragRef.current
      dragRef.current = null
      if (pointer && surface.hasPointerCapture(pointer.id)) surface.releasePointerCapture(pointer.id)
    }
    surface.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', cancelDrag)
    return () => {
      cancelDrag()
      surface.removeEventListener('wheel', onWheel)
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', cancelDrag)
    }
  }, [adjusting, finishAdjusting])

  React.useLayoutEffect(() => {
    viewportRef.current = { zoom, offset }
    if (!liveViewport) sceneRef.current?.setViewport({ ...offset, zoom })
  }, [zoom, offset, liveViewport])

  React.useEffect(() => {
    const canvas = canvasRef.current
    const stage = canvas?.closest<HTMLElement>('.generation-canvas-v2__stage')
    if (!canvas || !stage) return
    let cancelled = false
    let held = false
    let covered = Boolean(document.querySelector(COVERING_OVERLAY))
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const syncPlayback = () => sceneRef.current?.setPlaying(document.hasFocus() && !reducedMotion.matches && !held && !covered)
    const syncViewport = () => {
      const current = liveViewport?.read() ?? viewportRef.current
      // Reduced motion stops ambient animation, never an intentional viewport gesture.
      sceneRef.current?.setViewport({ ...current.offset, zoom: current.zoom })
    }
    const resize = () => {
      const { clientWidth, clientHeight } = stage
      canvas.toggleAttribute('data-stacked', clientWidth < clientHeight * 1.28 || clientWidth < 680)
      sceneRef.current?.resize(clientWidth, clientHeight)
    }
    const fail = () => {
      if (cancelled) return
      canvas.removeEventListener('webglcontextlost', fail)
      sceneRef.current?.dispose()
      sceneRef.current = null
      setAdjusting(false)
      setStatus('unavailable')
    }
    const onReducedMotion = () => {
      sceneRef.current?.setPointer(0, 0)
      syncViewport()
      syncPlayback()
    }
    const onMove = (event: PointerEvent) => {
      if (reducedMotion.matches || held || covered || event.buttons || !(event.target instanceof Element) || event.target.closest(BLOCKED_TARGET)) return
      const rect = stage.getBoundingClientRect()
      if (rect.width && rect.height) sceneRef.current?.setPointer((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2)
    }
    const onLeave = () => sceneRef.current?.setPointer(0, 0)
    const onDown = () => { held = true; syncPlayback() }
    const onUp = () => { if (held) { held = false; syncPlayback() } }
    const onBlur = () => {
      held = false
      sceneRef.current?.setPlaying(false)
    }
    const overlayObserver = new MutationObserver(records => {
      // Full-screen media/dialogs also occlude the canvas without changing its intersection.
      const changed = records.some(record => [...record.addedNodes, ...record.removedNodes].some(node =>
        node instanceof Element && (node.matches(COVERING_OVERLAY) || node.querySelector(COVERING_OVERLAY))))
      if (changed) { covered = Boolean(document.querySelector(COVERING_OVERLAY)); syncPlayback() }
    })
    const observer = new ResizeObserver(resize)
    observer.observe(stage)
    overlayObserver.observe(document.body, { childList: true, subtree: true })
    const unsubscribe = liveViewport?.subscribe(syncViewport)
    reducedMotion.addEventListener('change', onReducedMotion)
    canvas.addEventListener('webglcontextlost', fail)
    stage.addEventListener('pointermove', onMove, { passive: true })
    stage.addEventListener('pointerleave', onLeave, { passive: true })
    stage.addEventListener('pointerdown', onDown, { passive: true, capture: true })
    window.addEventListener('pointerup', onUp, true)
    window.addEventListener('pointercancel', onUp, true)
    window.addEventListener('blur', onBlur)
    window.addEventListener('focus', syncPlayback)
    setStatus('loading')
    void import('./endTime/endTimeScene').then(({ createEndTimeScene }) => {
      if (cancelled) return
      sceneRef.current = createEndTimeScene(canvas, { maxFps: 30, onError: fail })
      sceneRef.current.setMode('canvas')
      sceneRef.current.setIntensity(.85)
      sceneRef.current.setTime(.15)
      resize()
      syncViewport()
      syncPlayback()
      setStatus('ready')
    }).catch(error => {
      if (!cancelled) { console.warn('[canvas:end-time] 3D background unavailable', error); fail() }
    })
    return () => {
      cancelled = true
      unsubscribe?.()
      observer.disconnect()
      overlayObserver.disconnect()
      reducedMotion.removeEventListener('change', onReducedMotion)
      canvas.removeEventListener('webglcontextlost', fail)
      stage.removeEventListener('pointermove', onMove)
      stage.removeEventListener('pointerleave', onLeave)
      stage.removeEventListener('pointerdown', onDown, true)
      window.removeEventListener('pointerup', onUp, true)
      window.removeEventListener('pointercancel', onUp, true)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('focus', syncPlayback)
      sceneRef.current?.dispose()
      sceneRef.current = null
    }
  }, [liveViewport])

  return <>
    <div className="canvas-end-time" data-end-time-status={status}>
      <canvas ref={canvasRef} aria-hidden="true" />
      {status === 'unavailable' && <span className="canvas-end-time__unavailable" role="status">
        {t('generationCommon.canvasAppearance.endTimeUnavailable')}
      </span>}
    </div>
    {status === 'ready' && adjusting && <>
      <div
        ref={cameraSurfaceRef}
        className="canvas-end-time__camera-surface"
        data-end-time-interaction="true" data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
        role="region" tabIndex={0}
        aria-label={t('generationCommon.canvasAppearance.endTimeAdjust')}
        aria-describedby={instructionId}
        onPointerDown={event => {
          event.preventDefault()
          event.stopPropagation()
          if (event.button !== 0 || dragRef.current) return
          event.currentTarget.focus({ preventScroll: true })
          dragRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={event => {
          event.stopPropagation()
          const drag = dragRef.current
          if (!drag || drag.id !== event.pointerId) return
          sceneRef.current?.orbit(event.clientX - drag.x, event.clientY - drag.y)
          drag.x = event.clientX
          drag.y = event.clientY
        }}
        onPointerUp={event => {
          event.stopPropagation()
          if (dragRef.current?.id !== event.pointerId) return
          dragRef.current = null
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={event => { event.stopPropagation(); dragRef.current = null }}
        onLostPointerCapture={() => { dragRef.current = null }}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
        onDragOver={event => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'none' }}
        onDrop={event => { event.preventDefault(); event.stopPropagation() }}
      />
      <div ref={cameraToolbarRef} className="canvas-end-time__camera-toolbar" data-adjusting="true"
        data-end-time-interaction="true" data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
        role="toolbar" aria-label={t('generationCommon.canvasAppearance.endTimeAdjust')}
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onContextMenu={event => { event.preventDefault(); event.stopPropagation() }}
        onDragOver={event => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'none' }}
        onDrop={event => { event.preventDefault(); event.stopPropagation() }}>
        <span id={instructionId}>{t('generationCommon.canvasAppearance.endTimeAdjustHint')}</span>
        <button type="button" onClick={() => sceneRef.current?.resetCamera()}>
          {t('generationCommon.canvasAppearance.endTimeReset')}
        </button>
        <button type="button" onClick={finishAdjusting}>
          {t('generationCommon.canvasAppearance.endTimeDone')}
        </button>
      </div>
    </>}
  </>
}
