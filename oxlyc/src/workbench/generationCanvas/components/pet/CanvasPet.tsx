import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconMessageCircle, IconSparkles, IconX } from '@tabler/icons-react'
import gardenImage from '../../../../assets/canvas-pet/garden.webp'
import { useCanvasPerformanceStore } from '../../../../media/canvasPerformanceStore'
import { PetSprite } from './PetSprite'
import { PetPastime } from './PetPastime'
import { PetToyFloor, PetToyHands } from './PetToyFloor'
import type { ToyFloor } from './petToyPlay'
import { PetWeather } from './PetWeather'
import { useWorkDrawing } from './petWorkAtlas'
import { PetWorkAccent } from './PetWorkAccent'
import type { PetRigInput } from './petMotion'
import { PetPeek } from './PetPeek'
import { PetToss } from './PetToss'
import type { Toss } from './petMischief'
import { PetTears } from './PetTears'
import './petMischief.css'
import './petDash.css'
import './petKnock.css'
import { GardenBunny, PetAccents } from './PetAccents'
import { PET_HANDOFF_EVENT, type PetHandoffDetail } from './petHandoff'
import { HeldPicture } from './PetCatch'
import { GardenLights, PetLetterCard, Postmark } from './PetLetterCard'
import { usePetArtwork } from './usePetArtwork'
import { GardenFlower, PetKeepsakeArt } from './PetKeepsakeArt'
import { PetMemoryProp } from './PetMemoryProp'
import type { Drawing, Choice } from './petPost'
import { usePetExpression } from './usePetExpression'
import type { PetMood } from './petChat'
import { petCueLabel, petWorkLabel, petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import { setCanvasPetEnabled } from './petPreference'
import { startPetLife, type PetAction, type PetFrame, type PetMemory } from './petLife'
import { PET_SIZE } from './petStage'
import { GRIP_MOUTH } from './petGrip'
import { petWords } from './petWords'
import './canvasPet.css'

type Props = {
  onOpen: (actor: HTMLButtonElement, nodeId?: string) => void
  onActor: (actor: HTMLButtonElement | null) => void
  phase: PetWorkPhase
  cue?: PetWorkCue
  onClose: () => void
  chatting: boolean
  held?: string
  mood: PetMood
  memory: PetMemory
  fallback: React.ReactNode
}

export default function CanvasPet({ onOpen, onActor, phase, cue, onClose, chatting, held, mood, memory, fallback }: Props) {
  const { i18n } = useTranslation()
  const copy = petWords(i18n.language)
  const en = i18n.language.startsWith('en')
  const anchor = React.useRef<HTMLSpanElement>(null)
  const layer = React.useRef<HTMLDivElement>(null)
  const actor = React.useRef<HTMLButtonElement>(null)
  const garden = React.useRef<HTMLButtonElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const controller = React.useRef<ReturnType<typeof startPetLife>>()
  const onTickle = React.useCallback(() => controller.current?.tickle(), [])
  const rig = React.useRef<PetRigInput>({})
  const lightweight = useCanvasPerformanceStore(state => state.enabled)
  const [host, setHost] = React.useState<HTMLElement | null>(null)
  const [crowded, setCrowded] = React.useState(false)
  const [frame, setFrame] = React.useState<PetFrame & { choice?: number }>({ pose: 'idle' })
  const [toy, setToy] = React.useState<Toss>()
  const [floor, setFloor] = React.useState<ToyFloor>()
  const [decoration, decorate] = React.useState<Drawing & { choice?: Choice }>()
  const [offering, offer] = React.useState(false)
  const resting = (!frame.work && frame.pose === 'idle') || (!!held && frame.work === 'idle')
  const { expression, recordPetCatch, practice } = usePetExpression(chatting, held, mood, offering, resting)
  const onDuty = petWorking(phase) || phase === 'waiting'
  const letter = frame.letter
  const hasLetter = !!letter
  const paper = letter?.index === undefined || letter.drawing ? frame.souvenir : letter.pages[letter.index]
  const art = usePetArtwork(host, letter ? paper : undefined, en, closePaper)
  const canRead = !chatting && !onDuty && !offering && !held
  const mailTitle = en ? 'Garden mail and sketchbook' : '花圃来信和画册'
  const carrying = frame.line === 'carry' || frame.line === 'pinched'
  const pose = carrying ? frame.pose : expression ?? (art.preparing ? 'draw' : frame.pose)
  const playing = canRead && !expression && !frame.menu
  const inHands = frame.plaything ?? (pose === 'walk' ? floor?.carried : undefined)
  const line = !expression && frame.line && copy[frame.line]
  const visit = expression || carrying ? undefined : frame.visit
  const drawing = useWorkDrawing(expression || carrying || frame.knock || visit || art.preparing ? undefined : frame.look)
  const upset = !expression && (frame.story === 'bonk' || frame.story === 'tumble')
  const tears = !upset ? null : pose === 'land' ? 'bump' : pose === 'flail' ? 'cry' : pose === 'pout' ? 'sniff' : null
  const speech = visit?.line?.[en ? 1 : 0] || (!expression && frame.memoryLine?.[en ? 1 : 0]) ||
    (line && line[Math.floor((frame.choice ?? 0) * line.length)])

  React.useLayoutEffect(() => {
    setHost(anchor.current?.closest('.workbench-generation')?.querySelector<HTMLElement>('.workbench-generation__canvas') ?? null)
  }, [])
  React.useLayoutEffect(() => {
    if (!host || !actor.current || !layer.current || !garden.current) return
    const life = startPetLife({
      host, layer: layer.current, actor: actor.current, garden: garden.current, memory, rig: rig.current,
      show: next => setFrame({ ...next, choice: Math.random() }),
      onToy: setToy,
      onFloor: setFloor,
      onDecorate: decorate,
      crowded: setCrowded,
    })
    controller.current = life
    const target = actor.current
    onActor(target)
    const receive = (event: Event) => {
      const { nodeId, phase } = (event as CustomEvent<PetHandoffDetail>).detail
      offer(phase === 'enter')
      if (phase !== 'drop') return
      event.preventDefault()
      recordPetCatch(nodeId)
      life.handed()
      onOpen(target, nodeId)
    }
    target.addEventListener(PET_HANDOFF_EVENT, receive)
    return () => {
      target.removeEventListener(PET_HANDOFF_EVENT, receive)
      onActor(null)
      life.destroy()
      controller.current = undefined
    }
  }, [host, memory, onOpen, onActor, recordPetCatch])
  React.useLayoutEffect(() => { controller.current?.converse(chatting) }, [host, chatting])
  React.useLayoutEffect(() => { controller.current?.work(phase, cue) }, [host, phase, cue])
  React.useLayoutEffect(() => { if (chatting && frame.menu && !hasLetter) onClose() }, [chatting, frame.menu, hasLetter, onClose])
  React.useLayoutEffect(() => {
    const root = layer.current, panel = menu.current
    if (!frame.menu || !root || !panel) return
    const point = frame.menu
    const reposition = () => {
      // Reserve room for the drawing before the first answer. A short
      // prompt and a taller picture must stay on the same side of her.
      const height = hasLetter ? Math.max(panel.offsetHeight, Math.min(425, root.clientHeight - 136)) : panel.offsetHeight
      if (hasLetter) {
        const head = point.y - PET_SIZE - 9
        const below = point.y + 25
        const fitsAbove = head - height >= 68
        const fitsBelow = below + height + 64 <= root.clientHeight
        const x = Math.max(6, Math.min(root.clientWidth - panel.offsetWidth - 6, point.x - panel.offsetWidth / 2))
        if (fitsAbove || fitsBelow) {
          panel.dataset.side = fitsAbove ? 'above' : 'below'
          panel.style.left = x + 'px'
          panel.style.top = (fitsAbove ? head - panel.offsetHeight : below) + 'px'
          panel.style.setProperty('--tip', point.x - x + 'px')
          return
        }
        delete panel.dataset.side
      }
      const gap = hasLetter ? 83 : 54
      const dx = point.x + panel.offsetWidth + gap + 6 <= root.clientWidth
        ? point.x + gap : point.x - gap - panel.offsetWidth
      panel.style.left = Math.max(6, Math.min(root.clientWidth - panel.offsetWidth - 6, dx)) + 'px'
      // Keep both the top navigation and the bottom tools usable while playing.
      const top = Math.min(72, root.clientHeight - height - 6)
      panel.style.top = Math.max(top, Math.min(root.clientHeight - height - 64,
        point.y - PET_SIZE / 2 - height / 2)) + 'px'
    }
    reposition()
    const observer = new ResizeObserver(reposition)
    observer.observe(panel)
    observer.observe(root)
    panel.querySelector<HTMLButtonElement>('[data-pet-action]')?.focus({ preventScroll: true })
    return () => observer.disconnect()
  }, [frame.menu, hasLetter])

  function closePaper() {
    controller.current?.closeMenu()
    actor.current?.focus({ preventScroll: true })
  }

  function play(name: PetAction) {
    if (chatting) onClose()
    if (name === 'off') { setCanvasPetEnabled(false); return }
    actor.current?.focus({ preventScroll: true })
    controller.current?.action(name)
  }

  return <>
    <span ref={anchor} hidden />
    {(!host || crowded) && !chatting && fallback}
    {host && createPortal(<div ref={layer} data-pet-layer="" data-offered={offering || undefined} data-playing={!!frame.menu}
      data-lightweight={lightweight || undefined} data-holding={!!held || undefined} className="canvas-pet-layer">
      {toy && <PetToss {...toy} />}
      <button ref={garden} type="button" data-pet-garden="" title={copy.garden} aria-label={copy.garden}
        onClick={() => play('home')} style={{ backgroundImage: `url("${gardenImage}")` }}>
        <GardenLights />
        {decoration && <PetMemoryProp page={decoration} playing={!!frame.playingWithGift && !lightweight} />}
        {memory.flower !== undefined && <GardenFlower variant={memory.flower} />}
        {memory.bunny && !['hug', 'bunnyNap', 'sleep'].includes(frame.pose) && <GardenBunny />}
      </button>
      {canRead && <button type="button" data-pet-mail="" data-canvas-keyboard-lock="" aria-label={mailTitle} title={mailTitle}
        aria-expanded={hasLetter} data-writing={!!art.writing || undefined}
        onClick={() => controller.current?.openLetter(art.bookmark)}><Postmark /></button>}
      {playing && floor && <PetToyFloor floor={floor} />}
      <button ref={actor} type="button" data-canvas-pet="" data-pet-pose={pose} data-pet-work={phase} data-pet-cue={cue}
        data-pet-outfit={drawing?.outfit} data-work-action={drawing?.action}
        style={{ width: PET_SIZE, height: PET_SIZE, left: -PET_SIZE / 2, top: -PET_SIZE }}
        data-pet-story={frame.story} data-pet-game={frame.pastime} data-pet-rim={frame.rim} data-pet-knock={frame.knock}
        data-pet-trick={frame.trick} data-pet-contact={frame.contact} data-pet-snack={frame.snack}
        data-pet-visiting={visit?.id} data-pet-edge={visit?.edge}
        data-pet-grip={visit?.phase ? visit.id : undefined}
        data-chatting={chatting || undefined} data-hide-edge={frame.edge} data-pet-running={frame.running || undefined}
        data-carrying={carrying ? 'true' : undefined} data-left={frame.left || undefined}
        aria-label={copy.open} aria-description={copy.hint} aria-expanded={!!frame.menu || chatting}
        onClick={event => {
          if (chatting) { host.querySelector<HTMLTextAreaElement>('[data-pet-chat] textarea')?.focus(); return }
          if (event.detail === 0 || event.detail === 2 || onDuty || (!event.currentTarget.dataset.petSession &&
              host.querySelector('[data-pet-reply]')) || (event.nativeEvent as PointerEvent).pointerType === 'touch') {
            onOpen(event.currentTarget, visit?.id)
          }
        }} draggable={false}>
        {frame.heading !== undefined && !expression && <span className="pet-trail" aria-hidden="true"
          style={{ rotate: frame.heading + 'rad' }}><i /><i /><i /><i /></span>}
        {!lightweight && <PetWeather idle={pose === 'idle'} onTickle={onTickle} resting={!expression && !carrying && !frame.story &&
          !frame.work && !visit && !frame.running && !chatting && !offering && !onDuty && !frame.menu && !speech &&
          (pose === 'idle' || pose === 'walk')} />}
        {visit ? <PetPeek frame={visit} /> : <span className="pet-character">
          {frame.knock ? <span className="pet-knocking" aria-hidden="true">
            <i /><i />
          </span> : <PetSprite pose={pose === 'sleep' ? 'bunnyNap' : pose} size={PET_SIZE}
            work={drawing} rig={lightweight ? undefined : rig.current} />}
          {drawing && !lightweight && <PetWorkAccent action={drawing.action} outfit={drawing.outfit} />}
          {playing && inHands && <PetToyHands item={inHands} />}
          {playing && frame.pastime && <PetPastime kind={frame.pastime} pose={pose} />}
          {tears && <PetTears kind={tears} />}
          {(held || frame.work) && !carrying && !drawing && <HeldPicture id={held} pose={pose} work={frame.work} practice={practice} />}
          {paper && !held && <HeldPicture pose={pose}><PetKeepsakeArt {...paper} /></HeldPicture>}
        </span>}
        <span className="pet-pat-heart" aria-hidden="true">♥</span>
        {offering && <span className="pet-incoming">{copy.catchMe}</span>}
        {onDuty && !chatting && !offering && !carrying && !speech && !frame.menu && !visit &&
          <span className="pet-duty" aria-hidden="true">
            {petWorking(phase) && <i />}{cue ? petCueLabel(cue, en) : petWorkLabel(phase, en)}
          </span>}
        {frame.crumbs && <span className="pet-crumbs" style={{ top: PET_SIZE - GRIP_MOUTH - (visit?.rise ?? 0) }} aria-hidden="true"><i /><i /><i /><i /><i /></span>}
        {!expression && frame.accent && <PetAccents kind={frame.accent} />}
        {pose === 'sleep' && <span className="pet-snooze" aria-hidden="true">z<span>z</span></span>}
        {(pose === 'plop' || (!expression && frame.effect)) && <span key={frame.effect} data-pet-effect={pose === 'plop' ? 'stars' : frame.effect} aria-hidden="true">
          <i /><i /><i /><i /><i /><i />
        </span>}
        {speech && frame.bubble && <span key={speech} className="pet-aside" aria-hidden="true"
          data-side={frame.bubble.y > -PET_SIZE ? (frame.bubble.x > 0 ? 'right' : 'left') : 'top'}
          style={{ left: frame.bubble.x + PET_SIZE / 2, top: frame.bubble.y + PET_SIZE,
            ...(frame.bubble.width && { width: frame.bubble.width, padding: '6px 7px', fontSize: 11.5,
              bottom: `calc(100% + ${6 + (frame.bubble.rise ?? 0)}px)`, '--tip': -frame.bubble.x - 4 + 'px' }) }}>
          {speech}
        </span>}
      </button>
      {letter && <div ref={menu} data-pet-paper="" onContextMenu={e => e.preventDefault()}
        onBlur={e => {
          if (e.relatedTarget instanceof Node && !layer.current?.contains(e.relatedTarget)) controller.current?.closeMenu()
        }}>
        <PetLetterCard letter={letter} art={art} en={en} onAct={action => controller.current?.respond(action)} close={closePaper} />
      </div>}
      {frame.menu && !letter && <div ref={menu} className="pet-actions" data-canvas-keyboard-lock="" role="group" aria-label={copy.actions}
        onContextMenu={e => e.preventDefault()}
        onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) controller.current?.closeMenu() }}>
        <div className="pet-actions__title">
          <strong>{copy.actions}</strong>
          {canRead && <button type="button" className="pet-mail-shortcut" title={mailTitle} aria-label={mailTitle}
            onClick={() => controller.current?.openLetter(art.bookmark)}><Postmark /></button>}
          <button type="button" aria-label={copy.close}
            onClick={closePaper}>
            <IconX size={15} aria-hidden="true" />
          </button>
        </div>
        <button type="button" data-pet-action="nap" onClick={() => play('nap')}>
          <PetSprite pose={frame.sleeping ? 'stretch' : 'bunnyNap'} size={42} />
          {frame.sleeping ? copy.wake : copy.nap}
        </button>
        <div className="pet-actions__tip">{copy.howTo}</div>
        <div className="pet-actions__footer">
          <button type="button" disabled={garden.current?.hidden} data-pet-action="home" onClick={() => play('home')}>
            <IconSparkles size={15} aria-hidden="true" />{copy.home}
          </button>
          <button type="button" data-pet-action="off" onClick={() => play('off')}>
            <IconMessageCircle size={15} aria-hidden="true" />{copy.off}
          </button>
        </div>
      </div>}
    </div>, host)}
  </>
}
