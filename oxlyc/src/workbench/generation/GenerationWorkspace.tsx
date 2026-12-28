import React from 'react'
import { useTranslation } from 'react-i18next'
import { useWorkbenchStore } from '../workbenchStore'
import { useCanvasFocusMode } from '../generationCanvas/components/canvasFocusMode'
import { alongsidePrompt, assistantFrame, dropPlacement, moveLauncher, readPlacement, savePlacement, type AssistantDock, type AssistantPlacement, type Frame } from './assistantPlacement'
import './generationWorkspace.css'

type GenerationWorkspaceProps = {
  canvas: React.ReactNode
  aiSidebar?: React.ReactNode
  aiLayout?: 'sidebar' | 'overlay'
}

type Gesture = {
  pointerId: number; x: number; y: number; frame: Frame; original: AssistantPlacement; width: number
  kind: 'launcher' | 'move' | 'resize'; fractionX: number; offsetY: number; moved: boolean
}

const arrows: Record<string, AssistantDock> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'top', ArrowDown: 'bottom', Home: 'floating' }
type LayoutStyle = React.CSSProperties & Record<`--${string}`, string | number>

export default function GenerationWorkspace({ canvas, aiSidebar, aiLayout = 'sidebar' }: GenerationWorkspaceProps): React.JSX.Element {
  const { t } = useTranslation()
  const focusMode = useCanvasFocusMode()
  const width = useWorkbenchStore(s => s.assistantWidth)
  const setWidth = useWorkbenchStore(s => s.setAssistantWidth)
  const workspaceRef = React.useRef<HTMLElement>(null)
  const assistantRef = React.useRef<HTMLElement>(null)
  const [area, setArea] = React.useState({ width: 0, height: 0 })
  const [placement, setPlacement] = React.useState(readPlacement)
  const initialWidth = React.useRef(placement.width)
  const [drop, setDrop] = React.useState<AssistantPlacement | null>(null)
  const [launcherDrag, setLauncherDrag] = React.useState<ReturnType<typeof moveLauncher> | null>(null)
  const [capsuleWidth, setCapsuleWidth] = React.useState(0)
  const gesture = React.useRef<Gesture | null>(null)
  const preventClick = React.useRef(false)
  const open = !focusMode && !!aiSidebar && aiLayout === 'sidebar'
  const capsule = !focusMode && !!aiSidebar && !open
  const { dock } = placement
  const launcher = launcherDrag ?? placement.launcher
  const horizontal = dock === 'top' || dock === 'bottom'

  React.useLayoutEffect(() => {
    gesture.current = null
    setDrop(null)
    setLauncherDrag(null)
  }, [open, capsule])

  React.useLayoutEffect(() => {
    if (initialWidth.current !== undefined) setWidth(initialWidth.current)
  }, [setWidth])

  React.useLayoutEffect(() => {
    const el = workspaceRef.current
    if (!el) return
    const measure = () => {
      const w = el.clientWidth, h = el.clientHeight
      if (w && h) setArea(old => old.width === w && old.height === h ? old : { width: w, height: h })
    }
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [])

  React.useLayoutEffect(() => {
    const el = assistantRef.current
    if (!capsule || !el) return
    const measure = () => setCapsuleWidth(Math.ceil(el.getBoundingClientRect().width))
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [capsule])

  const commit = (next: AssistantPlacement) => {
    const saved = open ? { ...next, width: useWorkbenchStore.getState().assistantWidth } : next
    setPlacement(saved)
    savePlacement(saved)
  }
  const frame = assistantFrame(placement, area, width)
  const hint = open && drop && assistantFrame(drop, area, width)
  const relativeFrame = (box: DOMRect): Frame => {
    const workspace = workspaceRef.current!.getBoundingClientRect()
    return { x: box.x - workspace.x, y: box.y - workspace.y, width: box.width, height: box.height }
  }
  const begin = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || !e.isPrimary) return
    gesture.current = null
    preventClick.current = false
    const target = e.target as Element
    const separator = open && target.closest('[data-assistant-resize]')
    const button = capsule && target.closest('.generation-canvas-v2-assistant__launcher')
    const header = open && target.closest('.canvas-assistant__header')
    if (header && target.closest('button,input,select,textarea,a,[role="dialog"],[role="group"]:not([data-assistant-grip])')) return
    const handle = separator || button || header
    if (!handle) return
    const box = e.currentTarget.getBoundingClientRect()
    gesture.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, width, original: placement, moved: false,
      frame: relativeFrame(box), kind: button ? 'launcher' : separator ? 'resize' : 'move',
      fractionX: Math.min(1, Math.max(0, (e.clientX - box.x) / Math.max(1, box.width))),
      offsetY: Math.min(40, Math.max(0, e.clientY - box.y)) }
    handle.setPointerCapture(e.pointerId)
    if (separator || header) {
      e.preventDefault()
      target.closest<HTMLElement>('[data-assistant-grip]')?.focus({ preventScroll: true })
    }
  }

  const positionAt = (e: React.PointerEvent, g: Gesture) => {
    const box = workspaceRef.current!.getBoundingClientRect()
    return dropPlacement(g.original, area, width, { x: e.clientX - box.left, y: e.clientY - box.top }, g)
  }
  const resized = (g: Gesture, dx: number, dy: number): AssistantPlacement => {
    if (dock === 'floating') {
      const w = Math.min(area.width - g.frame.x, Math.max(300, Math.min(600, g.frame.width + dx)))
      const h = Math.min(area.height - g.frame.y, Math.max(270, g.frame.height + dy))
      setWidth(w)
      return { ...g.original, height: h, x: g.frame.x / Math.max(1, area.width - w), y: g.frame.y / Math.max(1, area.height - h) }
    }
    if (dock === 'bottom') {
      const height = Math.min(area.height, g.frame.height - dy)
      return { ...g.original, bottomHeight: height > 96 ? height : undefined }
    }
    if (dock === 'top') return { ...g.original, height: Math.min(area.height, Math.max(270, g.frame.height + dy)) }
    setWidth(g.frame.width + (dock === 'right' ? -dx : dx))
    return g.original
  }
  const move = (e: React.PointerEvent) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.pointerId) return
    const dx = e.clientX - g.x, dy = e.clientY - g.y
    if (!g.moved && Math.hypot(dx, dy) < 4) return
    g.moved = true
    if (g.kind === 'launcher') setLauncherDrag(moveLauncher(area, g.frame, dx, dy))
    else if (g.kind === 'move') setDrop(positionAt(e, g))
    else setPlacement(resized(g, dx, dy))
  }
  const finish = (e: React.PointerEvent, cancelled = false) => {
    const g = gesture.current
    if (!g || e.pointerId !== g.pointerId) return
    gesture.current = null
    setDrop(null)
    if (!g.moved) return
    preventClick.current = true
    if (g.kind === 'launcher') {
      setLauncherDrag(null)
      if (!cancelled) commit({ ...g.original, launcher: moveLauncher(area, g.frame, e.clientX - g.x, e.clientY - g.y) })
      return
    }
    if (cancelled) { setWidth(g.width); setPlacement(g.original); return }
    commit(g.kind === 'move' ? positionAt(e, g) : resized(g, e.clientX - g.x, e.clientY - g.y))
  }
  const keyInput = (e: React.KeyboardEvent<HTMLElement>) => {
    const target = e.target as HTMLElement
    const direction = arrows[e.key]
    const button = capsule && target.closest('.generation-canvas-v2-assistant__launcher')
    const grip = open && target.closest('[data-assistant-grip]')
    if (!direction || (!button && !grip)) return
    e.preventDefault()
    e.stopPropagation()
    if (button) {
      const step = e.shiftKey ? 40 : 12
      const dx = direction === 'left' ? -step : direction === 'right' ? step : 0
      const dy = direction === 'top' ? -step : direction === 'bottom' ? step : 0
      const point = e.key === 'Home' ? { x: 0.5, y: 0.5 } : moveLauncher(area, relativeFrame(e.currentTarget.getBoundingClientRect()), dx, dy)
      commit({ ...placement, launcher: point })
    } else {
      commit({ ...placement, dock: direction, ...(e.key === 'Home' && { x: 0.5, y: 0.5 }) })
    }
  }

  const style: LayoutStyle = {
    '--assistant-bottom-min': (placement.bottomHeight ?? 0) + 'px', '--workspace-height': area.height + 'px',
    '--assistant-width': frame.width + 'px', '--assistant-height': frame.height + 'px',
    '--assistant-left': frame.x + 'px', '--assistant-top': frame.y + 'px',
    '--capsule-right-space': capsule ? capsuleWidth + 12 + 'px' : '0px',
  }
  const launcherStyle: LayoutStyle | undefined = capsule && typeof launcher === 'object'
    ? { '--capsule-x': launcher.x * 100 + '%', '--capsule-y': launcher.y * 100 + '%' } : undefined
  if (open && dock === 'floating') {
    const { chat, editor } = alongsidePrompt(placement, area, width)
    Object.assign(style, {
      '--prompt-chat-left': chat.x + 'px', '--prompt-chat-top': chat.y + 'px', '--prompt-chat-width': chat.width + 'px', '--prompt-chat-height': chat.height + 'px',
      '--prompt-safe-inset': [editor.y, area.width - editor.x - editor.width, area.height - editor.y - editor.height, editor.x].map(n => Math.max(0, n) + 'px').join(' '),
    })
  }

  return <section ref={workspaceRef} className="workbench-generation" style={style}
    data-has-ai={!!aiSidebar} data-ai-layout={aiSidebar ? aiLayout : 'none'}
    data-assistant-state={open ? 'open' : capsule ? 'capsule' : 'hidden'} data-assistant-dock={dock}
    data-launcher-position={capsule ? typeof launcher === 'string' ? launcher : 'free' : undefined}
    aria-label={t('generationCommon.workspace.aria')}>
    <div className="workbench-generation__canvas">{canvas}</div>
    {!focusMode && aiSidebar && <aside ref={assistantRef} className="workbench-generation__ai" style={launcherStyle}
      aria-label={t('generationCommon.workspace.assistantSidebar')} onPointerDown={begin} onPointerMove={move}
      onPointerUp={e => finish(e)} onPointerCancel={e => finish(e, true)} onLostPointerCapture={e => finish(e, true)}
      onKeyDown={keyInput} onClickCapture={e => { if (e.detail && preventClick.current) { preventClick.current = false; e.preventDefault(); e.stopPropagation() } }}>
      {open && <div data-assistant-resize="" role="separator" aria-orientation={horizontal ? 'horizontal' : 'vertical'}
        aria-label={t(horizontal || dock === 'floating' ? 'generationCommon.workspace.resizeAssistantPanel' : 'generationCommon.workspace.resizeAssistant')} />}
      {aiSidebar}
    </aside>}
    {hint && <div className="workbench-generation__drop" aria-hidden="true"
      style={{ left: hint.x, top: hint.y, width: hint.width, height: hint.height }} />}
  </section>
}
