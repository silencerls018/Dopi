import type { PetPose } from './PetSprite'
import { readyMedia } from '../../model/generationResults'
import { readCanvasPetScale } from './petPreference'
import type { PuppyFriend } from './puppyBond'
import type { PetLine } from './petWords'
import type { PetAction, PetDrop, PetElements, PetFrame } from './petFrames'
import { petCardPlay } from './petCardPlay'
import { createLeisure } from './petLeisure'
import { canvasBusy, canvasCovered } from './petMischief'
import { letterAfter, type Drawing } from './petPost'
import { petGarden } from './petGarden'
import { peekGame } from './petPeekGame'
import { petLanding, petWalkTarget, type PetPoint } from './petPaths'
import { at, bubbleOffset, distance, measureGarden, PET_SIZE, petPanels } from './petStage'
import { petWorking, type PetWorkCue, type PetWorkPhase } from './petWork'
import { createWardrobe } from './petWardrobe'
import { startTravel } from './petGait'
import { createWorkMoves, knockPath, workDestination } from './petWorkMoves'
import { assistantThinking, watchPetScene, type PetSceneState } from './petWatch'
import { bindPetInput } from './petInput'
import { reactToLanding } from './petLandingReaction'
import { createPetRomp } from './petRomp'
import { atCover, canvasRim, type NodeHideout, type PetHideout } from './petHideout'
import { petRoute } from './petVisitPath'
import { dashImpact } from './petDash'
import { visitValid } from './petVisits'
import { beatDuration, playTogether, stillBeat, stories, type PetStory, type PetTap } from './petStories'

export type { PetFrame, PetMemory, PetAction } from './petFrames'

const random = (min: number, max: number) => min + Math.random() * (max - min)
const typing = () => document.activeElement?.matches('input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')

/** Movement owns the hit box. Expressive motion is local to the illustration
 * and never writes back to the path, timers or canvas store. */
