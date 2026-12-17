import React from 'react'
import { createPortal } from 'react-dom'
import { IconArrowsDiagonal, IconCheck, IconChevronDown, IconMessageCircle, IconPhoto, IconWand, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { canvasChatAgents } from '../../agent/nativeCanvasAgents'
import hermesLogo from '../../../../assets/account-login/hermes.png'
import type { NativeCanvasAgent } from '../../agent/nativeCanvasClient'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { PetNodePreview } from './PetNodePreview'
import { PET_NAME } from './petWords'
import { petCueLabel, petWorkLabel, petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import './petDialog.css'

type Backend = 'hermes' | NativeCanvasAgent
type AgentProps = { current: Backend; disabled: boolean; onPick: (value: Backend) => void }
const agents = [{ id: 'hermes', name: 'Hermes', logo: hermesLogo, supported: true }, ...canvasChatAgents] as const

// Use the pet's position just once, when opening. Walking must never move
// an answer button under the pointer or pull the composer away from the user.
export function PetDialog({ actor, close, children, history, reply = false }: {
  actor: HTMLButtonElement; close: () => void; children: React.ReactNode; history: boolean; reply?: boolean
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest<HTMLElement>('.workbench-generation__canvas')
  const ref = React.useRef<HTMLDivElement>(null)
  const fit = React.useRef<() => void>()
  React.useLayoutEffect(() => {
    const panel = ref.current
    if (!host || !panel) return
    let pinned: { x: number; y: number; width: number; manual: boolean } | undefined
    let anchorX = 0, anchorY = 0
    const origin = actor.style.transform
    const layer = actor.closest<HTMLElement>('[data-pet-layer]')
    const moving = () => layer?.hidden || actor.style.transform !== origin || actor.matches('[data-pet-pose="walk"], [data-carrying]')
    const movement = new MutationObserver(() => {
      if (moving()) detach()
    })
    const detach = () => {
      movement.disconnect()
      delete panel.dataset.tail
    }
    let drag: { id: number; x: number; y: number; left: number; top: number; scale: number } | undefined
    let maxX = 0, maxY = 0
    const movePanel = (x: number, y: number) => {
      panel.style.left = Math.max(8, Math.min(maxX, x)) + 'px'
      panel.style.top = Math.max(8, Math.min(maxY, y)) + 'px'
    }
    const position = () => {
      if (!host.clientWidth || !host.clientHeight) return
      let width = pinned?.width ?? (reply ? 330 : 390)
      if (!pinned) {
        const r = actor.getBoundingClientRect(), root = host.getBoundingClientRect()
        if (!root.width || !root.height) return
        const scale = root.width / host.clientWidth
        anchorX = r.width ? (r.left + r.width / 2 - root.left) / scale : host.clientWidth - 12
        anchorY = r.width ? (r.top + r.height / 2 - root.top) / scale : host.clientHeight - 120
        const room = Math.max(anchorX, host.clientWidth - anchorX) - 75
        if (room >= 272) width = Math.min(width, room)
      }
      panel.style.maxHeight = Math.max(0, host.clientHeight - 16) + 'px'
      panel.style.setProperty('--pet-fit', panel.style.maxHeight)
      const wide = Math.max(0, Math.min(width, host.clientWidth - 16))
      panel.style.width = wide + 'px'
      panel.dataset.compact = String(host.clientHeight < 280 || wide < (reply ? 272 : 340))
      const w = panel.offsetWidth, h = panel.offsetHeight
      maxX = host.clientWidth - w - 8
      maxY = host.clientHeight - h - 8
      // A first message grows the panel. Keep the canvas controls clear
      // unless the user deliberately drags the window to the bottom.
      const gap = !pinned?.manual && host.clientHeight >= h + 140 ? 68 : 8
      if (!pinned) {
        const left = anchorX > host.clientWidth / 2
        const sideX = left ? anchorX - w - 67 : anchorX + 67
        const above = sideX < 8 || sideX + w > host.clientWidth - 8
        const below = above && anchorY < host.clientHeight / 2
        const preferredY = above ? (below ? anchorY + 64 : anchorY - h - 90) : anchorY - h + 54
        const x = Math.max(8, Math.min(maxX, above ? anchorX - w / 2 : sideX))
        pinned = { x, y: preferredY, width, manual: false }
        if (!moving() && actor.offsetWidth) {
          panel.dataset.tail = above ? (below ? 'top' : 'bottom') : left ? 'right' : 'left'
          movement.observe(actor, { attributes: true, attributeFilter: ['style', 'data-pet-pose', 'data-carrying'] })
          if (layer) movement.observe(layer, { attributes: true, attributeFilter: ['hidden'] })
        }
      }
      movePanel(pinned.x, Math.max(gap, Math.min(host.clientHeight - h - gap, pinned.y)))
      if (panel.dataset.tail) {
        const vertical = panel.dataset.tail === 'top' || panel.dataset.tail === 'bottom'
        const offset = vertical ? anchorX - panel.offsetLeft : anchorY - panel.offsetTop
        panel.style.setProperty('--tail', Math.max(24, Math.min((vertical ? w : h) - 24, offset)) + 'px')
      }
    }
    // Only the title is a handle. Keep the composer focused, including when
    // dragging across the stage or beyond the window with a pen or mouse.
    const start = (event: PointerEvent) => {
      if (drag || !event.isPrimary || event.button !== 0 || !(event.target instanceof Element) ||
          !event.target.closest('.pet-dialog__title')) return
      const trigger = event.target.closest('button')
      if (trigger && !trigger.hasAttribute('data-pet-agent')) return
      // A click opens the agent list. A drag anywhere on its label still
      // moves the window, with pointer-up redirected to the panel.
      if (trigger) trigger.setPointerCapture(event.pointerId)
      else { event.preventDefault(); panel.setPointerCapture(event.pointerId) }
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: panel.offsetLeft, top: panel.offsetTop,
        scale: host.getBoundingClientRect().width / host.clientWidth || 1 }
    }
    const move = (event: PointerEvent) => {
      if (!pinned || drag?.id !== event.pointerId) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!panel.hasAttribute('data-moving')) {
        if (Math.hypot(dx, dy) < 3) return
        panel.setPointerCapture(event.pointerId)
        panel.dataset.moving = ''
        pinned.manual = true
        detach()
      }
      pinned.x = drag.left + dx / drag.scale
      pinned.y = drag.top + dy / drag.scale
      movePanel(pinned.x, pinned.y)
    }
    const end = (event: PointerEvent) => {
      if (event.pointerId !== drag?.id || panel.hasPointerCapture(event.pointerId)) return
      drag = undefined
      delete panel.dataset.moving
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    panel.addEventListener('pointerdown', start, options)
    panel.addEventListener('pointermove', move, options)
    panel.addEventListener('lostpointercapture', end, options)
    fit.current = position
    position()
    const resize = new ResizeObserver(position)
    resize.observe(host)
    resize.observe(panel)
    return () => { fit.current = undefined; controller.abort(); resize.disconnect(); movement.disconnect() }
  }, [actor, host, reply])
  // Sending the first message turns the compact input into a conversation.
  // Fit that change before paint without replacing the user's drag anchor.
  React.useLayoutEffect(() => { if (history) fit.current?.() }, [history])
  if (!host) return null
  return createPortal(<div ref={ref} data-pet-chat={reply ? undefined : ''} data-pet-reply={reply ? '' : undefined}
    className="pet-dialog" role="dialog" aria-label={(en ? 'Canvas assistant · ' : '画布助手 · ') + PET_NAME}
    data-history={!reply && history} data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
      event.stopPropagation()
      if (ref.current?.querySelector('[data-pet-picker]')) {
        ref.current.querySelector<HTMLButtonElement>('[data-pet-agent]')?.click()
        return
      }
      close()
    }}>{children}</div>, host)
}

