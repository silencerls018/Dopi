import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconArrowsDiagonal, IconPencil, IconX } from '@tabler/icons-react'
import type { CanvasChatQuestion } from '../../../../../electron/shared/canvasChat'
import { PET_SIZE } from './petStage'
import './petChoices.css'

// The work phase is emitted by the panel before the actor starts moving.
// Wait for the same actor to finish both knocks, never for an assumed travel
// duration. A hidden, interrupted or motion-reduced actor cannot block input.
export function AfterPetKnock({ actor, children }: { actor: HTMLButtonElement; children: React.ReactNode }) {
  const [ready, setReady] = React.useState(false)
  React.useLayoutEffect(() => {
    let frame = 0
    const arrive = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        if (actor.dataset.petWork === 'waiting' && !actor.dataset.petApproaching && !actor.dataset.petKnock) reveal()
      })
    }
    const observer = new MutationObserver(arrive)
    const reveal = () => { observer.disconnect(); setReady(true) }
    const timeout = window.setTimeout(reveal, 3100)
    observer.observe(actor, { attributeFilter: ['data-pet-work', 'data-pet-approaching', 'data-pet-knock'] })
    arrive()
    return () => { cancelAnimationFrame(frame); observer.disconnect(); window.clearTimeout(timeout) }
  }, [actor])
  return ready ? <>{children}</> : null
}

type ChoiceProps = {
  actor: HTMLButtonElement
  question: CanvasChatQuestion
  choose: (id: string) => void
  close: () => void
  open: () => void
  expand: () => void
}

export function PetChoices({ actor, question, choose, close, open, expand }: ChoiceProps) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest<HTMLElement>('.workbench-generation__canvas')
  const layer = actor.closest<HTMLElement>('[data-pet-layer]')
  const root = React.useRef<HTMLDivElement>(null)
  const art = React.useRef<HTMLSpanElement>(null)
  const count = question.options.length
  const short = question.prompt.length <= 28 && question.options.every(o => Array.from(o.label).length <= 15)
  React.useLayoutEffect(() => {
    const menu = root.current, pose = art.current
    if (!menu || !pose || !host) return
    const place = () => {
      const w = host.clientWidth, h = host.clientHeight
      if (!w || !h) return
      const view = host.getBoundingClientRect(), pet = actor.getBoundingClientRect()
      const scale = view.width / w || 1
      const x = pet.width ? (pet.left + pet.width / 2 - view.left) / scale : w / 2
      const y = pet.width ? (pet.bottom - view.top) / scale : h / 2
      const hands = short && (count === 2 || count === 3) && !!pet.width &&
        Math.min(x, w - x) >= 171 && y >= (count === 3 ? 220 : 178)
      const side = x >= w / 2 ? 'left' : 'right'
      const layout = hands ? (count === 3 ? 'three' : 'pair') : side
      menu.dataset.layout = pose.dataset.layout = layout
      const room = Math.max(x, w - x) - 43
      const width = hands ? 326 : Math.min(w - 16, Math.max(194, Math.min(room, short ? 218 : 282)))
      menu.style.width = width + 'px'
      const gap = h >= 446 ? 65 : 8
      menu.style.setProperty('--choice-height', Math.max(0, h - 2 * (hands ? 8 : gap)) + 'px')
      const left = hands ? x - width / 2 : side === 'left' ? x - width - 22 : x + 22
      const top = hands ? y - menu.offsetHeight : y - menu.offsetHeight + 4
      const margin = hands ? 8 : gap
      menu.style.left = Math.max(8, Math.min(w - width - 8, left)) + 'px'
      menu.style.top = Math.max(margin, Math.min(h - margin - menu.offsetHeight, top)) + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(host)
    resize.observe(menu)
    const move = new MutationObserver(place)
    move.observe(actor, { attributeFilter: ['style', 'data-carrying', 'data-pet-pose'] })
    if (layer) move.observe(layer, { attributeFilter: ['hidden'] })
    return () => { resize.disconnect(); move.disconnect() }
  }, [actor, host, layer, count, short])
  if (!host) return null
  const expandLabel = en ? 'Expand canvas assistant' : '展开画布助手'
  const closeLabel = en ? 'Dismiss reply' : '收起回复'
  const customLabel = en ? 'Write my own answer' : '自己补充'
  return <>
    {createPortal(<span ref={art} className="pet-offer-art" aria-hidden="true" style={{ width: PET_SIZE, height: PET_SIZE }}/>, actor)}
    {createPortal(<div ref={root} data-pet-reply="" data-pet-choices="" className="pet-choice"
      data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
      role="dialog" aria-label={question.prompt} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.stopPropagation()
        close()
      }}>
      <div className="pet-choice__bubble">
        <strong role="status">{question.prompt}</strong>
        <button type="button" onClick={open} title={customLabel} aria-label={customLabel}><IconPencil size={15}/></button>
        <button type="button" onClick={expand} title={expandLabel} aria-label={expandLabel}><IconArrowsDiagonal size={15}/></button>
        <button type="button" onClick={close} title={closeLabel} aria-label={closeLabel}><IconX size={16}/></button>
      </div>
      <div className="pet-choice__tickets">
        {question.options.map(o => <button type="button" key={o.id} onClick={() => choose(o.id)}
          className="pet-choice__ticket">{o.label}</button>)}
      </div>
    </div>, host)}
  </>
}
