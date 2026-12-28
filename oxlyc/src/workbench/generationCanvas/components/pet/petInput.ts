import type { PetAction, PetDrop, PetElements, PetFrame, Lift } from './petFrames'
import type { PlayStage, petCardPlay } from './petCardPlay'
import type { createLeisure } from './petLeisure'
import type { PetPoint } from './petPaths'
import { createPetCircle, createPetGestures } from './petGestures'
import { tapStory, type PetTap } from './petStories'
import { carryCaption, liftByShoe, prepareShoes, shoeAt } from './petShoe'
import { bubbleOffset, PET_SIZE, petPanels } from './petStage'
import { dropTarget } from './petVisits'

type InputStage = Pick<PetElements, 'actor' | 'rig'> &
  Pick<PlayStage, 'host' | 'layer' | 'memory' | 'show' | 'motion' | 'signal' | 'typing' | 'place' |
    'delayed' | 'stop' | 'idle' | 'field' | 'feet'> & {
    cards: ReturnType<typeof petCardPlay>
    leisure: ReturnType<typeof createLeisure>
    readonly paused: boolean
    readonly menu: boolean
    readonly walk?: Animation
    readonly chatting: boolean
    readonly waiting: boolean
    readonly performing: boolean
    readonly directedWalk: boolean
    readonly lastShow: number
    action: (name: PetAction, tap?: PetTap) => void
    napping: () => boolean
    pose: (value: PetFrame['pose'], line?: PetFrame['line'], effect?: PetFrame['effect']) => void
    settle: (target: PetPoint, drop: PetDrop) => void
    beginPress: () => boolean
    joinGame: () => void
    dropped: () => void
    romp: (event: PointerEvent, overNode: boolean) => boolean
    openMenu: () => void
    closeMenu: () => void
    released: () => void
    onPointer: () => void
    beckon: (cursor: PetPoint, dx: number) => void
    twirl: (direction: 'clockwise' | 'counterclockwise') => void
  }

