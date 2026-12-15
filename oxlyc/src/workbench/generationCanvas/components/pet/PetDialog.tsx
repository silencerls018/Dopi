import React from 'react'
import { createPortal } from 'react-dom'
import { IconArrowsDiagonal, IconCheck, IconFlower, IconMovie, IconPhoto, IconSparkles, IconWand, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { nativeCanvasAgentChoices } from '../../agent/nativeCanvasAgents'
import type { NativeCanvasAgent } from '../../agent/nativeCanvasClient'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { PetNodePreview } from './PetNodePreview'
import type { PetConversation } from './petChat'
import { petCueLabel, petWorkLabel, petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import './petDialog.css'

type Backend = 'hermes' | NativeCanvasAgent

// Use the pet's position just once, when opening. Walking must never move
// an answer button under the pointer or pull the composer away from the user.
export function PetDialog({ actor, close, children, history, reply = false }: {
  actor: HTMLButtonElement; close: () => void; children: React.ReactNode; history: boolean; reply?: boolean
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest<HTMLElement>('.workbench-generation__canvas')
  const ref = React.useRef<HTMLDivElement>(null)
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
          !event.target.closest('.pet-dialog__title') || event.target.closest('button')) return
      event.preventDefault()
      panel.setPointerCapture(event.pointerId)
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, left: panel.offsetLeft, top: panel.offsetTop,
        scale: host.getBoundingClientRect().width / host.clientWidth || 1 }
    }
    const move = (event: PointerEvent) => {
      if (!pinned || drag?.id !== event.pointerId) return
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y
      if (!panel.hasAttribute('data-moving')) {
        if (Math.hypot(dx, dy) < 3) return
        panel.dataset.moving = ''
        pinned.manual = true
        detach()
      }
      pinned.x = drag.left + dx / drag.scale
      pinned.y = drag.top + dy / drag.scale
      movePanel(pinned.x, pinned.y)
    }
    const end = (event: PointerEvent) => {
      if (event.pointerId !== drag?.id) return
      drag = undefined
      delete panel.dataset.moving
    }
    const controller = new AbortController()
    const options = { signal: controller.signal }
    panel.addEventListener('pointerdown', start, options)
    panel.addEventListener('pointermove', move, options)
    panel.addEventListener('lostpointercapture', end, options)
    position()
    const resize = new ResizeObserver(position)
    resize.observe(host)
    resize.observe(panel)
    return () => { controller.abort(); resize.disconnect(); movement.disconnect() }
  }, [actor, host, reply])
  if (!host) return null
  return createPortal(<div ref={ref} data-pet-chat={reply ? undefined : ''} data-pet-reply={reply ? '' : undefined}
    className="pet-dialog" role="dialog" aria-label={en ? 'Canvas assistant' : '画布助手'}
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

export function PetDialogTitle({ name, busy, phase = busy ? 'thinking' : 'idle', cue, onChoices, onExpand, onClose }: {
  name: string; busy: boolean; phase?: PetWorkPhase; cue?: PetWorkCue; onExpand: () => void; onClose: () => void
  onChoices?: () => void
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const label = phase === 'idle' ? name : cue ? petCueLabel(cue, en) : petWorkLabel(phase, en)
  return <div className="pet-dialog__title" data-phase={phase} data-working={petWorking(phase) || undefined}>
    <IconFlower size={17} stroke={1.75} aria-hidden="true" />
    <strong>{en ? 'Canvas assistant' : '画布助手'}</strong>
    {onChoices ? <button type="button" className="pet-dialog__status" onClick={onChoices}
      title={en ? 'Jump to choices' : '定位到选项'}>{label}</button>
      : <span className="pet-dialog__status" role="status" title={label}>{label}</span>}
    <button type="button" aria-label={en ? 'Expand canvas assistant' : '展开画布助手'}
      title={en ? 'Expand' : '展开画布助手'} onClick={onExpand}><IconArrowsDiagonal size={16} /></button>
    <button type="button" aria-label={en ? 'Collapse assistant' : '收起助手'} onClick={onClose}><IconX size={17} /></button>
  </div>
}

export function PetOrb({ current, disabled, onPick }: {
  current: Backend; disabled: boolean; onPick: (value: Backend) => void
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const [open, setOpen] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const container = trigger.current?.closest('.pet-dialog')
  const label = en ? 'Choose assistant' : '选择智能体'
  React.useEffect(() => {
    if (!open) return
    menu.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    const click = (e: PointerEvent) => {
      if (e.target instanceof Node && !menu.current?.contains(e.target) && !trigger.current?.contains(e.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', click, true)
    return () => document.removeEventListener('pointerdown', click, true)
  }, [open])
  const choose = (value: Backend) => {
    setOpen(false)
    onPick(value)
    trigger.current?.focus({ preventScroll: true })
  }
  return <>
    <button type="button" data-pet-agent="" ref={trigger} aria-label={label} title={label} disabled={disabled}
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span aria-hidden="true"><IconSparkles size={17} stroke={1.7} /></span>
    </button>
    {open && container && createPortal(<div data-pet-picker="" ref={menu} role="dialog" aria-label={label}>
      <div className="pet-dialog__title"><strong>{label}</strong>
        <button type="button" aria-label={en ? 'Close' : '关闭选择'} onClick={() => choose(current)}><IconX size={16}/></button>
      </div>
      <div className="pet-dialog__agents">
        <button type="button" disabled={disabled} aria-pressed={current === 'hermes'} onClick={() => choose('hermes')}>
          <IconSparkles size={18} />Hermes{current === 'hermes' && <IconCheck size={14} />}</button>
        {nativeCanvasAgentChoices.map(item => <button type="button" key={item.id} aria-label={item.name}
          disabled={!item.supported || disabled} aria-pressed={current === item.id} onClick={() => choose(item.id)}>
          <img src={item.logo} alt="" />{item.name}{current === item.id && <IconCheck size={14} />}
        </button>)}
      </div>
    </div>, container)}
  </>
}

export function PetQuestion({ chat, disabled, pick }: {
  chat: PetConversation; disabled: boolean; pick?: (text: string) => void
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const id = chat.reference?.nodeId
  const node = useGenerationCanvasStore(s => id ? s.nodes.find(n => n.id === id) : undefined)
  const image = node?.result?.type === 'image' || node?.kind === 'image'
  const title = node?.title || (en ? 'Canvas node' : '画布节点')
  const question = !id ? (en ? 'What shall we make today?' : '今天想一起做点什么？')
    : !node ? (en ? 'Node removed. Drop another one.' : '这个节点不在了，再递给我一个吧。')
    : image ? (en ? 'Got it! What shall we do with it?' : '抱稳啦！想让我拿它做点什么？')
    : (en ? 'Got it! What shall I do?' : '接住啦！想让我做点什么？')
  return <div className="pet-dialog__question">
    <div className="pet-dialog__subject">
      {node && id && <span className="pet-dialog__preview"><PetNodePreview nodeId={id} /></span>}
      <div>{node && <small title={title}>{title}</small>}<strong>{question}</strong></div>
      {id && <button type="button" onClick={chat.release} aria-label={en ? 'Remove reference' : '移除引用'}
        title={en ? 'Remove reference' : '移除引用'}><IconX size={15} /></button>}
    </div>
    {pick && (!id || node) && <div className="pet-dialog__ideas">
      <button type="button" disabled={disabled} onClick={() => pick(!id ? 'picture' : 'inspect')}>
        <IconPhoto size={14}/>{!id ? (en ? 'Illustrate' : '画一张插画') : (en ? 'Review' : '帮我看看')}</button>
      <button type="button" disabled={disabled} onClick={() => pick(!id ? 'shots' : 'improve')}>
        <IconWand size={14}/>{!id ? (en ? 'Storyboard' : '拆成三个镜头') : (en ? 'Refine' : '优化提示词')}</button>
      <button type="button" disabled={disabled} onClick={() => pick(!id ? 'tease' : image ? 'motion' : 'next')}>
        <IconMovie size={14}/>{!id ? (en ? 'Roast' : '吐槽一下画布') : image ? (en ? 'Animate' : '让它动起来') : (en ? 'Continue' : '想想下一步')}</button>
    </div>}
  </div>
}