export function startPetLife({ host, layer, garden, actor, memory, show: render, onToy, onFloor, onDecorate, crowded, resized, rig, puppy, kittenScene }: PetElements) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const abort = new AbortController()
  const events = { signal: abort.signal }
  let preferredSize = Math.round(PET_SIZE * readCanvasPetScale())
  let field = measureGarden(host, preferredSize)
  resized(field.size)
  function measure() {
    const next = measureGarden(host, preferredSize)
    if (next.size !== field.size) resized(next.size)
    return next
  }
  let feet = memory.feet ?? field.home ?? { x: field.width - 100, y: field.height - 95 }
  let walk: Animation | undefined
  let directedWalk = false
  let timer = 0
  let paused = false
  let menu = false
  let quietUntil = 0
  let lastResult = -Infinity
  let pendingLayout = false
  let first = true
  let step = 0
  let performing = false
  let duet: { cancel: () => void } | undefined
  // Reserve the whole invitation, including the wave before contact.
  // Otherwise an autonomous visit can interrupt a summoned companion.
  const show = (frame: PetFrame) => render(duet ? { ...frame, duet: true } : frame)
  function endDuet() {
    const previous = duet
    duet = undefined
    previous?.cancel()
  }
  let chatting = false
  let phase: PetWorkPhase = 'idle'
  const wardrobe = createWardrobe()
  const workMoves = createWorkMoves()
  let workRound = 0
  let strides = 0
  let workTarget: PetPoint | undefined
  let workPose: PetWorkPhase | 'knock' | undefined
  const holdingChoices = () => !!host.querySelector('[data-pet-choices]')
  const currentWork = (): PetWorkPhase | undefined => {
    // A reply can remain visible until dismissed. Celebrate it only once.
    if (phase !== 'idle' && (workRound === 0 || (phase !== 'done' && phase !== 'error'))) return phase
    if (assistantThinking()) return 'thinking'
    if (chatting) return 'idle'
  }
  let bumpAfter = 0
  let cardDashAfter = Date.now() + 60000
  let hiding: PetHideout['edge'] | undefined
  let cover: NodeHideout | undefined
  let reactToPointer: (() => void) | undefined
  let lastShow = Date.now()
  let shyAfter = 0
  let rimAfter = 0
  const lastRim = new Map<PetHideout['edge'], number>()
  const napping = () => (memory.napUntil ?? 0) > Date.now()
  const delayed = (callback: () => void, ms: number) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(callback, ms)
  }
  const bed = petGarden({
    garden, layer, memory, show, onDecorate, delayed, idle, signal: abort.signal, still: () => motion.matches,
    get field() { return field }, get feet() { return feet },
    busy: () => !!(currentWork() || document.hidden),
  })
  const { post } = bed
  const canSpeak = () => !paused && !menu && !input.lift && !input.press && !input.outsidePress && !currentWork() &&
    !typing() && !document.hidden && document.hasFocus() && Date.now() >= Math.max(quietUntil, input.hoverUntil) &&
    !canvasBusy(host)
  const leisure = createLeisure({
    actor, memory, show, delayed, idle, canSpeak, busy: () => !!currentWork() || document.hidden,
    get field() { return field }, get feet() { return feet },
    walk: stroll, explore: path => followPath(path, 'visit', () => { if (!playAtRim()) idle() }),
    story: name => perform(name, true), hide: approachCover,
  })
  const pose = (value: PetPose, line?: PetLine, effect?: PetFrame['effect'], left = false) => {
    const bubble = line && !paused ? bubbleOffset(field, feet) : undefined
    if (bubble) memory.lastAside = Date.now()
    show({ pose: value, line, effect, left, bubble })
  }
  const place = (point: PetPoint) => {
    actor.style.transform = at(point)
    feet = point
  }
  const cards = petCardPlay({
    host, layer, memory, show, onToy, onFloor, motion, puppy, signal: abort.signal,
    get field() { return field },
    get feet() { return feet },
    get interrupted() { return input.lift || paused || menu || chatting },
    typing, canSpeak, busy: () => input.outsidePress || !!typing(), working: () => !!currentWork(),
    acting: () => { performing = true },
    visited: at => { lastShow = at },
    shared: () => post.notice('studio'),
    place, followPath, delayed, stop: () => stop(), idle, refresh: () => refresh('ready'),
  })
  const stop = () => {
    endDuet()
    delete actor.dataset.petApproaching
    if (post.active) { post.close(); menu = false }
    input.cancelPat()
    cards.clear()
    if (!paused) layer.inert = false
    hiding = undefined
    cover = reactToPointer = undefined
    input.resetGestures()
    workPose = undefined
    performing = false
    window.clearTimeout(timer)
    if (walk) {
      const rect = actor.getBoundingClientRect()
      const root = layer.getBoundingClientRect()
      walk.cancel()
      walk = undefined
      workTarget = undefined
      // The button's real, unscaled layout box is always anchored at its feet.
      if (rect.width) place({ x: (rect.left + rect.width / 2 - root.left) / field.scale, y: (rect.bottom - root.top) / field.scale })
    }
    if (!input.lift) memory.feet = feet
  }
  function workCycle(activity: PetWorkPhase) {
    workPose = activity
    performing = true
    if (activity === 'waiting' && holdingChoices()) {
      show({ pose: 'reachOut', work: activity })
      return
    }
    const beats = workMoves(activity, workRound++, motion.matches, wardrobe.cue)
    const play = (index: number) => {
      const beat = beats[index]
      if (beat) {
        show({ ...beat, work: petWorking(phase) ? phase : activity, look: wardrobe.dress(beat.action) })
        if (!motion.matches) delayed(() => play(index + 1), beat.ms)
        return
      }
      workPose = undefined
      performing = false
      // Keep choices still and easy to click. If an aisle is blocked, do
      // another desk action instead of walking through a card or the chat.
      const continuing = petWorking(activity) && petWorking(phase)
      if (!actor.dataset.petLinked && wardrobe.cue !== 'script' && activity !== 'waiting' && (activity === currentWork() || continuing) && !input.outsidePress && workRound % 2 === 1) {
        if (refresh('ready')) return
        const to = workDestination(field, feet, ++strides, Math.random())
        if (to) { stroll(to, 'work', idle); return }
      }
      idle()
    }
    play(0)
  }
  function idle() {
    if (paused || menu || input.lift) return
    endDuet()
    cover = reactToPointer = hiding = undefined
    cards.clear()
    if (!paused) layer.inert = false
    window.clearTimeout(timer)
    workPose = undefined
    performing = false
    const activity = currentWork()
    if (napping()) {
      pose('sleep')
      delayed(idle, Math.max(1, (memory.napUntil ?? 0) - Date.now()))
    } else if (memory.napUntil) {
      memory.napUntil = 0
      perform('wake')
    } else if (activity) {
      workCycle(activity)
    } else if (puppy?.current?.join()) {
      return
    } else if (!motion.matches && leisure.rest(next)) return
    else if (input.hoverUntil > Date.now()) {
      pose('wink')
      // A stationary pointer can be left over her for hours. Always wake
      // up after the hover grace period, even during the shy cooldown.
      const remaining = input.hoverUntil - Date.now()
      if (!motion.matches && remaining >= 2100 && Date.now() >= shyAfter && !assistantThinking()) {
        delayed(() => {
          if (input.hoverUntil <= Date.now() || input.outsidePress || typing() || assistantThinking()) { idle(); return }
          shyAfter = Date.now() + 30000
          perform('shy')
        }, 2100)
      } else delayed(idle, Math.max(1, remaining))
    } else {
      pose('idle')
      if (!motion.matches) delayed(next, step ? random(480, 950) : random(1200, 1600))
    }
  }
  function approachCover(spot: NodeHideout) {
    const arrive = () => {
      field = measure()
      if (currentWork() || !atCover(field, spot, spot.card)) { idle(); return }
      perform('peek', true, spot.edge, spot)
    }
    if (distance(feet, spot.anchor) < .5) arrive()
    else followPath(spot.path, 'visit', arrive)
  }

  function perform(name: PetStory, spontaneous = false, edge?: PetHideout['edge'], spot?: NodeHideout) {
    if (paused || menu || input.lift || (chatting && spontaneous)) return
    stop()
    performing = true
    hiding = edge
    cover = spot
    lastShow = Date.now()
    memory.lastPlay = name
    // Most performances are silent while the user edits the canvas.
    const silent = spontaneous && (!canSpeak() || lastShow - (memory.lastAside ?? 0) < 70000)
    const game = spot ? peekGame() : undefined
    const beats = motion.matches ? [stillBeat(name)] : stories[name]
    const play = (index: number) => {
      if (!performing || paused || menu || input.lift) return
      const beat = beats[index]
      if (!beat || (spontaneous && currentWork())) { idle(); return }
      if (name === 'gift' && (motion.matches || beat.pose === 'hug')) memory.bunny = true
      reactToPointer = undefined
      const reaction = game?.(feet, input.pointer, beat.peek === 'found')
      const line = silent && !reaction ? undefined : name === 'pat' && memory.pats === 2 && beat.line ? 'oneMore' : beat.line
      const topic = beat.line && letterAfter[name]
      const souvenir = beat.pose === 'sketchShow' ? post.favourite() : undefined
      const hello = (name === 'hello' || name === 'wrapped') && line ? post.greeting : undefined
      const memoryLine = !line ? undefined : reaction?.memoryLine ?? hello?.line ?? (souvenir ? post.caption(souvenir) : topic && post.recall(topic))
      const bubble = line ? bubbleOffset(field, feet) : undefined
      if (bubble) memory.lastAside = Date.now()
      const frame: PetFrame = { story: name, pose: souvenir ? 'proud' : reaction?.pose ?? hello?.pose ?? beat.pose, souvenir, line, memoryLine, bubble,
        accent: beat.accent, effect: reaction?.effect ?? beat.effect,
        rim: name !== 'peek' ? edge : undefined, left: name === 'window' && edge === 'right',
        edge: spot?.edge, peek: beat.peek }
      if (game && (beat.peek === 'eyes' || beat.peek === 'head' || beat.peek === 'blink')) {
        // React within the beat. Only proximity changes redraw the face,
        // and a stationary cursor cannot hold the game open indefinitely.
        let near = reaction?.pose === 'hide'
        const reveal = () => show({ ...frame, pose: near ? 'hide' : beat.pose, peek: near ? 'duck' : beat.peek })
        reactToPointer = () => {
          const close = game(feet, input.pointer, false)?.pose === 'hide'
          if (close === near) return
          near = close
          reveal()
        }
        reveal()
      } else show(frame)
      delayed(() => play(index + 1), beatDuration(name, beat, !game && spontaneous && leisure.active))
    }
    play(0)
  }

  function followPath(path: PetPoint[], purpose: 'home' | 'visit', arrived: () => void) {
    const run = () => {
      const target = path.shift()
      if (target) stroll(target, purpose, run)
      else arrived()
    }
    run()
  }

  function playAtRim(dropped = false) {
    if (currentWork() || motion.matches || typing() || input.outsidePress || (!dropped && Date.now() < rimAfter)) return false
    const rim = canvasRim(field, feet)
    if (!rim) return false
    const { edge, anchor } = rim
    if (!dropped && Date.now() - (lastRim.get(edge) ?? -Infinity) < 75000) return false
    const play = () => {
      rimAfter = Date.now() + 24000
      lastRim.set(edge, Date.now())
      perform(edge === 'top' ? 'sky' : edge === 'bottom' ? 'ledge' : 'window', !dropped, edge)
    }
    if (distance(anchor, feet) > 1) stroll(anchor, 'walk', play)
    else play()
    return true
  }

  function stroll(target: PetPoint, purpose: 'walk' | 'home' | 'beckon' | 'visit' | 'run' | 'relocate' | 'jump' | 'work' | 'choice' = 'walk',
    then?: () => void, legMs?: number, romp?: PetFrame['romp']) {
    input.resetGestures()
    directedWalk = purpose === 'home' || purpose === 'relocate' || purpose === 'jump' || purpose === 'choice'
    const start = feet
    const length = distance(start, target)
    const journey = purpose === 'visit'
    const sprint = purpose === 'run'
    const hurry = sprint || directedWalk || (journey && (cards.celebrating || (!leisure.active && cards.current?.occasion !== 'wander')))
    const impact = sprint && Date.now() >= bumpAfter ? dashImpact(field, start, target) : undefined
    const heading = Math.atan2(target.y - start.y, target.x - start.x)
    const time = legMs ?? (purpose === 'work' ? Math.max(520, length * 16)
      : purpose === 'relocate' ? Math.min(1150, 140 + length * 1.85)
      : journey && leisure.active && !hurry ? Math.min(4400, Math.max(650, length * 9.5))
      : hurry ? Math.min(2800, Math.max(300, length * 4.4)) : Math.max(480, length * (journey ? 12 : 10)))
    const working = purpose === 'choice' || (purpose === 'work' && currentWork() !== 'idle')
    show({ pose: 'walk', romp, left: target.x < start.x, running: hurry, heading: hurry && length > 70 ? heading : undefined,
      look: working ? wardrobe.dress('walk') : undefined })
    const path = [start, target]
    if (purpose === 'jump') path.splice(1, 0, {
      x: (start.x + target.x) / 2, y: Math.max(field.bounds.top, (start.y + target.y) / 2 - 86),
    })
    const animation = startTravel(actor, path, length, time, hurry, !!impact, field.size / PET_SIZE)
    walk = animation
    if (!duet && (purpose === 'walk' || purpose === 'run' || purpose === 'home') && length > 78) puppy?.current?.stride(target)
    workTarget = purpose === 'work' || purpose === 'choice' || duet ? target : undefined
    animation.onfinish = () => {
      if (walk !== animation) return
      place(target)
      memory.feet = target
      animation.cancel()
      walk = undefined
      workTarget = undefined
      if (then) { then(); return }
      if (currentWork()) { idle(); return }
      if (purpose === 'beckon') { perform('hello'); return }
      if (impact && !assistantThinking() && !typing() && !input.outsidePress) {
        bumpAfter = Date.now() + 42000
        if (impact === 'bonk') cardDashAfter = Date.now() + 150000
        actor.style.setProperty('--bump-x', Math.cos(heading) * 14 + 'px')
        actor.style.setProperty('--bump-y', Math.sin(heading) * 13 + 'px')
        perform(impact, true)
        return
      }
      if ((purpose === 'walk' || sprint) && playAtRim()) return
      if (field.home && distance(target, field.home) < 42) {
        if (memory.lastPlay !== 'water' && Math.random() < .25) { perform('water', true); return }
        pose('flower', undefined, 'petals')
        delayed(idle, 3000)
      } else idle()
    }
  }
  function requestChoice() {
    actor.dataset.petApproaching = 'true'
    field = measure()
    const { lastPointer } = input
    const aim = lastPointer && {
      x: (lastPointer.x - field.viewport.left) / field.scale,
      y: (lastPointer.y - field.viewport.top) / field.scale,
    }
    const path = aim ? knockPath(field, feet, aim) : []
    const run = () => {
      const leg = path.shift()
      if (leg) {
        const to = petWalkTarget(field.bounds, field.blocks, feet, leg.end)
        if (to && distance(to, leg.end) < .5) {
          stroll(leg.end, 'choice', run, leg.ms)
          return
        }
      }
      // Keep a single reservation across the animation-to-React handoff:
      // the choices must not appear between the last step and the first tap.
      workPose = 'knock'
      performing = true
      show({ pose: 'reach', work: 'waiting', knock: (aim?.x ?? field.width / 2) < feet.x ? 'left' : 'right' })
      delayed(() => {
        delete actor.dataset.petApproaching
        idle()
      }, 1050)
    }
    run()
  }
  function next() {
    if (paused || menu || input.lift || motion.matches) return
    if (currentWork() || (!leisure.active && Date.now() < input.hoverUntil) || napping() || input.outsidePress || Date.now() < quietUntil || canvasCovered(host)) {
      idle()
      return
    }
    // Hold the next autonomous outing until the kitten lets go. The same
    // cancellable timer leaves work, handoffs and user gestures in charge.
    if (actor.dataset.plasmaPose) { delayed(next, 200); return }
    if (refresh('ready')) return
    if (puppy?.current?.join()) return
    // A quiet milestone can interrupt between rounds, never in mid-bite.
    // Keep the current interest so she can return to it after the prank.
    if (cards.playTrick()) return
    if (playNearby(friend)) return
    if (leisure.continuing) { performing = true; leisure.play(cards); return }
    if (bed.wantsToPlay()) { performing = true; lastShow = Date.now(); bed.play(true); return }
    if (leisure.between(++step, input.pointer, rimAfter, Math.max(cardDashAfter, bumpAfter), lastRim)) return
    performing = true
    leisure.play(cards)
  }

  function refresh(state: PetSceneState) {
    if (state === 'hidden') leisure.pause()
    else if (state === 'ready') leisure.resume()
    if (input.lift) return false
    if (cards.gripping && state !== 'hidden') {
      layer.inert = state === 'moving'
      if (state === 'moving' && input.outsidePress) cards.tug()
      if (state === 'ready') field = measure()
      return true
    }
    if (cards.playing && state === 'ready') {
      field = measure()
      bed.position()
      if (cards.toysFit(field)) { layer.inert = false; return true }
    }
    const onSpot = performing && !duet && !workPose && !hiding && !cards.current && !menu && !cards.active
    if (state === 'moving' && (onSpot || cards.playing || (workPose && (wardrobe.cue === 'script' || actor.dataset.petLinked)))) {
      layer.inert = true
      return true
    }
    if (state === 'ready' && !paused) layer.inert = false
    if (cards.active) { stop(); idle() }
    // A slow press selects the card and opens its editor before the first
    // drag frame. Do not run away from the handoff while the pointer is down.
    if (state === 'ready' && input.outsidePress && !paused && !first) {
      pendingLayout = true
      return false
    }
    pendingLayout = false
    if (state !== 'ready') {
      // The pet lives in screen coordinates. Hold its spot during a gesture
      // and let pointer events through until we can measure the new obstacles.
      const standing = !!walk || !!hiding || !!cards.current || menu || performing
      stop()
      menu = false
      paused = true
      layer.inert = true
      if (state === 'hidden' || first) layer.hidden = true
      if (standing) pose(napping() ? 'sleep' : 'idle')
      return true
    }
    const onBed = !leisure.active && !walk && !chatting && phase !== 'waiting' && field.home && distance(feet, field.home) < 1
    const previousSize = field.size
    field = measure()
    const sizeChanged = previousSize !== field.size
    const { home, bounds, blocks } = field
    bed.position()
    const target = petLanding(bounds, blocks, ((first && !memory.feet) || onBed) && home ? home : feet)
    // A temporary lack of room must not close a chat or its choices.
    crowded(!target && !host.querySelector(petPanels) && field.width > 0 && field.height > 0)
    if (!target) {
      stop()
      layer.hidden = true
      paused = true
      return true
    }
    const valid = (!cover || atCover(field, cover, cover.card)) && (!cards.current || visitValid(cards.current, field))
    // Streaming content can resize the dialog several times in one stride.
    // Only interrupt the walk if it would now collide with an obstacle.
    if (workTarget && !sizeChanged) {
      const leg = petWalkTarget(bounds, blocks, feet, workTarget)
      if (leg && distance(leg, workTarget) < .5) return false
    }
    if (valid && !sizeChanged && !first && !paused && !walk && distance(target, feet) < .5) {
      // Choices may mount after the knock or be put away without an answer.
      if (workPose === 'waiting' && holdingChoices() !== (actor.dataset.petPose === 'reachOut')) idle()
      return false
    }
    // A late image measurement can move the garden while a page is open.
    if (post.active) { place(target); memory.feet = target; post.reposition(); return true }
    const walking = !!walk
    stop()
    const settled = walking ? petLanding(bounds, blocks, feet) ?? target : target
    layer.hidden = false
    layer.inert = false
    menu = false
    paused = false
    // Move the hit box with the drawing, even for a long escape after zoom.
    if (!first && !sizeChanged && !motion.matches && distance(feet, settled) > 1) {
      stroll(settled, 'relocate', idle)
      return true
    }
    place(settled)
    memory.feet = settled
    if (first && !memory.greeted && !napping() && !assistantThinking()) {
      memory.greeted = true
      memory.lastAside = Date.now()
      const hello = post.greeting
      if (hello) show({ pose: hello.pose, memoryLine: hello.line, bubble: bubbleOffset(field, feet), effect: 'hearts' })
      else pose('wave', 'greeting', 'petals')
      delayed(idle, 3100)
    } else idle()
    first = false
    return true
  }

  function settle(point: PetPoint, drop: PetDrop) {
    const { cancelled, inspect } = drop
    field = measure()
    const target = petLanding(field.bounds, field.blocks, point)
    if (!target) { refresh('ready'); return }
    quietUntil = Date.now() + 3800
    if (!motion.matches && distance(feet, target) > 1) {
      stroll(target, 'relocate', () => settle(target, { ...drop, shoeAngle: undefined }))
      return
    }
    place(target)
    memory.feet = target
    if (phase === 'waiting') { idle(); return }
    if (inspect && !chatting && cards.visiting('drop', inspect)) return
    if (cancelled || motion.matches || currentWork()) { idle(); return }
    reactToLanding(drop, { field, feet, show, pose, delayed, perform, idle, playAtRim })
  }

  const closeMenu = () => {
    if (!menu) return
    post.close()
    menu = false
    idle()
  }
  function openLetter(bookmark?: Drawing) {
    if (paused || input.lift || chatting || host.querySelector(petPanels) ||
        (phase !== 'idle' && phase !== 'done' && phase !== 'error')) return
    if (post.active) { closeMenu(); return }
    stop()
    memory.napUntil = 0
    menu = true
    post.open(bookmark)
  }
  function action(name: PetAction, tap: PetTap = 'pat') {
    if (paused || input.lift) return
    stop()
    menu = false
    if (name === 'summon') {
      // Close the menu before inviting her so the menu's busy guard does
      // not reject the request. Keep the current pastime for after play.
      memory.napUntil = 0
      if (!puppy?.current?.summon()) idle()
      return
    }
    if (name === 'nap' || name === 'home') leisure.end()
    if (name === 'nap') {
      if (napping()) post.notice('dream')
      memory.napUntil = napping() ? 0 : Date.now() + 600000
      perform(napping() ? 'bedtime' : 'wake')
      return
    }
    memory.napUntil = 0
    if (name === 'pat') {
      post.notice('bunny')
      if (input.consumeComfort()) {
        perform('comfort')
        return
      }
      perform(playTogether(name, memory, Date.now()) === 'gift' ? 'gift' : tap)
    } else if (name === 'home') {
      if (!field.home) { idle(); return }
      post.notice('garden')
      quietUntil = Date.now() + 4200
      const home = field.home
      const welcome = () => { performing = true; bed.play(false); puppy?.current?.welcome() }
      if (motion.matches || distance(feet, home) <= 1) {
        place(home)
        memory.feet = home
        welcome()
        return
      }
      const path = petRoute(field, feet, home)
      if (!path) { stroll(home, 'jump', welcome); return }
      followPath(path, 'home', welcome)
    }
  }

  const playNearby = createPetRomp({ actor, layer, show, puppy, kittenScene })
  const input = bindPetInput({
    host, layer, actor, memory, show, rig, motion, signal: abort.signal,
    cards, leisure, pose, delayed, place, settle, action, closeMenu, napping, typing, stop, idle,
    get field() { return field }, get feet() { return feet },
    get paused() { return paused }, get menu() { return menu },
    get walk() { return walk }, get directedWalk() { return directedWalk },
    get chatting() { return chatting }, get waiting() { return phase === 'waiting' },
    get performing() { return performing }, get lastShow() { return lastShow },
    joinGame() {
      if (friend.busy || duet || walk || cards.active || motion.matches || layer.dataset.offered || layer.dataset.wiring) return
      if (leisure.join()) performing = true
    },
    beginPress() {
      const keepPlaying = (leisure.active || cards.gripping) && !menu && !workPose
      if (keepPlaying) walk?.pause()
      else if (cards.current && performing) window.clearTimeout(timer)
      else stop()
      menu = false
      return keepPlaying
    },
    dropped: () => post.notice('sky'),
    romp(event, overNode) {
      if (friend.busy || layer.dataset.holding || layer.dataset.wiring || layer.dataset.offered || host.querySelector(petPanels)) return false
      field = measure()
      return playNearby(friend, event, overNode, motion.matches || !!layer.dataset.lightweight)
    },
    openMenu() {
      if (menu && !post.active) { closeMenu(); return }
      stop()
      menu = true
      show({ pose: 'think', sleeping: napping(), menu: feet })
    },
    released() { if (pendingLayout && !paused) refresh('ready') },
    onPointer: () => reactToPointer?.(),
    twirl(direction) {
      if (friend.busy || duet || cards.current || cards.active || hiding || cover || currentWork() ||
          actor.dataset.petDuet || actor.dataset.romp || actor.dataset.petShoe || actor.dataset.petScript ||
          layer.dataset.holding || layer.dataset.offered || layer.dataset.wiring || canvasBusy(host)) return
      perform(direction)
    },
    beckon(pointer, x) {
      stop()
      const goal = { x: pointer.x - Math.sign(x) * (field.size / 2 + 17), y: pointer.y + field.size / 2 }
      const to = petWalkTarget(field.bounds, field.blocks, feet, goal)
      if (motion.matches || !to || distance(feet, to) < 15 || distance(to, goal) >= distance(feet, goal)) perform('hello')
      else stroll(to, 'beckon')
    },
  })

  // Only actual media in a visible node may invite her to a screening.
  let lastScreening = -Infinity
  host.addEventListener('playing', e => {
    if (!(e.target instanceof HTMLMediaElement) || e.target.autoplay || e.target.loop || e.target.muted ||
        paused || input.lift || menu || currentWork() || napping() || typing() || input.outsidePress || motion.matches ||
        duet || leisure.active || cards.current || Date.now() - lastScreening < 45000 || Date.now() - lastResult < 7500) return
    const card = e.target.closest<HTMLElement>('.generation-canvas-v2-node[data-node-id]')
    if (!card?.dataset.nodeId) return
    stop()
    field = measure()
    if (cards.visiting('screening', card.dataset.nodeId)) lastScreening = Date.now()
    else idle()
  }, { ...events, capture: true })
  const unwatch = watchPetScene(host, state => {
    refresh(state)
    puppy?.current?.scene(state)
    kittenScene?.current?.scene(state)
  }, () => cards.gripping, (event, node, age) => {
    if (napping()) return
    const dance = event === 'done' && node.result && readyMedia(node.result) && !motion.matches && !layer.dataset.lightweight
    if (leisure.active && !dance) { if (event === 'done') post.notice('studio'); return }
    if (currentWork() || input.press || duet || actor.dataset.petLinked || actor.dataset.plasmaPose) return false
    if (paused || input.lift || menu || typing() || input.outsidePress || cards.gripping) return false
    // Let the current gesture finish. Borrow a short interlude without
    // replacing a favourite pastime or making another snack out of it.
    if (leisure.active && age < 1500) return false
    // A pending result can wait for a user-directed visit or the tail of the
    // previous reaction. Start the cooldown only after accepting a real card.
    if (Date.now() - lastResult < 5000 || (cards.current && cards.current.occasion !== 'wander')) return false
    lastResult = Date.now()
    if (!motion.matches) {
      stop()
      field = measure()
      const celebration = dance && node.result ? { resultId: node.result.id, resumeGame: leisure.active } : undefined
      if (cards.visiting(event === 'done' ? 'fresh' : 'error', node.id, celebration)) return
    }
    if (event === 'done') { post.notice('studio'); perform('wrapped'); return }
    stop()
    pose('think', 'error')
    delayed(idle, 3150)
  })
  const friend: PuppyFriend = {
    get field() { return field },
    get feet() { return feet },
    get busy() {
      return !!(abort.signal.aborted || paused || input.lift || input.press || menu || chatting || currentWork() || napping() ||
        input.outsidePress || actor.dataset.petLinked || actor.dataset.plasmaPose || document.hidden)
    },
    get available() { return !this.busy && !duet && !performing && !walk && !cards.active && canSpeak() },
    invite(manual, onCancel) {
      if (this.busy || duet || (!manual && !this.available)) return
      // Borrow a pause between rounds. Preserve her chosen 5–10 minute
      // pastime and always allow work, drag, or a real conversation to win.
      stop()
      const token = { cancel: onCancel }
      duet = token
      performing = true
      delayed(() => { stop(); idle() }, 40000)
      return {
        get active() { return duet === token && !friend.busy },
        act(value, left, effect) { if (this.active && !walk) pose(value, undefined, effect, left) },
        react(value, left, puppyBeat) {
          if (this.active && !walk) show({ pose: value, left, puppyBeat })
        },
        pursue(path, arrived, romp) {
          let index = 0
          const leg = () => {
            if (duet !== token) return
            if (!this.active) { stop(); idle(); return }
            const target = path[index++]
            if (!target) { arrived(); return }
            if (motion.matches || (romp && layer.dataset.lightweight) || distance(feet, target) < 1) {
              place(target)
              memory.feet = target
              leg()
              return
            }
            const ms = Math.max(160, distance(feet, target) * 3.7)
            stroll(target, 'home', leg, ms, romp)
          }
          leg()
        },
        done() {
          if (duet === token) { duet = undefined; stop(); idle() }
        },
      }
    },
  }
  return {
    friend,
    resize(scale: number) {
      const size = Math.round(PET_SIZE * scale)
      if (size === preferredSize) return
      preferredSize = size
      if (input.lift || paused) return
      if (cards.active || duet) stop()
      refresh('ready')
      puppy?.current?.scene('ready')
      kittenScene?.current?.scene('ready')
    },
    action, closeMenu, openLetter, respond: post.act,
    handed: () => { leisure.end(); stop(); post.notice('studio') },
    tickle() {
      if (paused || walk || menu || input.lift || performing || leisure.active || chatting || motion.matches || napping() ||
          input.outsidePress || currentWork() || typing() || Date.now() < quietUntil || Date.now() < input.hoverUntil ||
          actor.dataset.petPose !== 'idle' || !document.hasFocus()) return
      if (Math.random() < .4) perform('tickle', true)
    },
    work(nextPhase: PetWorkPhase, cue?: PetWorkCue) {
      if (nextPhase === phase && wardrobe.cue === cue) return
      const settling = cue === 'script' && wardrobe.cue !== cue
      wardrobe.update(nextPhase, cue)
      if (!petWorking(phase) || !petWorking(nextPhase)) workRound = 0
      phase = nextPhase
      if (post.active && phase !== 'idle') { post.close(); menu = false }
      // An in-flight stride finishes at its original destination, then
      // uses the newest status. Never pull the pet out of someone's hand.
      if (paused || input.lift || menu || napping()) return
      if (settling && !cards.gripping) { stop(); idle(); return }
      // A burst of tool receipts updates the label immediately. Let an
      // ongoing routine finish instead of flashing through first poses.
      if (!motion.matches && workPose && workPose !== 'knock' && petWorking(workPose) && petWorking(phase)) return
      if (phase === 'waiting') {
        stop()
        // A manual restore has already mounted the controls under the
        // pointer. Only a new, unsolicited question needs an approach.
        if (motion.matches || input.outsidePress || host.querySelector('[data-pet-reply]')) idle()
        else requestChoice()
        return
      }
      if (cards.gripping || (!duet && workTarget && !actor.dataset.petApproaching)) return
      if (!cards.celebrating && cards.current && cards.current.occasion !== 'wander' && !chatting) return
      stop()
      idle()
    },
    converse(active: boolean) {
      if (active === chatting) return
      chatting = active
      if (active) leisure.end()
      if (post.active && active) { closeMenu(); return }
      if (menu || input.lift) return
      const waking = napping()
      if (active) {
        memory.napUntil = 0
        if (phase === 'idle') workRound = 0
      }
      if (!waking && ((!duet && workTarget) || (workPose && workPose !== 'idle' && workPose !== 'waiting'))) return
      stop()
      idle()
    },
    destroy() {
      rig.hold = rig.look = undefined
      abort.abort()
      unwatch()
      stop()
    },
  }
}
