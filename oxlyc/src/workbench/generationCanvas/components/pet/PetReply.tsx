import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconArrowsDiagonal, IconChevronRight, IconFlower, IconMessageCircle, IconX } from '@tabler/icons-react'
import { AiReplyActionButton } from '../../../ai/AiReplyActionButton'
import { CANVAS_BLANK_CLICK_EVENT } from '../canvasPointerGestureModel'
import { PetDialog } from './PetDialog'
import { PET_NAME } from './petWords'
import { AfterPetKnock, PetChoices } from './PetChoices'
import type { CanvasChatQuestion } from '../../../../../electron/shared/canvasChat'
import { petWorkLabel, type PetWorkPhase } from './petWork'
import './petReply.css'

// Park a dismissed question in a stable spot, even on a crowded canvas
// where the character itself is hidden. Its button only restores the choices.
export function PetPendingChoice({ actor, restore, count }: {
  actor: HTMLButtonElement; restore: () => void; count?: number
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest('.workbench-generation__canvas')
  if (!host) return null
  const label = en ? (count ? `Show ${count} options` : 'Show choices') : (count ? `查看 ${count} 个选项` : '查看选项')
  return createPortal(<button type="button" data-pet-pending="" data-canvas-pointer-lock="true"
    data-canvas-keyboard-lock="" className="pet-pending-choice" onClick={restore}>
    <IconFlower size={16} aria-hidden="true" />{label}<IconChevronRight size={14} aria-hidden="true" />
  </button>, host)
}

// A single delivery, anchored once. Reuse the real reply and action controls
// from the still-mounted panel rather than maintaining a second conversation.
export function PetReply({ actor, phase, close, open, expand, copyText, choice, restored, children, surface }: {
  actor: HTMLButtonElement; phase: PetWorkPhase; close: () => void
  restored: boolean
  surface: 'canvas' | 'chat' | 'sidebar'
  choice?: { question: CanvasChatQuestion; choose: (id: string) => void }
  open: () => void; expand: () => void; copyText?: string; children: React.ReactNode
}) {
  const en = useTranslation().i18n.language.startsWith('en')
  const full = en ? 'Expand canvas assistant' : '展开画布助手'
  const dismiss = en ? 'Dismiss reply' : '收起回复'
  React.useEffect(() => {
    const host = actor.closest('.workbench-generation__canvas')
    const dismissVisible = () => {
      if (host?.querySelector(':scope > [data-pet-reply]')) close()
    }
    host?.addEventListener(CANVAS_BLANK_CLICK_EVENT, dismissVisible)
    return () => host?.removeEventListener(CANVAS_BLANK_CLICK_EVENT, dismissVisible)
  }, [actor, close])
  const card = phase === 'waiting'
    ? <PetChoices actor={actor} close={close} open={open} surface={surface} expand={expand}
        choice={choice}>{children}</PetChoices>
    : <PetDialog actor={actor} close={close} history={false} reply>
    <section className="pet-dialog__surface pet-reply" data-phase={phase}>
      <div className="pet-dialog__title" data-phase={phase}>
        <IconFlower size={17} stroke={1.8} aria-hidden="true" />
        <strong>{PET_NAME}</strong>
        <span className="pet-dialog__status" role="status">{petWorkLabel(phase, en)}</span>
        <button type="button" onClick={expand} aria-label={full} title={full}><IconArrowsDiagonal size={15} /></button>
        <button type="button" onClick={close} aria-label={dismiss} title={dismiss}><IconX size={16} /></button>
      </div>
      <div className="pet-reply__body">{children}</div>
      <div className="pet-reply__actions">
        <button type="button" className="pet-reply__continue" onClick={open}>
          <IconMessageCircle size={15} />{en ? 'Keep chatting' : '继续聊'}
        </button>
        {copyText && <AiReplyActionButton content={copyText} />}
      </div>
    </section>
  </PetDialog>
  return phase === 'waiting' && !restored ? <AfterPetKnock actor={actor}>{card}</AfterPetKnock> : card
}
