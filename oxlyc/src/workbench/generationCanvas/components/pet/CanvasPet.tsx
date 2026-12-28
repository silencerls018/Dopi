import React from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { IconLock, IconMessageCircle, IconSparkles, IconX } from '@tabler/icons-react'
import gardenImage from '../../../../assets/canvas-pet/garden.webp'
import { useCanvasPerformanceStore } from '../../../../media/canvasPerformanceStore'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { PetSprite } from './PetSprite'
import { PetBowGuide } from './PetBowGuide'
import { PetShoe, PetSoundSwitch } from './PetShoeArt'
import { PetTaskShortcut } from './PetTaskShortcut'
import { IncomingHint, OpenHands } from './PetCatchFlight'
import { PetPastime } from './PetPastime'
import { PetToyFloor, PetToyHands } from './PetToyFloor'
import type { ToyFloor } from './petToyPlay'
import { PetWeather } from './PetWeather'
import { GardenKitten } from './GardenKitten'
import { PetPlasmaReaction } from './PetPlasmaReaction'
import { usePetPlasma } from './usePetPlasma'
import { useWorkDrawing } from './petWorkAtlas'
import { PetWorkAccent } from './PetWorkAccent'
import { PetScriptEffects } from './PetScriptEffects'
import { PetScriptTray } from './PetScriptTray'
import type { PetScriptTurn } from './petScriptTurn'
import { usePetScriptWork } from './usePetScriptWork'
import { useScriptAside } from './useScriptAside'
import type { PetRigInput } from './petMotion'
import { PetHideAndSeek, PetPeek } from './PetPeek'
import { PetToss } from './PetToss'
import type { Toss } from './petMischief'
import { PetTears } from './PetTears'
import './petMischief.css'
import './petDash.css'
import './petKnock.css'
import { GardenBunny, PetAccents } from './PetAccents'
import { PET_HANDOFF_EVENT, type PetHandoffDetail } from './petHandoff'
import type { PetNodePin, PetWire } from './petNodeReference'
import { assistantFileDropHandlers } from './assistantFileDrop'
import { HeldPicture } from './PetCatch'
import { GardenLights, PetLetterCard, Postmark } from './PetLetterCard'
import { usePetArtwork } from './usePetArtwork'
import { GardenFlower, PetKeepsakeArt } from './PetKeepsakeArt'
import { PetMemoryProp } from './PetMemoryProp'
import type { Drawing, Choice } from './petPost'
import { usePetExpression } from './usePetExpression'
import type { PetMood } from './petChat'
import { petCueLabel, petWorkLabel, petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import { setCanvasPetEnabled, useCanvasPetScale, usePetHandoffEffect, usePuppyCaged } from './petPreference'
import { GardenPuppy } from './GardenPuppy'
import { PuppySprite } from './PuppySprite'
import { PuppyCage } from './PuppyCage'
import { PuppyDuet } from './PuppyDuet'
import type { startKittenLife } from './kittenLife'
import { PetRompArt } from './PetRompArt'
import type { PuppyEvents } from './puppyBond'
import { startPetLife, type PetAction, type PetFrame, type PetMemory } from './petLife'
import { PET_SIZE } from './petStage'
import { GRIP_MOUTH } from './petGrip'
import { PET_NAME, petWords } from './petWords'
import { createLinePicker } from './petChatter'
import './canvasPet.css'
import './petCelebration.css'

type Props = {
  projectId: string
  canvasId: string
  turn?: PetScriptTurn
  draftDocument?: string
  onOpen: (actor: HTMLButtonElement, pin?: PetNodePin, files?: File[]) => { extraFor: string } | false | void
  onActor: (actor: HTMLButtonElement | null) => void
  phase: PetWorkPhase
  cue?: PetWorkCue
  onClose: () => void
  chatting: boolean
  pin?: PetNodePin
  mood: PetMood
  memory: PetMemory
  fallback: React.ReactNode
}

export default function CanvasPet({ projectId, canvasId, turn, draftDocument, onOpen, onActor, phase: chatPhase, cue: chatCue, onClose, chatting, pin, mood, memory, fallback }: Props) {
  const { i18n, t } = useTranslation()
  const copy = petWords(i18n.language)
  const en = i18n.language.startsWith('en')
  const anchor = React.useRef<HTMLSpanElement>(null)
  const layer = React.useRef<HTMLDivElement>(null)
  const actor = React.useRef<HTMLButtonElement>(null)
  const garden = React.useRef<HTMLButtonElement>(null)
  const menu = React.useRef<HTMLDivElement>(null)
  const controller = React.useRef<ReturnType<typeof startPetLife>>(undefined)
  const preferredScale = useCanvasPetScale()
  const [size, setSize] = React.useState(PET_SIZE)
  const puppyCaged = usePuppyCaged()
  const [puppyPresent, setPuppyPresent] = React.useState(false)
  const puppy = React.useRef<PuppyEvents>(undefined)
  const kittenScene = React.useRef<ReturnType<typeof startKittenLife>>(undefined)
  const owner = React.useCallback(() => controller.current?.friend, [])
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
  const [wiring, previewWire] = React.useState<PetWire>()
  const held = pin?.wireSide ? undefined : pin?.nodeId ?? draftDocument
  const wire = wiring ?? (pin?.wireSide ? pin : undefined)
  const handoffEffect = usePetHandoffEffect()
  const showAntenna = !!wiring || !pin?.petMenu || handoffEffect === 'wire'
  const linked = useGenerationCanvasStore(state => !!wire && state.nodes.some(node => node.id === wire.nodeId))
  const resting = (!frame.work && frame.pose === 'idle') || (!!(held || linked) && frame.work === 'idle')
  const { expression: reaction, recordPetCatch, activeDrop, catchingCard, flight } =
    usePetExpression(chatting, held, mood, offering, resting, pin?.wireSide ? pin.nodeId : undefined)
  React.useLayoutEffect(() => { if (draftDocument) recordPetCatch(draftDocument) }, [draftDocument, recordPetCatch])
  const carrying = frame.line === 'carry' || frame.line === 'pinched'
  const blocked = carrying || !!frame.menu || offering || !!wiring
  const script = usePetScriptWork(projectId, canvasId, turn, blocked, lightweight, en)
  const working = script.active && chatPhase !== 'waiting' && chatPhase !== 'error'
  const phase = working ? (script.delivery.unit === 'asset' ? 'writing' : 'reading') : chatPhase
  const cue = working ? 'script' : chatCue
  // A draft ribbon is purely visual. Only real tool activity sets a work
  // phase, starts progress reporting or delivers cards.
  // A running tool may finish after the user has explicitly detached its source.
  // A dropped document and a wire both prevent reuse from chat history.
  // A one-turn handoff can still show its working ribbon while the pin is present.
  const ribbonNodeId = linked ? (showAntenna ? wire?.nodeId : undefined)
    : working && (!turn?.fromWire || held === script.nodeId) ? script.nodeId : undefined
  const ribbonSide = linked ? wire?.wireSide : undefined
  const lastRibbon = React.useRef<PetNodePin>(undefined)
  React.useLayoutEffect(() => {
    if (ribbonNodeId) lastRibbon.current = { nodeId: ribbonNodeId, wireSide: ribbonSide }
  }, [ribbonNodeId, ribbonSide])
  // Preserve the last anchor while the shared effect reels in the ribbon.
  const source = ribbonNodeId ? { nodeId: ribbonNodeId, wireSide: ribbonSide } : lastRibbon.current
  const { aside, onTug, onStar } = useScriptAside(host, actor, memory, en,
    working ? script.key : ribbonNodeId, working)
  const star = React.useRef<HTMLButtonElement>(null)
  const showStar = working && !blocked && !script.pending
  React.useLayoutEffect(() => {
    const el = actor.current, spark = star.current
    if (!el || !spark || !showStar) return
    const place = () => {
      spark.style.transform = el.style.transform
      spark.dataset.side = el.getBoundingClientRect().left > window.innerWidth / 2 ? 'right' : 'left'
    }
    place()
    const watch = new MutationObserver(place)
    watch.observe(el, { attributeFilter: ['style'] })
    return () => watch.disconnect()
  }, [showStar, host])
  const onDuty = petWorking(phase) || phase === 'waiting'
  const letter = frame.letter
  const hasLetter = !!letter
  const paper = letter?.index === undefined || letter.drawing ? frame.souvenir : letter.pages[letter.index]
  const art = usePetArtwork(host, letter ? paper : undefined, en, closePaper)
  const canRead = !chatting && !onDuty && !offering && !held
  const summonHint = !puppyPresent ? copy.puppySpace : puppyCaged ? copy.unlockPuppy
    : !canRead || wire || art.preparing || script.pending ? copy.puppyBusy : undefined
  const plasma = usePetPlasma(actor, frame, !!host && canRead && !blocked && !crowded && !frame.shoe && !carrying &&
    !reaction && !wire && !script.pending && !art.preparing && !toy && !floor)
  const expression = wiring ? 'wink' : catchingCard ? reaction : working && !blocked ? undefined : plasma.sprite ?? reaction
  const mailTitle = en ? 'Garden mail and sketchbook' : '花圃来信和画册'
  const pose = carrying ? frame.pose : expression ?? (art.preparing ? 'draw' : frame.pose)
  const playing = canRead && !expression && !frame.menu
  const knock = !offering && !wiring && !catchingCard ? frame.knock : undefined
  const inHands = frame.plaything ?? (pose === 'walk' ? floor?.carried : undefined)
  const line = !expression && frame.line && copy[frame.line]
  const visit = expression || carrying ? undefined : frame.visit
  const drawing = useWorkDrawing(expression || carrying || frame.knock || visit || art.preparing ? undefined :
    working && script.landing ? { outfit: frame.look?.outfit ?? 'lilac', action: 'ask' } : frame.look)
  const upset = !expression && (frame.story === 'bonk' || frame.story === 'tumble')
  const tears = !upset ? null : pose === 'land' ? 'bump' : pose === 'flail' ? 'cry' : pose === 'pout' ? 'sniff' : null
  const speech = visit?.line?.[en ? 1 : 0] || (!expression && frame.memoryLine?.[en ? 1 : 0]) ||
    (line && line[frame.choice ?? 0])

  React.useLayoutEffect(() => {
    setHost(anchor.current?.closest('.workbench-generation')?.querySelector<HTMLElement>('.workbench-generation__canvas') ?? null)
  }, [])
  React.useLayoutEffect(() => {
    if (!host || !actor.current || !layer.current || !garden.current) return
    const pick = createLinePicker()
    const life = startPetLife({
      host, layer: layer.current, actor: actor.current, garden: garden.current, memory, rig: rig.current, puppy, kittenScene,
      show: next => setFrame({ ...next, choice: pick(next) }),
      onToy: setToy,
      onFloor: setFloor,
      onDecorate: decorate,
      crowded: setCrowded, resized: setSize,
    })
    controller.current = life
    const target = actor.current
    onActor(target)
    const receive = (event: Event) => {
      const { nodeId, phase, wireSide, from, petMenu } = (event as CustomEvent<PetHandoffDetail>).detail
      if (wireSide) previewWire(phase === 'enter' ? { nodeId, wireSide } : undefined)
      else offer(phase === 'enter')
      if (phase !== 'drop') return
      event.preventDefault()
      life.closeMenu()
      life.handed()
      if (petMenu) {
        onOpen(target)
        if (from) recordPetCatch(nodeId, from, nodeId)
        return
      }
      const receipt = onOpen(target, { nodeId, wireSide })
      if (!wireSide && receipt !== false) recordPetCatch(nodeId, from, receipt?.extraFor)
    }
    target.addEventListener(PET_HANDOFF_EVENT, receive)
    return () => {
      target.removeEventListener(PET_HANDOFF_EVENT, receive)
      onActor(null)
      life.destroy()
      controller.current = undefined
    }
  }, [host, memory, onOpen, onActor, recordPetCatch])
  React.useLayoutEffect(() => { controller.current?.resize(preferredScale) }, [host, preferredScale])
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
      // Leave Xiaobai and the cage door visible beside the flower bed.
      const head = point.y - size - 9
      const below = point.y + 25
      const fitsAbove = head - height >= 68
      const fitsBelow = below + height + 64 <= root.clientHeight
      if (fitsAbove || fitsBelow) {
        const x = Math.max(6, Math.min(root.clientWidth - panel.offsetWidth - 6, point.x - panel.offsetWidth / 2))
        panel.dataset.side = fitsAbove ? 'above' : 'below'
        panel.style.left = x + 'px'
        panel.style.top = (fitsAbove ? head - panel.offsetHeight : below) + 'px'
        panel.style.setProperty('--tip', point.x - x + 'px')
        return
      }
      delete panel.dataset.side
      const gap = size / 2 + (hasLetter ? 34 : 5)
      const dx = point.x + panel.offsetWidth + gap + 6 <= root.clientWidth
        ? point.x + gap : point.x - gap - panel.offsetWidth
      panel.style.left = Math.max(6, Math.min(root.clientWidth - panel.offsetWidth - 6, dx)) + 'px'
      // Keep both the top navigation and the bottom tools usable while playing.
      const top = Math.min(72, root.clientHeight - height - 6)
      panel.style.top = Math.max(top, Math.min(root.clientHeight - height - 64,
        point.y - size / 2 - height / 2)) + 'px'
    }
    reposition()
    const observer = new ResizeObserver(reposition)
    observer.observe(panel)
    observer.observe(root)
    panel.querySelector<HTMLButtonElement>('[data-pet-action]')?.focus({ preventScroll: true })
    return () => observer.disconnect()
  }, [frame.menu, hasLetter, summonHint, size])

  function closePaper() {
    controller.current?.closeMenu()
    actor.current?.focus({ preventScroll: true })
  }

  function play(name: PetAction) {
    if (chatting) onClose()
    if (name === 'off') { setCanvasPetEnabled(false); return }
    controller.current?.action(name)
    actor.current?.focus({ preventScroll: true })
  }

  return <>
    <span ref={anchor} hidden />
    {(!host || crowded) && !chatting && fallback}
    {host && actor.current && (source || script.pending) &&
      <PetScriptEffects runKey={script.key} host={host} actor={actor.current} active={!!ribbonNodeId} preview={!!wiring}
        nodeId={source?.nodeId} side={source?.wireSide} landing={script.landing} onLanded={script.onLanded} onTug={onTug} lightweight={lightweight} />}
    {host && script.delivery.runId && <PetScriptTray key={script.delivery.runId} host={host} projectId={projectId}
      delivery={script.delivery} landed={script.landed} en={en} nodeId={script.nodeId} />}
    {host && createPortal(<div ref={layer} data-pet-layer="" data-offered={offering || undefined} data-wiring={wiring?.nodeId} data-playing={!!frame.menu}
      data-lightweight={lightweight || undefined} data-holding={!!held || undefined} data-tossing={!!flight?.toss || undefined}
      className="canvas-pet-layer">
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
      <GardenKitten host={host} actor={actor} puppy={puppy} scene={kittenScene} />
      <GardenPuppy host={host} owner={owner} events={puppy} memory={memory} en={en}
        locked={puppyCaged} onPresence={setPuppyPresent}
        decorated={!!decoration} busy={onDuty || chatting || blocked || !!held || !!wire} />
      <button ref={actor} type="button" data-canvas-pet="" data-pet-pose={pose} data-pet-work={phase} data-pet-cue={cue}
        data-puppy-beat={frame.puppyBeat} data-pet-celebrating={frame.celebrating}
        data-romp-beat={frame.romp?.beat}
        data-pet-duet={frame.duet || undefined}
        data-static-ready={plasma.sparkReady || undefined} data-kitten-ready={plasma.kittenReady || undefined}
        data-plasma-pose={plasma.pose}
        data-pet-script={working || undefined} data-pet-linked={linked && !wiring ? wire?.nodeId : undefined}
        {...assistantFileDropHandlers<HTMLButtonElement>((files, target) => {
          controller.current?.closeMenu()
          controller.current?.handed()
          onOpen(target, undefined, files)
        }, offer)}
        data-pet-outfit={drawing?.outfit} data-work-action={drawing?.action}
        style={{ width: size, height: size, left: -size / 2, top: -size }}
        data-pet-story={frame.story} data-pet-game={frame.pastime} data-pet-rim={frame.rim} data-pet-knock={knock}
        data-pet-trick={frame.trick} data-pet-contact={frame.contact} data-pet-snack={frame.snack}
        data-pet-visiting={visit?.id} data-pet-edge={visit?.edge}
        data-pet-grip={visit?.phase ? visit.id : undefined} data-pet-catching={catchingCard?.id}
        data-chatting={chatting || undefined} data-hide-edge={frame.edge} data-pet-running={frame.running || undefined}
        data-carrying={carrying ? 'true' : undefined}
        data-pet-shoe={frame.shoe?.pose}
        data-left={(!plasma.pose && !expression && frame.left) || undefined}
        aria-label={copy.open + ' · ' + PET_NAME} aria-description={copy.hint} aria-expanded={!!frame.menu || chatting}
        onClick={event => {
          if (chatting) { host.querySelector<HTMLTextAreaElement>('[data-pet-chat] textarea')?.focus(); return }
          if (event.detail === 0 || event.detail === 2 || onDuty || (!event.currentTarget.dataset.petSession &&
              host.querySelector('[data-pet-reply]')) || (event.nativeEvent as PointerEvent).pointerType === 'touch') {
            onOpen(event.currentTarget, visit && !linked ? { nodeId: visit.id } : undefined)
          }
        }} draggable={false}>
        <span className="pet-figure" style={{ width: PET_SIZE, height: PET_SIZE,
          '--puppy-unit': frame.puppyBeat ? PET_SIZE / size : undefined,
          transform: size === PET_SIZE ? undefined : `scale(${size / PET_SIZE})` } as React.CSSProperties}>
          {frame.heading !== undefined && !expression && <span className="pet-trail" aria-hidden="true"
            style={{ rotate: frame.heading + 'rad' }}><i /><i /><i /><i /></span>}
          {!lightweight && <PetWeather idle={pose === 'idle'} onTickle={onTickle} resting={!expression && !carrying && !frame.story &&
            !frame.work && !visit && !frame.running && !chatting && !offering && !onDuty && !frame.menu && !speech &&
            (pose === 'idle' || pose === 'walk')} />}
          {visit ? <PetPeek frame={visit} /> : frame.peek && frame.edge && !expression && !carrying ?
            <PetHideAndSeek edge={frame.edge} phase={frame.peek} caught={pose === 'tease'} /> : <span className="pet-character">
            {frame.shoe ? <PetShoe {...frame.shoe} /> : knock ? <span className="pet-knocking" aria-hidden="true">
              <i /><i /><PetBowGuide />
            </span> : <PetSprite pose={pose === 'sleep' ? 'bunnyNap' : pose} size={PET_SIZE}
              work={drawing} rig={lightweight ? undefined : rig.current} />}
            {plasma.ready && <PetPlasmaReaction pose={plasma.pose} />}
            {(offering || flight?.toss) && <OpenHands />}
            {frame.romp?.effect && <PetRompArt effect={frame.romp.effect} animal={frame.romp.animal} />}
            {drawing && !lightweight && !script.landing && <PetWorkAccent action={drawing.action} outfit={drawing.outfit} />}
            {playing && inHands && <PetToyHands item={inHands} />}
            {playing && frame.pastime && <PetPastime kind={frame.pastime} pose={pose} />}
            {tears && <PetTears kind={tears} />}
            {(catchingCard || (!linked && (held || frame.work))) && !carrying && !drawing && !wiring &&
              <HeldPicture key={activeDrop?.sequence} id={catchingCard?.id ?? held} pose={pose}
                work={frame.work} practice={activeDrop?.practice} flight={flight} />}
            {paper && !held && <HeldPicture pose={pose}><PetKeepsakeArt {...paper} /></HeldPicture>}
            {frame.trick && !held && !expression && (pose === 'study' || pose === 'caught' || pose === 'proud') &&
              <HeldPicture pose={pose} work={pose === 'proud' ? 'done' : 'waiting'} />}
          </span>}
          <span className="pet-pat-heart" aria-hidden="true">♥</span>
          {frame.puppyBeat && <PuppyDuet beat={frame.puppyBeat} still={lightweight} />}
          {frame.crumbs && <span className="pet-crumbs" style={{ top: PET_SIZE - GRIP_MOUTH - (visit?.rise ?? 0) }} aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>}
          {!expression && frame.accent && <PetAccents kind={frame.accent} />}
        </span>
        {!puppyPresent && <span className="pet-pocket-puppy" aria-hidden="true">
          <PuppySprite pose="lie" still />
          {puppyCaged && <PuppyCage still />}
        </span>}
        {playing && !speech && !carrying && !visit && !frame.peek &&
          <span className="pet-nameplate" aria-hidden="true">{PET_NAME}</span>}
        {(offering || wiring) && <IncomingHint wire={!!wiring}>{wiring ? copy.tieRibbon : copy.catchMe}</IncomingHint>}
        {onDuty && (!chatting || working) && !wiring && !offering && !carrying && !speech && !frame.menu && !visit &&
          <span className="pet-duty" aria-hidden="true">
            {petWorking(phase) && <i />}{working ? script.duty : cue ? petCueLabel(cue, en) : petWorkLabel(phase, en)}
          </span>}
        {aside && !blocked && !speech && !visit && <span className="pet-aside" data-pet-thought="" key={aside.words}
          data-side={aside.offset.y > -size ? (aside.offset.x > 0 ? 'right' : 'left') : 'top'}
          style={{ left: aside.offset.x + size / 2, top: aside.offset.y + size, width: aside.width }}>{aside.words}</span>}
        {pose === 'sleep' && <span className="pet-snooze" aria-hidden="true">z<span>z</span></span>}
        {(pose === 'plop' || (!expression && frame.effect)) && <span key={frame.effect} data-pet-effect={pose === 'plop' ? 'stars' : frame.effect} aria-hidden="true">
          <i /><i /><i /><i /><i /><i />
        </span>}
        {speech && frame.bubble && <span key={speech} className="pet-aside" aria-hidden="true"
          data-pet-line={frame.memoryLine || visit?.line ? undefined : frame.line}
          data-side={frame.bubble.y > -size ? (frame.bubble.x > 0 ? 'right' : 'left') : 'top'}
          style={{ left: frame.bubble.x + size / 2, top: frame.bubble.y + size,
            ...(frame.bubble.width && { width: frame.bubble.width, padding: '6px 7px', fontSize: 11.5,
              bottom: `calc(100% + ${6 + (frame.bubble.rise ?? 0)}px)`, '--tip': -frame.bubble.x - 4 + 'px' }) }}>
          {speech}
        </span>}
      </button>
      {showStar && <button type="button" ref={star} className="pet-script-star" onClick={onStar}
        aria-label={t('generationCommon.scriptDocument.thought')} data-canvas-pointer-lock="true">
        <svg viewBox="0 0 22 22" aria-hidden="true"><path d="M11 1Q12 10 21 11Q12 12 11 21Q10 12 1 11Q10 10 11 1Z" /></svg>
      </button>}
      {letter && <div ref={menu} data-pet-paper="" onContextMenu={e => e.preventDefault()}
        onBlur={e => {
          if (e.relatedTarget instanceof Node && !layer.current?.contains(e.relatedTarget)) controller.current?.closeMenu()
        }}>
        <PetLetterCard letter={letter} art={art} en={en} onAct={action => controller.current?.respond(action)} close={closePaper} />
      </div>}
      {frame.menu && !letter && <div ref={menu} className="pet-actions" data-canvas-keyboard-lock="" role="group" aria-label={copy.actions + ' · ' + PET_NAME}
        onContextMenu={e => e.preventDefault()}
        onBlur={e => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) controller.current?.closeMenu() }}>
        <div className="pet-actions__title">
          <strong>{PET_NAME}</strong>
          <PetSoundSwitch en={en} />
          {canRead && <button type="button" className="pet-mail-shortcut" title={mailTitle} aria-label={mailTitle}
            onClick={() => controller.current?.openLetter(art.bookmark)}><Postmark /></button>}
          <button type="button" aria-label={copy.close}
            onClick={closePaper}>
            <IconX size={15} aria-hidden="true" />
          </button>
        </div>
        <div className="pet-actions__pair">
          <button type="button" data-pet-action="nap" onClick={() => play('nap')}>
            <span className="pet-actions__portrait" aria-hidden="true">
              <PetSprite pose={frame.sleeping ? 'stretch' : 'bunnyNap'} size={46} />
            </span>
            {frame.sleeping ? copy.wake : copy.nap}
          </button>
          <button type="button" data-pet-action="summon" onClick={() => play('summon')}
            disabled={!!summonHint} title={summonHint} aria-description={summonHint}>
            <span className="pet-actions__portrait" aria-hidden="true">
              <PuppySprite pose={puppyCaged ? 'lie' : 'jump'} still />
            </span>
            {puppyCaged && <IconLock className="pet-actions__lock" size={14} aria-hidden="true" />}
            {copy.summon}
          </button>
        </div>
        <PetTaskShortcut en={en} close={closePaper} />
        <div className="pet-actions__tip">{summonHint ?? copy.howTo}</div>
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