// Input owns pointer capture and remembers raw screen coordinates even while
// a conversation is open. Movement and scheduling stay with the life cycle.
export function bindPetInput(stage: InputStage) {
  const { actor, host, layer, rig, memory, show, motion, cards, leisure, pose, place, delayed,
    idle, stop, settle, action, closeMenu, typing, napping } = stage
  const events = { signal: stage.signal }
  let lift: Lift | undefined, press: Lift | undefined
  let shoes: ReturnType<typeof liftByShoe> | undefined
  let hoverUntil = 0
  let pendingPat = 0
  let moved = false
  let pointer: PetPoint | undefined
  let lastPointer: PetPoint | undefined
  let outsidePress = false
  let comfortUntil = 0
  const gestures = createPetGestures()
  const circle = createPetCircle()
  const resetGestures = () => { gestures.reset(); circle.reset() }
  const cancelPat = () => window.clearTimeout(pendingPat)
  const needsComfort = () => actor.matches('[data-pet-story="bonk"], [data-pet-story="tumble"], [data-pet-shoe="huff"]')

  function release(event?: PointerEvent, cancelled = true) {
    if (press && (!event || press.id === event.pointerId)) {
      const { id } = press
      press = undefined
      if (actor.hasPointerCapture(id)) actor.releasePointerCapture(id)
      if (stage.walk?.playState === 'paused') stage.walk.play()
      return
    }
    if (!lift || (event && lift.id !== event.pointerId)) return
    const old = lift
    const shoeAngle = shoes?.finish()
    shoes = undefined
    lift = undefined
    rig.hold = undefined
    actor.style.removeProperty('--carry-x')
    actor.style.removeProperty('--carry-y')
    actor.style.removeProperty('--pet-swing')
    actor.removeAttribute('data-pet-cheek')
    if (old.moved) {
      const inspect = !cancelled && event ? dropTarget(host, event) : undefined
      if (cancelled || !event || !stage.romp(event, !!inspect)) {
        if (!cancelled && !inspect) stage.dropped()
        settle(cancelled ? old.feet : stage.feet, { cancelled, inspect, shoeAngle, pinched: !!old.cheek,
          dizzy: old.travel > 580 && old.travel > Math.abs(stage.feet.x - old.feet.x) * 1.65 })
      }
    } else if (cards.current && !cancelled && motion.matches) delayed(idle, 2400)
    else if (cards.current && !cancelled) cards.spotted(true)
    else idle()
    if (actor.hasPointerCapture(old.id)) actor.releasePointerCapture(old.id)
  }

  actor.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || stage.paused) return
    e.stopPropagation()
    if (needsComfort()) comfortUntil = Date.now() + 900
    const keepPlaying = stage.beginPress()
    moved = false
    const rect = actor.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width - .5, y = (e.clientY - rect.top) / rect.height
    const cheek = y > .28 && y < .54 && Math.abs(x) > .085 && Math.abs(x) < .31 ? Math.sign(x) : 0
    const shoe = shoeAt(x + .5, y)
    if (shoe) void prepareShoes()
    lift = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, feet: stage.feet, moved: false,
      travel: 0, lastX: e.clientX, cheek, shoe }
    if (keepPlaying) { press = lift; lift = undefined }
    actor.setPointerCapture(e.pointerId)
  }, events)
  actor.addEventListener('pointermove', e => {
    if (press?.id === e.pointerId && Math.hypot(e.clientX - press.start.x, e.clientY - press.start.y) >= 5 * stage.field.scale) {
      leisure.end()
      stop()
      lift = { ...press, feet: stage.feet }
      press = undefined
    }
    if (!lift || lift.id !== e.pointerId) return
    e.stopPropagation()
    const dx = (e.clientX - lift.start.x) / stage.field.scale, dy = (e.clientY - lift.start.y) / stage.field.scale
    const cursor = { x: (e.clientX - stage.field.viewport.left) / stage.field.scale,
      y: (e.clientY - stage.field.viewport.top) / stage.field.scale }
    if (!lift.moved) {
      if (Math.hypot(dx, dy) < 5) return
      if (cards.current) stop()
      memory.napUntil = 0
      lift.moved = moved = true
      if (lift.shoe) {
        pose('carry', 'carry')
        shoes = liftByShoe(stage, lift.shoe, cursor)
      } else if (lift.cheek) {
        actor.dataset.petCheek = lift.cheek < 0 ? 'left' : 'right'
        pose('pinch', 'pinched', 'hearts')
        delayed(() => { if (lift?.moved) pose('squish', 'pinched') }, 690)
      } else {
        if (cards.caught) {
          show({ pose: 'carry', line: 'carry', effect: 'stars', bubble: bubbleOffset(stage.field, stage.feet),
            memoryLine: ['轻点！我知道错啦！', 'Gently! I’m sorry!'] })
        } else pose('carry', 'carry', 'stars')
        delayed(() => { if (lift?.moved) pose('flail', 'carry') }, 730)
      }
    }
    const half = stage.field.size / 2
    const x = Math.min(stage.field.width - half, Math.max(half, lift.feet.x + dx))
    const y = Math.min(stage.field.height - 4, Math.max(stage.field.size, lift.feet.y + dy))
    const swing = (e.clientX - lift.lastX) / stage.field.scale
    lift.travel += Math.abs(swing)
    lift.lastX = e.clientX
    if (shoes?.move(cursor)) return
    carryCaption(actor, stage.field, { x, y })
    const unit = PET_SIZE / stage.field.size
    rig.hold = { dx: dx * unit, dy: dy * unit, cheek: lift.cheek, travel: lift.travel }
    if (!motion.matches) actor.style.setProperty('--pet-swing', Math.max(-17, Math.min(17, swing * .72)) + 'deg')
    place({ x, y })
  }, events)
  actor.addEventListener('pointerup', e => { e.stopPropagation(); release(e, false) }, events)
  actor.addEventListener('pointercancel', e => release(e), events)
  actor.addEventListener('lostpointercapture', e => release(e), events)
  actor.addEventListener('click', e => {
    if (e.detail && moved) { e.preventDefault(); e.stopPropagation() }
    else if ((leisure.active || cards.gripping) && e.detail === 1) {
      if (motion.matches) return
      actor.querySelector('.pet-pat-heart')?.animate([{ opacity: 0, translate: '0 4px' }, { opacity: 1, offset: .28 },
        { opacity: 0, translate: '0 -23px' }], { duration: 1000 })
      // A second press cancels this just like a pat, leaving double-click for chat.
      if (actor.dataset.petGame) pendingPat = window.setTimeout(stage.joinGame, 260)
    } else if (e.detail === 1 && (e as PointerEvent).pointerType !== 'touch' && !stage.chatting && !cards.current) {
      const rect = actor.getBoundingClientRect()
      const tap = tapStory((e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height)
      pendingPat = window.setTimeout(() => action('pat', tap), 260)
    }
    moved = false
  }, events)
  actor.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse' || lift || stage.paused || stage.menu || cards.gripping || leisure.active) return
    hoverUntil = Date.now() + 6000
    if (cards.current && stage.performing && !cards.current.noticed && !motion.matches && Date.now() - stage.lastShow > 900) {
      cards.spotted(false)
      return
    }
    if (stage.performing || stage.chatting || (stage.walk && (stage.directedWalk || cards.current))) return
    if (stage.walk || actor.dataset.petPose === 'idle') { stop(); idle() }
  }, events)
  actor.addEventListener('pointerleave', () => {
    hoverUntil = 0
    if (!lift && !stage.menu && !stage.paused && !stage.walk && !stage.performing && actor.dataset.petPose === 'wink') delayed(idle, 300)
  }, events)
  // OS file drags don't dispatch pointerenter. Hold the live drop target
  // under the cursor, even if it was in the middle of a stride.
  actor.addEventListener('dragover', event => {
    if (!event.dataTransfer?.types.includes('Files') || stage.paused || stage.menu || lift) return
    hoverUntil = Date.now() + 1500
    if (stage.walk) { leisure.end(); stop(); idle() }
  }, events)
  actor.addEventListener('contextmenu', e => {
    e.preventDefault()
    e.stopPropagation()
    if (lift || stage.paused) return
    stage.openMenu()
  }, events)
  actor.addEventListener('keydown', e => {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!dx && !dy && e.key !== 'Home') return
    e.preventDefault()
    e.stopPropagation()
    if (lift || press) return
    if (e.key === 'Home') { action('home'); return }
    leisure.end()
    stop()
    memory.napUntil = 0
    settle({ x: stage.feet.x + dx * 44, y: stage.feet.y + dy * 44 }, { cancelled: true })
  }, events)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || (!stage.menu && !lift && !press)) return
    e.stopPropagation()
    e.preventDefault()
    if (lift || press) { moved = true; release() }
    closeMenu()
    actor.focus({ preventScroll: true })
  }, { ...events, capture: true })
  document.addEventListener('pointerdown', e => {
    cancelPat()
    resetGestures()
    if (e.target instanceof Node && layer.contains(e.target)) return
    if (e.target instanceof Element && e.target.closest(petPanels)) return
    closeMenu()
    outsidePress = true
    if (cards.current && !cards.gripping && !leisure.active) { stop(); idle() }
  }, { ...events, capture: true })
  const up = () => {
    outsidePress = false
    stage.released()
  }
  document.addEventListener('pointerup', up, { ...events, capture: true })
  document.addEventListener('pointercancel', up, { ...events, capture: true })
  function interrupt() {
    resetGestures()
    cancelPat()
    if (lift || press) moved = true
    up()
    release()
    closeMenu()
  }
  window.addEventListener('blur', interrupt, events)
  document.addEventListener('visibilitychange', () => { if (document.hidden) interrupt() }, events)
  // Also remember motion inside the chat, including controls that stop
  // propagation. Convert to stage coordinates only when a question arrives.
  const rememberPointer = (e: PointerEvent) => {
    if (e.isPrimary) lastPointer = { x: e.clientX, y: e.clientY }
    if (e.isPrimary && e.pointerType === 'mouse' && leisure.active) {
      pointer = { x: (e.clientX - stage.field.viewport.left) / stage.field.scale, y: (e.clientY - stage.field.viewport.top) / stage.field.scale }
      stage.onPointer()
    }
    if (e.isPrimary && e.pointerType === 'mouse' && !e.buttons && !stage.paused && !stage.walk) {
      const unit = PET_SIZE / stage.field.size
      rig.look = { x: ((e.clientX - stage.field.viewport.left) / stage.field.scale - stage.feet.x) * unit,
        y: ((e.clientY - stage.field.viewport.top) / stage.field.scale - stage.feet.y) * unit + PET_SIZE * .61, at: performance.now() }
      if (lift || press || outsidePress || stage.chatting || stage.waiting || stage.menu || motion.matches) {
        circle.reset()
        return
      }
      const direction = circle.sample(rig.look.x, rig.look.y - PET_SIZE * .11, e.timeStamp)
      if (direction && !napping() && !typing()) stage.twirl(direction)
    }
  }
  host.addEventListener('pointermove', rememberPointer, { ...events, capture: true })
  host.addEventListener('pointerdown', rememberPointer, { ...events, capture: true })
  host.addEventListener('pointermove', e => {
    if (leisure.active || actor.dataset.romp) return
    if (e.pointerType === 'mouse' && e.target instanceof Node && actor.contains(e.target)) hoverUntil = Date.now() + 6000
    if (e.buttons || e.pointerType !== 'mouse' || lift || stage.menu || stage.paused || napping() || stage.walk || stage.chatting || stage.waiting || outsidePress || cards.gripping) {
      gestures.reset()
      return
    }
    pointer = { x: (e.clientX - stage.field.viewport.left) / stage.field.scale, y: (e.clientY - stage.field.viewport.top) / stage.field.scale }
    const x = pointer.x - stage.feet.x
    const y = pointer.y - stage.feet.y
    const unit = PET_SIZE / stage.field.size
    if (Math.abs(x) * unit > 270 || y * unit < -135 || y > 32 || typing() || !(e.target instanceof Element) ||
      // A wave beside Ranran can pass over the puppy or its post. Only
      // unpressed moves reach here, so clicks still belong to those buttons.
      (!actor.contains(e.target) && !e.target.closest('.garden-puppy') &&
        e.target.closest('button, input, a, [role="button"], [data-node-id], [data-canvas-pointer-lock], [contenteditable]'))) {
      gestures.reset()
      return
    }
    const gesture = gestures.sample(x * unit + PET_SIZE / 2, y * unit + PET_SIZE, e.timeStamp)
    if (gesture === 'stroke' && actor.contains(e.target)) action('pat')
    if (gesture === 'beckon') stage.beckon(pointer, x)
  }, events)
  host.addEventListener('pointerleave', () => { pointer = undefined; stage.onPointer(); resetGestures() }, events)
  motion.addEventListener('change', () => { if (lift || press) interrupt(); else { stop(); idle() } }, events)

  return {
    get lift() { return !!lift },
    get press() { return !!press },
    get outsidePress() { return outsidePress },
    get hoverUntil() { return hoverUntil },
    get pointer() { return pointer },
    get lastPointer() { return lastPointer },
    resetGestures,
    cancelPat,
    consumeComfort() {
      if (Date.now() < comfortUntil || needsComfort()) {
        comfortUntil = 0
        return true
      }
      return false
    },
  }
}