export function PetDialogTitle({ phase, cue, onChoices, onExpand, onClose, ...agent }: AgentProps & {
  phase: PetWorkPhase; cue?: PetWorkCue; onExpand: () => void; onClose: () => void
  onChoices?: () => void
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const label = cue ? petCueLabel(cue, en) : petWorkLabel(phase, en)
  return <div className="pet-dialog__title" data-phase={phase} data-working={petWorking(phase) || undefined}>
    <span className="pet-dialog__name">{PET_NAME}</span>
    <PetAgentPicker {...agent} />
    {phase !== 'idle' && (onChoices ? <button type="button" className="pet-dialog__status" onClick={onChoices}
      title={en ? 'Jump to choices' : '定位到选项'}>{label}</button>
      : <span className="pet-dialog__status" role="status" title={label}>{label}</span>)}
    <button type="button" className="pet-dialog__expand" aria-label={en ? 'Expand canvas assistant' : '展开画布助手'}
      title={en ? 'Expand' : '展开画布助手'} onClick={onExpand}><IconArrowsDiagonal size={16} /></button>
    <button type="button" aria-label={en ? 'Collapse assistant' : '收起助手'} onClick={onClose}><IconX size={17} /></button>
  </div>
}

function PetAgentPicker({ current, disabled, onPick }: AgentProps) {
  const en = useTranslation().i18n.language.startsWith('en')
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const container = trigger.current?.closest('.pet-dialog')
  const label = en ? 'Choose assistant' : '选择智能体'
  const active = agents.find(item => item.id === current)!
  const id = React.useId()
  const close = () => setOpen(false)
  React.useLayoutEffect(() => {
    if (!open || !container) return
    const button = trigger.current
    const surface = button?.closest<HTMLElement>('.pet-dialog__surface')
    menu.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    if (surface) surface.inert = true
    const click = (e: PointerEvent) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target) && !button?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', click, true)
    return () => {
      if (surface) {
        surface.inert = false
        button?.focus({ preventScroll: true })
      }
      document.removeEventListener('pointerdown', click, true)
    }
  }, [open, container])
  const choose = (value: Backend) => {
    close()
    if (value !== current) onPick(value)
  }
  return <>
    <button type="button" data-pet-agent={current} ref={trigger} aria-label={label + ' · ' + active.name} title={label} disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
      <img src={active.logo} alt="" draggable={false} /><strong>{active.name}</strong>
      <IconChevronDown size={13} aria-hidden="true" />
    </button>
    {open && container && createPortal(<div data-pet-picker="" id={id} ref={menu} role="dialog" aria-label={label}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
      <div className="pet-dialog__title"><strong>{label}</strong>
        <button type="button" aria-label={en ? 'Close' : '关闭选择'} onClick={close}><IconX size={16}/></button>
      </div>
      <div className="pet-dialog__agents">
        {agents.map(item => <button type="button" key={item.id} aria-label={item.name}
          disabled={!item.supported || disabled} aria-pressed={current === item.id} onClick={() => choose(item.id)}>
          <img src={item.logo} alt="" draggable={false} /><span>{item.name}</span>{current === item.id && <IconCheck size={14} />}
        </button>)}
      </div>
    </div>, container)}
  </>
}

