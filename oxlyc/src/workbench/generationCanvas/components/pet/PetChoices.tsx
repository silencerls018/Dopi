import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconArrowsDiagonal, IconPencil, IconX } from '@tabler/icons-react'
import type { CanvasChatQuestion } from '../../../../../electron/shared/canvasChat'
import { PET_SIZE } from './petStage'
import { PetBowGuide } from './PetBowGuide'
import { choiceSpace } from './petChoiceSpace'
import { PET_NAME } from './petWords'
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
  choice?: { question: CanvasChatQuestion; choose: (id: string) => void }
  surface: 'canvas' | 'chat' | 'sidebar'
  children: React.ReactNode
  close: () => void
  open: () => void
  expand: () => void
}

export function PetChoices({ actor, choice, close, open, expand, surface, children }: ChoiceProps) {
  const en = useTranslation().i18n.language.startsWith('en')
  const host = actor.closest<HTMLElement>('.workbench-generation__canvas')
  const layer = actor.closest<HTMLElement>('[data-pet-layer]')
  const root = React.useRef<HTMLDivElement>(null)
  const art = React.useRef<HTMLSpanElement>(null)
  const [slot, setSlot] = React.useState<HTMLElement | null>(null)
  const count = choice?.question.options.length ?? 0
  const short = !!choice && choice.question.prompt.length <= 28 &&
    choice.question.options.every(o => Array.from(o.label).length <= 15)
  React.useLayoutEffect(() => {
    const menu = root.current, pose = art.current
    if (!menu || !pose || !host) return
    const chat = surface === 'chat' ? host.querySelector<HTMLElement>(':scope > [data-pet-chat]') : null
    const place = () => {
      const width = host.clientWidth, height = host.clientHeight
      if (!width || !height) return
      const view = host.getBoundingClientRect(), pet = actor.getBoundingClientRect()
      const scale = view.width / width || 1
      const center = pet.width ? (pet.left + pet.width / 2 - view.left) / scale : width / 2
      const bottom = pet.width ? (pet.bottom - view.top) / scale : height / 2
      const space = choiceSpace(width, height, center, bottom - pet.height / scale / 2, chat ? {
        x: chat.offsetLeft, y: chat.offsetTop, width: chat.offsetWidth, height: chat.offsetHeight,
      } : undefined, count ? 178 : 270)
      const target = !space && chat ? chat.querySelector<HTMLElement>('[data-pet-choice-slot]') : null
      if (target !== slot) { setSlot(target); return }
      // The dialog may sit between the actor and the only free lane. Keep
      // Ranran's portrait on the tickets in that case, just like in the dock.
      const detached = space && (center < space.x || center > space.x + space.width ||
        bottom < space.y || bottom > space.y + space.height)
      menu.toggleAttribute('data-portrait', !pet.width || !!slot || !!detached)
      if (slot) {
        menu.dataset.layout = pose.dataset.layout = 'left'
        menu.style.setProperty('--choice-height', Math.min(174, Math.max(92, height * .32)) + 'px')
        return
      }
      const area = space ?? { x: 0, y: 0, width, height }
      const w = area.width, h = area.height
      const x = center - area.x, y = bottom - area.y
      // The short tickets are painted for a 98px portrait. Use the side
      // layout when the larger portrait would cover them.
      const extra = Math.max(0, pet.width / scale - PET_SIZE) / 2
      const hands = !extra && short && (count === 2 || count === 3) && !!pet.width &&
        Math.min(x, w - x) >= 171 && y <= h && y >= (count === 3 ? 220 : 178)
      const side = x >= w / 2 ? 'left' : 'right'
      const layout = hands ? (count === 3 ? 'three' : 'pair') : side
      menu.dataset.layout = pose.dataset.layout = layout
      const room = Math.max(x, w - x) - 43 - extra
      const card = hands ? 326 : Math.min(w - 16, Math.max(194, Math.min(room, short ? 218 : count ? 282 : 330)))
      menu.style.width = card + 'px'
      const gap = h >= 446 ? 65 : 8
      const margin = hands ? 8 : gap
      // A floating dialog often leaves just the width of the flowerbed.
      // Stack above/below her instead of covering her face or changing sides.
      const above = y - pet.height / scale - margin - 6, below = h - y - margin - 6
      const stack = !hands && !detached && pet.width && room < card && Math.max(above, below) >= 160
      menu.toggleAttribute('data-stacked', !!stack)
      menu.style.setProperty('--choice-height', Math.max(0, stack ? Math.max(above, below) : h - 2 * margin) + 'px')
      const left = hands || stack ? x - card / 2 : side === 'left' ? x - card - 22 - extra : x + 22 + extra
      const top = stack ? (above >= below ? margin + above - menu.offsetHeight : y + 6) : y - menu.offsetHeight + (hands ? 0 : 4)
      menu.style.left = area.x + Math.max(8, Math.min(w - card - 8, left)) + 'px'
      menu.style.top = area.y + Math.max(margin, Math.min(h - margin - menu.offsetHeight, top)) + 'px'
    }
    place()
    const resize = new ResizeObserver(place)
    resize.observe(host)
    resize.observe(menu)
    resize.observe(actor)
    if (chat) resize.observe(chat)
    const move = new MutationObserver(place)
    move.observe(actor, { attributeFilter: ['style', 'data-carrying', 'data-pet-pose'] })
    if (chat) move.observe(chat, { attributeFilter: ['style'] })
    if (layer) move.observe(layer, { attributeFilter: ['hidden'] })
    return () => { resize.disconnect(); move.disconnect() }
  }, [actor, host, layer, count, short, slot, surface])
  if (!host) return null
  const expandLabel = en ? 'Expand canvas assistant' : '展开画布助手'
  const closeLabel = en ? 'Dismiss reply' : '收起回复'
  const customLabel = en ? 'Write my own answer' : '自己补充'
  const prompt = choice?.question.prompt ?? (en ? 'Your choice' : '等你选择')
  return <>
    {createPortal(<span ref={art} className="pet-offer-art" aria-hidden="true" style={{ width: '100%', height: '100%' }}>
      <PetBowGuide />
    </span>, actor)}
    {createPortal(<div ref={root} data-pet-reply="" data-pet-choices="" className="pet-choice"
      data-canvas-pointer-lock="true" data-canvas-wheel-lock="true"
      role="dialog" aria-label={PET_NAME + ' · ' + prompt} onKeyDown={event => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
        event.stopPropagation()
        close()
      }}>
      <div className="pet-choice__bubble">
        <span className="pet-offer-art" aria-hidden="true"/>
        <strong role="status">{prompt}</strong>
        <button type="button" onClick={open} title={customLabel} aria-label={customLabel}><IconPencil size={15}/></button>
        {surface === 'canvas' && <button type="button" onClick={expand} title={expandLabel} aria-label={expandLabel}><IconArrowsDiagonal size={15}/></button>}
        <button type="button" onClick={close} title={closeLabel} aria-label={closeLabel}><IconX size={16}/></button>
      </div>
      {choice ? <div className="pet-choice__tickets">
        {choice.question.options.map(o => <button type="button" key={o.id} onClick={() => choice.choose(o.id)}
          className="pet-choice__ticket">{o.label}</button>)}
      </div> : <div className="pet-choice__detail pet-reply__body">{children}</div>}
    </div>, slot ?? host)}
  </>
}
