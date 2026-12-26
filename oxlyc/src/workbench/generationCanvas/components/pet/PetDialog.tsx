import React from 'react'
import { createPortal } from 'react-dom'
import { IconArrowsDiagonal, IconCheck, IconChevronDown, IconMessageCircle, IconPhoto, IconWand, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { getDesktopBridge } from '../../../../desktop/bridge'
import { canvasChatAgents } from '../../agent/nativeCanvasAgents'
import hermesLogo from '../../../../assets/account-login/hermes.png'
import type { NativeCanvasAgent } from '../../agent/nativeCanvasClient'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { PetNodePreview } from './PetNodePreview'
import { PET_NAME } from './petWords'
import { resizeEdges } from './petDialogSize'
import { mountPetDialog } from './petDialogWindow'
import { petCueLabel, petWorkLabel, petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import './petDialog.css'

type Backend = 'direct' | 'hermes' | NativeCanvasAgent
type AgentProps = { current: Backend; disabled: boolean; onPick: (value: Backend) => void }
const agents = [{ id: 'direct', name: 'Dopi API', logo: '', supported: true }, { id: 'hermes', name: 'Hermes', logo: hermesLogo, supported: true }, ...canvasChatAgents] as const

// Use the pet's position just once, when opening. Walking must never move
// an answer button under the pointer or pull the composer away from the user.
export function PetDialog({ actor, close, children, history, hasAttachment, reply = false }: {
  actor: HTMLButtonElement; close: () => void; children: React.ReactNode; history: boolean; hasAttachment?: boolean; reply?: boolean
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest<HTMLElement>('.workbench-generation__canvas')
  const ref = React.useRef<HTMLDivElement>(null)
  const fit = React.useRef<() => void>()
  React.useLayoutEffect(() => {
    const panel = ref.current
    if (!host || !panel) return
    const dialog = mountPetDialog(panel, actor, host, reply)
    fit.current = dialog.position
    return () => { fit.current = undefined; dialog.dispose() }
  }, [actor, host, reply])
  // Sending the first message turns the compact input into a conversation.
  // Fit that change before paint without replacing the user's drag anchor.
  React.useLayoutEffect(() => { fit.current?.() }, [history, hasAttachment])
  const resizeHint = en ? 'Drag or use arrow keys to resize. Double-click or press Enter to fit automatically.'
    : '拖动或按方向键调整大小，双击或按回车恢复自动大小'
  if (!host) return null
  return createPortal(<div ref={ref} data-pet-chat={reply ? undefined : ''} data-pet-reply={reply ? '' : undefined}
    className="pet-dialog" role="dialog" aria-label={(en ? 'Canvas assistant · ' : '画布助手 · ') + PET_NAME}
    data-history={!reply && history} data-pet-attachment={hasAttachment || undefined}
    data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
    onKeyDown={event => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return
      event.stopPropagation()
      if (ref.current?.querySelector('[data-pet-picker]')) {
        ref.current.querySelector<HTMLButtonElement>('[data-pet-agent]')?.click()
        return
      }
      close()
    }}>
    {children}
    {!reply && resizeEdges.map(edge => edge === 'se'
      ? <button key={edge} type="button" data-pet-resize={edge} title={resizeHint}
          aria-label={en ? 'Resize chat window' : '调整聊天窗口大小'} aria-description={resizeHint} />
      : <span key={edge} data-pet-resize={edge} aria-hidden="true" title={resizeHint} />)}
  </div>, host)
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
      {active.logo && <img src={active.logo} alt="" draggable={false} />}<strong>{active.name}</strong>
      <IconChevronDown size={13} aria-hidden="true" />
    </button>
    {open && container && createPortal(<div data-pet-picker="" id={id} ref={menu} role="dialog" aria-label={label}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); close() } }}>
      <div className="pet-dialog__title"><strong>{label}</strong>
        <button type="button" aria-label={en ? 'Close' : '关闭选择'} onClick={close}><IconX size={16}/></button>
      </div>
      <div className="pet-dialog__agents">
        {agents.filter(item => item.id !== 'direct' || current === 'direct' || getDesktopBridge()?.nativeCanvas?.directApi).map(item => <button type="button" key={item.id} aria-label={item.name}
          disabled={!item.supported || disabled} aria-pressed={current === item.id} onClick={() => choose(item.id)}>
          {item.logo && <img src={item.logo} alt="" draggable={false} />}<span>{item.name}</span>{current === item.id && <IconCheck size={14} />}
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
    <span className="pet-dialog__node" title={node && title + (en ? ' · Removed when this task finishes' : ' · 任务完成后自动移除引用')}>{node ? title : en ? 'Node removed. Drop another one.' : '节点已移除，请重新拖入'}</span>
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