export function PetReference({ id, release }: { id: string; release: () => void }) {
  const en = useTranslation().i18n.language.startsWith('en')
  const node = useGenerationCanvasStore(s => s.nodes.find(n => n.id === id))
  const title = node?.title || (en ? 'Canvas node' : '画布节点')
  return <div className="pet-dialog__subject">
    {node && <span className="pet-dialog__preview"><PetNodePreview nodeId={id} /></span>}
    <span className="pet-dialog__node" title={node && title}>{node ? title : en ? 'Node removed. Drop another one.' : '节点已移除，请重新拖入'}</span>
    <button type="button" onClick={release} aria-label={en ? 'Remove reference' : '移除引用'}
      title={en ? 'Remove reference' : '移除引用'}><IconX size={15} /></button>
  </div>
}

export type PetNodeIdea = 'inspect' | 'improve' | 'next'

export function PetNodeIdeas({ id, disabled, pick }: { id: string; disabled: boolean; pick: (idea: PetNodeIdea) => void }) {
  const en = useTranslation().i18n.language.startsWith('en')
  const node = useGenerationCanvasStore(s => s.nodes.find(n => n.id === id))
  if (!node) return null
  return <div className="pet-dialog__ideas">
    <button type="button" disabled={disabled} onClick={() => pick('inspect')}>
      <IconPhoto size={14}/>{en ? 'Review' : '帮我看看'}</button>
    {node.prompt?.trim() && <button type="button" disabled={disabled} onClick={() => pick('improve')}>
      <IconWand size={14}/>{en ? 'Refine' : '优化提示词'}</button>}
    <button type="button" disabled={disabled} onClick={() => pick('next')}>
      <IconMessageCircle size={14}/>{en ? 'Continue' : '想想下一步'}</button>
  </div>
}
