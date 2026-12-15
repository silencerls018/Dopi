import type { PetPose } from './PetSprite'
import type { PetLine } from './petWords'
import type { PetAction, PetElements, PetFrame, Lift } from './petFrames'
import { petCardPlay } from './petCardPlay'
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
import { createPetGestures } from './petGestures'
import { canvasRim, findPetHideout, type PetHideout } from './petHideout'
import { exploreRim, roamTarget } from './petRoam'
import { petRoute } from './petVisitPath'
import { dashImpact, dashToCard } from './petDash'
import { dropTarget, visitValid } from './petVisits'
import { idleStory, playTogether, stillBeat, stories, type PetStory } from './petStories'

export type { PetFrame, PetMemory, PetAction } from './petFrames'

const random = (min: number, max: number) => min + Math.random() * (max - min)
const typing = () => document.activeElement?.matches('input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')

/** Movement owns the hit box. Expressive motion is local to the illustration
 * and never writes back to the path, timers or canvas store. */
export function startPetLife({ host, layer, garden, actor, memory, show, onToy, onFloor, onDecorate, crowded, rig }: PetElements) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const abort = new AbortController()
  const events = { signal: abort.signal }
  let field = measureGarden(host)
  let feet = memory.feet ?? field.home ?? { x: field.width - 100, y: field.height - 95 }
  let walk: Animation | undefined
  let directedWalk = false
  let lift: Lift | undefined
  let timer = 0
  let paused = false
  let menu = false
  let hoverUntil = 0
  let pendingPat = 0
  let moved = false
  let quietUntil = 0
  let lastResult = -Infinity
  let pointer: PetPoint | undefined
  let lastPointer: PetPoint | undefined
  let outsidePress = false
  let pendingLayout = false
  let first = true
  let step = 0
  let performing = false
  let chatting = false
  let phase: PetWorkPhase = 'idle'
  const wardrobe = createWardrobe()
  const workMoves = createWorkMoves()
  let workRound = 0
  let strides = 0
  let workTarget: PetPoint | undefined
  let workPose: PetWorkPhase | 'knock' | undefined
  const holdingChoices = () => !chatting && !!host.querySelector('[data-pet-choices]')
  const currentWork = (): PetWorkPhase | undefined => {
    // A reply can remain visible until dismissed. Celebrate it only once.
    if (phase !== 'idle' && (workRound === 0 || (phase !== 'done' && phase !== 'error'))) return phase
    if (assistantThinking()) return 'thinking'
    if (chatting || (phase !== 'idle' && host.querySelector('[data-pet-reply]'))) return 'idle'
  }
  let bumpAfter = 0
  let cardDashAfter = Date.now() + 60000
  let comfortUntil = 0
  let hiding: PetHideout['edge'] | undefined
  let lastShow = Date.now()
  let shyAfter = 0
  let rimAfter = 0
  let exploreAfter = Date.now() + 65000
  const lastRim = new Map<PetHideout['edge'], number>()
  const gestures = createPetGestures()
  const napping = () => (memory.napUntil ?? 0) > Date.now()
  const delayed = (callback: () => void, ms: number) => {
    window.clearTimeout(timer)
    timer = window.setTimeout(callback, ms)
  }
  const bed = petGarden({
    garden, layer, memory, show, onDecorate, delayed, idle, signal: abort.signal, still: () => motion.matches,
    get field() { return field }, get feet() { return feet },
    busy: () => !!(outsidePress || typing() || currentWork() || document.hidden),
  })
  const { post } = bed
  const pose = (value: PetPose, line?: PetLine, effect?: PetFrame['effect'], left = false) => {
    const bubble = line && !paused ? bubbleOffset(field, feet) : undefined
    show({ pose: value, line, effect, left, bubble })
  }
  const place = (point: PetPoint) => {
    actor.style.transform = at(point)
    feet = point
  }
  const cards = petCardPlay({
    host, layer, memory, show, onToy, onFloor, motion, signal: abort.signal,
    get field() { return field },
    get feet() { return feet },
    get interrupted() { return !!lift || paused || menu || chatting },
    typing, busy: () => outsidePress || !!typing(), working: () => !!currentWork(),
    acting: () => { performing = true },
    visited: at => { lastShow = at },
    shared: () => post.notice('studio'),
    place, followPath, delayed, stop: () => stop(), idle, refresh: () => refresh('ready'),
  })
  const stop = () => {
    delete actor.dataset.petApproaching
    if (post.active) { post.close(); menu = false }
    window.clearTimeout(pendingPat)
    cards.clear()
    if (!paused) layer.inert = false
    hiding = undefined
    gestures.reset()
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
    if (!lift) memory.feet = feet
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
      if (activity !== 'waiting' && (activity === currentWork() || continuing) && !outsidePress && workRound % 2 === 1) {
        if (refresh('ready')) return
        const to = workDestination(field, feet, ++strides, Math.random())
        if (to) { stroll(to, 'work', undefined, idle); return }
      }
      idle()
    }
    play(0)
  }
  function idle() {
    if (paused || menu || lift) return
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
    } else if (hoverUntil > Date.now()) {
      pose('wink')
      // A stationary pointer can be left over her for hours. Always wake
      // up after the hover grace period, even during the shy cooldown.
      const remaining = hoverUntil - Date.now()
      if (!motion.matches && remaining >= 2100 && Date.now() >= shyAfter && !assistantThinking()) {
        delayed(() => {
          if (hoverUntil <= Date.now() || outsidePress || typing() || assistantThinking()) { idle(); return }
          shyAfter = Date.now() + 30000
          perform('shy')
        }, 2100)
      } else delayed(idle, Math.max(1, remaining))
    } else {
      pose('idle')
      if (!motion.matches) delayed(next, random(1200, 2500))
    }
  }
  function perform(name: PetStory, spontaneous = false, edge?: PetHideout['edge']) {
    if (paused || menu || lift || (chatting && spontaneous)) return
    stop()
    performing = true
    hiding = edge
    lastShow = Date.now()
    memory.lastPlay = name
    // An unprompted performance is usually silent. Typing, assistant work
    // or a fresh pointer press has priority over a spontaneous sequence.
    const silent = spontaneous && lastShow - (memory.lastAside ?? 0) < 70000
    const game = name === 'peek' && edge ? peekGame() : undefined
    const beats = motion.matches ? [stillBeat(name)] : stories[name]
    const play = (index: number) => {
      if (!performing || paused || menu || lift) return
      const beat = beats[index]
      if (!beat || (spontaneous && (outsidePress || typing() || assistantThinking()))) { idle(); return }
      if (name === 'gift' && (motion.matches || beat.pose === 'hug')) memory.bunny = true
      const reaction = game?.(feet, pointer, index === beats.length - 1)
      const line = silent && !reaction ? undefined : name === 'pat' && memory.pats === 2 && beat.line ? 'oneMore' : beat.line
      const topic = beat.line && letterAfter[name]
      const souvenir = beat.pose === 'sketchShow' ? post.favourite() : undefined
      const hello = (name === 'hello' || name === 'wrapped') && line ? post.greeting : undefined
      const memoryLine = !line ? undefined : reaction?.memoryLine ?? hello?.line ?? (souvenir ? post.caption(souvenir) : topic && post.recall(topic))
      const bubble = line ? bubbleOffset(field, feet) : undefined
      if (bubble) memory.lastAside = Date.now()
      show({ story: name, pose: souvenir ? 'proud' : reaction?.pose ?? hello?.pose ?? beat.pose, souvenir, line, memoryLine, bubble,
        accent: beat.accent, effect: reaction?.effect ?? beat.effect,
        rim: name !== 'peek' ? edge : undefined, left: name === 'window' && edge === 'right',
        edge: name === 'peek' && index < beats.length - 1 ? hiding : undefined })
      delayed(() => play(index + 1), beat.ms)
    }
    play(0)
  }

  function followPath(path: PetPoint[], purpose: 'home' | 'visit', arrived: () => void) {
    const run = () => {
      const target = path.shift()
      if (target) stroll(target, purpose, undefined, run)
      else arrived()
    }
    run()
  }

  function playAtRim(dropped = false) {
    if (currentWork() || motion.matches || typing() || outsidePress || (!dropped && Date.now() < rimAfter)) return false
    const rim = canvasRim(field, feet)
    if (!rim) return false
    const { edge, anchor } = rim
    if (!dropped && Date.now() - (lastRim.get(edge) ?? -Infinity) < 75000) return false
    const play = () => {
      rimAfter = Date.now() + 24000
      lastRim.set(edge, Date.now())
      perform(edge === 'top' ? 'sky' : edge === 'bottom' ? 'ledge' : 'window', !dropped, edge)
    }
    if (distance(anchor, feet) > 1) stroll(anchor, 'walk', undefined, play)
    else play()
    return true
  }

  function stroll(target: PetPoint, purpose: 'walk' | 'home' | 'beckon' | 'visit' | 'run' | 'relocate' | 'jump' | 'work' | 'choice' = 'walk', hideout?: PetHideout, then?: () => void, legMs?: number) {
    gestures.reset()
    directedWalk = purpose === 'home' || purpose === 'relocate' || purpose === 'jump' || purpose === 'choice'
    const start = feet
    const length = distance(start, target)
    const journey = purpose === 'visit'
    const sprint = purpose === 'run'
    const hurry = sprint || directedWalk || (journey && cards.current?.occasion !== 'wander')
    const impact = sprint && Date.now() >= bumpAfter ? dashImpact(field, start, target) : undefined
    const heading = Math.atan2(target.y - start.y, target.x - start.x)
    const time = legMs ?? (purpose === 'work' ? Math.max(520, length * 16)
      : purpose === 'relocate' ? Math.min(1150, 140 + length * 1.85)
      : hurry ? Math.min(2800, Math.max(300, length * 4.4)) : Math.max(480, length * (journey ? 12 : 15)))
    const working = purpose === 'choice' || (purpose === 'work' && currentWork() !== 'idle')
    show({ pose: 'walk', left: target.x < start.x, running: hurry, heading: hurry && length > 70 ? heading : undefined,
      look: working ? wardrobe.dress('walk') : undefined })
    const path = [start, target]
    if (purpose === 'jump') path.splice(1, 0, {
      x: (start.x + target.x) / 2, y: Math.max(field.bounds.top, (start.y + target.y) / 2 - 86),
    })
    const animation = startTravel(actor, path, length, time, hurry, !!impact)
    walk = animation
    workTarget = purpose === 'work' || purpose === 'choice' ? target : undefined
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
      if (hideout) { perform('peek', true, hideout.edge); return }
      if (impact && !assistantThinking() && !typing() && !outsidePress) {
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
    field = measureGarden(host)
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
          stroll(leg.end, 'choice', undefined, run, leg.ms)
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
    if (paused || menu || lift || motion.matches) return
    if (currentWork() || Date.now() < hoverUntil || napping() || typing() || outsidePress || Date.now() < quietUntil) {
      idle()
      return
    }
    if (refresh('ready')) return
    if (bed.wantsToPlay()) { performing = true; lastShow = Date.now(); bed.play(true); return }
    if (cards.playTrick()) return
    step++
    const roll = Math.random()
    const near = !!field.home && distance(feet, field.home) < 58
    if (step > 1 && Date.now() - lastShow > 13700) {
      if (Date.now() - cards.lastWander > 24000 && Date.now() - (memory.lastAside ?? 0) > 25000 &&
        (roll < .54 || Date.now() - cards.lastWander > 62000) && cards.visiting('wander')) return
      const hideout = memory.lastPlay !== 'peek' && roll < .32 ? findPetHideout(field, feet, Math.random()) : undefined
      if (hideout) { stroll(hideout.anchor, 'walk', hideout); return }
      const story = idleStory(near, new Date().getHours(), memory.lastPlay, Math.random())
      perform(story === 'berry' ? playTogether('berry', memory, Date.now()) : story, true)
      return
    }
    // Approach only once in a while, and leave room for the pointer.
    const peek = pointer && Date.now() - (memory.lastAside ?? 0) > 80000 && step > 3 && roll < .28
    if (peek) {
      memory.lastAside = Date.now()
      pose('tease', field.nodeCount > 12 ? 'crowded' : 'tease')
      delayed(idle, 3400)
      return
    }
    if (step === 1 || step % 3 === 0 || roll < .72) {
      if (Date.now() >= Math.max(exploreAfter, rimAfter)) {
        exploreAfter = Date.now() + random(75000, 105000)
        const path = exploreRim(field, feet, lastRim, Date.now())
        if (path) {
          followPath(path, 'visit', () => { if (!playAtRim()) idle() })
          return
        }
      }
      if (field.nodeCount && Date.now() >= Math.max(cardDashAfter, bumpAfter) && Math.random() < .13) {
        const dash = dashToCard(field, feet)
        if (dash) { stroll(dash, 'run'); return }
      }
      const to = roamTarget(field, feet, step, roll, pointer)
      if (to) {
        const run = (step > 1 || !near) && distance(feet, to) >= 140 && Math.random() < .45
        stroll(to, run ? 'run' : 'walk')
        return
      }
    }
    // Reusing the walk roll here would make every choice below .72
    // unreachable on open boards, including a simple blink.
    const rest = Math.random()
    if (near && rest < .32 && memory.lastPlay !== 'butterfly' && Date.now() - lastShow > 8000) { perform('butterfly', true) }
    else if (rest < .48) { pose('blink'); delayed(idle, 145) }
    else if (rest < .71) { pose('think'); delayed(idle, 2300) }
    else if (rest < .9) { pose('wave'); delayed(idle, 1350) }
    else { perform('blink', true) }
  }

  function refresh(state: PetSceneState) {
    if (lift) return false
    if (cards.gripping && state !== 'hidden') {
      layer.inert = state === 'moving'
      if (state === 'moving' && outsidePress) cards.tug()
      if (state === 'ready') field = measureGarden(host)
      return true
    }
    if (cards.active) { stop(); idle() }
    // A slow press selects the card and opens its editor before the first
    // drag frame. Do not run away from the handoff while the pointer is down.
    if (state === 'ready' && outsidePress && !paused && !first) {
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
    const onBed = !walk && !chatting && phase !== 'waiting' && field.home && distance(feet, field.home) < 1
    field = measureGarden(host)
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
    const valid = !cards.current || visitValid(cards.current, field)
    // Streaming content can resize the dialog several times in one stride.
    // Only interrupt the walk if it would now collide with an obstacle.
    if (workTarget) {
      const leg = petWalkTarget(bounds, blocks, feet, workTarget)
      if (leg && distance(leg, workTarget) < .5) return false
    }
    if (valid && !first && !paused && !walk && distance(target, feet) < .5) {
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
    if (!first && !motion.matches && distance(feet, settled) > 1) {
      stroll(settled, 'relocate', undefined, idle)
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

  function settle(point: PetPoint, cancelled: boolean, dizzy = false, pinched = false, inspect?: string) {
    field = measureGarden(host)
    const target = petLanding(field.bounds, field.blocks, point)
    if (!target) { refresh('ready'); return }
    quietUntil = Date.now() + 13000
    if (!motion.matches && distance(feet, target) > 1) {
      stroll(target, 'relocate', undefined, () => settle(target, cancelled, dizzy, pinched, inspect))
      return
    }
    place(target)
    memory.feet = target
    if (phase === 'waiting') { idle(); return }
    if (inspect && !chatting && cards.visiting('drop', inspect)) return
    if (cancelled || motion.matches) { idle(); return }
    pose('land', undefined, 'petals')
    delayed(() => {
      if (dizzy) { perform('dizzy'); return }
      if (pinched) { perform('rub'); return }
      if (!inspect && playAtRim(true)) return
      pose('wink', 'land')
      delayed(idle, 1950)
    }, 390)
  }

  function release(event?: PointerEvent, cancelled = true) {
    if (!lift || (event && lift.id !== event.pointerId)) return
    const old = lift
    lift = undefined
    rig.hold = undefined
    actor.style.removeProperty('--pet-swing')
    actor.removeAttribute('data-pet-cheek')
    if (old.moved) {
      const inspect = !cancelled && event ? dropTarget(host, event) : undefined
      if (!cancelled && !inspect) post.notice('sky')
      settle(cancelled ? old.feet : feet, cancelled, old.travel > 580 && old.travel > Math.abs(feet.x - old.feet.x) * 1.65,
        !!old.cheek, inspect)
    } else if (cards.current && !cancelled && motion.matches) delayed(idle, 2400)
    else if (cards.current && !cancelled) cards.spotted(true)
    else idle()
    if (actor.hasPointerCapture(old.id)) actor.releasePointerCapture(old.id)
  }

  actor.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !e.isPrimary || paused) return
    e.stopPropagation()
    if (actor.matches('[data-pet-story="bonk"], [data-pet-story="tumble"]')) comfortUntil = Date.now() + 900
    if (cards.current && performing) window.clearTimeout(timer)
    else stop()
    menu = false
    moved = false
    const rect = actor.getBoundingClientRect()
    const x = (e.clientX - rect.left) / rect.width - .5, y = (e.clientY - rect.top) / rect.height
    const cheek = y > .28 && y < .54 && Math.abs(x) > .085 && Math.abs(x) < .31 ? Math.sign(x) : 0
    lift = { id: e.pointerId, start: { x: e.clientX, y: e.clientY }, feet, moved: false, travel: 0, lastX: e.clientX, cheek }
    actor.setPointerCapture(e.pointerId)
  }, events)
  actor.addEventListener('pointermove', e => {
    if (!lift || lift.id !== e.pointerId) return
    e.stopPropagation()
    const dx = (e.clientX - lift.start.x) / field.scale, dy = (e.clientY - lift.start.y) / field.scale
    if (!lift.moved) {
      if (Math.hypot(dx, dy) < 5) return
      if (cards.current) stop()
      memory.napUntil = 0
      lift.moved = moved = true
      if (lift.cheek) {
        actor.dataset.petCheek = lift.cheek < 0 ? 'left' : 'right'
        pose('pinch', 'pinched', 'hearts')
        delayed(() => { if (lift?.moved) pose('squish', 'pinched') }, 690)
      } else {
        pose('carry', 'carry', 'stars')
        delayed(() => { if (lift?.moved) pose('flail', 'carry') }, 730)
      }
    }
    const x = Math.min(field.width - 46, Math.max(46, lift.feet.x + dx))
    const y = Math.min(field.height - 4, Math.max(PET_SIZE, lift.feet.y + dy))
    const swing = (e.clientX - lift.lastX) / field.scale
    lift.travel += Math.abs(swing)
    lift.lastX = e.clientX
    rig.hold = { dx, dy, cheek: lift.cheek, travel: lift.travel }
    if (!motion.matches) actor.style.setProperty('--pet-swing', Math.max(-17, Math.min(17, swing * .72)) + 'deg')
    place({ x, y })
  }, events)
  actor.addEventListener('pointerup', e => { e.stopPropagation(); release(e, false) }, events)
  actor.addEventListener('pointercancel', e => release(e), events)
  actor.addEventListener('lostpointercapture', e => release(e), events)
  actor.addEventListener('click', e => {
    if (e.detail && moved) { e.preventDefault(); e.stopPropagation() }
    else if (e.detail === 1 && (e as PointerEvent).pointerType !== 'touch' && !chatting && !cards.current) {
      pendingPat = window.setTimeout(() => action('pat'), 260)
    }
    moved = false
  }, events)
  actor.addEventListener('pointerenter', e => {
    if (e.pointerType !== 'mouse' || lift || paused || menu || cards.gripping) return
    hoverUntil = Date.now() + 6000
    if (cards.current && performing && !cards.current.noticed && !motion.matches && Date.now() - lastShow > 900) {
      cards.spotted(false)
      return
    }
    if (performing || chatting || (walk && (directedWalk || cards.current))) return
    if (walk || actor.dataset.petPose === 'idle') { stop(); idle() }
  }, events)
  actor.addEventListener('pointerleave', () => {
    hoverUntil = 0
    if (!lift && !menu && !paused && !walk && !performing && actor.dataset.petPose === 'wink') delayed(idle, 300)
  }, events)

  const closeMenu = () => {
    if (!menu) return
    post.close()
    menu = false
    idle()
  }
  function openLetter(bookmark?: Drawing) {
    if (paused || lift || chatting || host.querySelector(petPanels) ||
        (phase !== 'idle' && phase !== 'done' && phase !== 'error')) return
    if (post.active) { closeMenu(); return }
    stop()
    memory.napUntil = 0
    menu = true
    post.open(bookmark)
  }
  function action(name: PetAction) {
    if (paused || lift) return
    stop()
    menu = false
    if (name === 'nap') {
      if (napping()) post.notice('dream')
      memory.napUntil = napping() ? 0 : Date.now() + 600000
      perform(napping() ? 'bedtime' : 'wake')
      return
    }
    memory.napUntil = 0
    if (name === 'pat') {
      post.notice('bunny')
      if (Date.now() < comfortUntil || actor.matches('[data-pet-story="bonk"], [data-pet-story="tumble"]')) {
        comfortUntil = 0
        perform('comfort')
        return
      }
      perform(playTogether(name, memory, Date.now()))
    } else if (name === 'home') {
      if (!field.home) { idle(); return }
      post.notice('garden')
      quietUntil = Date.now() + 12000
      const home = field.home
      const welcome = () => { performing = true; bed.play(false) }
      if (motion.matches || distance(feet, home) <= 1) {
        place(home)
        memory.feet = home
        welcome()
        return
      }
      const path = petRoute(field, feet, home)
      if (!path) { stroll(home, 'jump', undefined, welcome); return }
      followPath(path, 'home', welcome)
    }
  }
  actor.addEventListener('contextmenu', e => {
    e.preventDefault()
    e.stopPropagation()
    if (lift || paused) return
    if (menu && !post.active) { closeMenu(); return }
    stop()
    menu = true
    show({ pose: 'think', sleeping: napping(), menu: feet })
  }, events)
  actor.addEventListener('keydown', e => {
    const dx = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0
    const dy = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0
    if (!dx && !dy && e.key !== 'Home') return
    e.preventDefault()
    e.stopPropagation()
    if (e.key === 'Home') { action('home'); return }
    stop()
    memory.napUntil = 0
    settle({ x: feet.x + dx * 44, y: feet.y + dy * 44 }, true)
  }, events)
  document.addEventListener('keydown', e => {
    if (e.key !== 'Escape' || (!menu && !lift)) return
    e.stopPropagation()
    e.preventDefault()
    if (lift) { moved = true; release() }
    closeMenu()
    actor.focus({ preventScroll: true })
  }, { ...events, capture: true })
  document.addEventListener('pointerdown', e => {
    window.clearTimeout(pendingPat)
    gestures.reset()
    if (e.target instanceof Node && layer.contains(e.target)) return
    if (e.target instanceof Element && e.target.closest(petPanels)) return
    closeMenu()
    outsidePress = true
    quietUntil = Date.now() + 2500
    if ((walk || performing) && !workTarget && !workPose && !cards.gripping) { stop(); idle() }
  }, { ...events, capture: true })
  const up = () => {
    outsidePress = false
    if (pendingLayout && !paused) refresh('ready')
  }
  document.addEventListener('pointerup', up, { ...events, capture: true })
  document.addEventListener('pointercancel', up, { ...events, capture: true })
  window.addEventListener('blur', () => { up(); release(); closeMenu() }, events)
  // Also remember motion inside the chat, including controls that stop
  // propagation. Convert to stage coordinates only when a question arrives.
  const rememberPointer = (e: PointerEvent) => {
    if (e.isPrimary) lastPointer = { x: e.clientX, y: e.clientY }
    if (e.isPrimary && e.pointerType === 'mouse' && !e.buttons && !paused && !walk) {
      rig.look = { x: (e.clientX - field.viewport.left) / field.scale - feet.x,
        y: (e.clientY - field.viewport.top) / field.scale - feet.y + PET_SIZE * .61, at: performance.now() }
    }
  }
  host.addEventListener('pointermove', rememberPointer, { ...events, capture: true })
  host.addEventListener('pointerdown', rememberPointer, { ...events, capture: true })
  host.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && e.target instanceof Node && actor.contains(e.target)) hoverUntil = Date.now() + 6000
    if (e.buttons || e.pointerType !== 'mouse' || lift || menu || paused || napping() || walk || chatting || phase === 'waiting' || outsidePress || cards.gripping) {
      gestures.reset()
      return
    }
    pointer = { x: (e.clientX - field.viewport.left) / field.scale, y: (e.clientY - field.viewport.top) / field.scale }
    const x = pointer.x - feet.x
    const y = pointer.y - feet.y
    if (Math.abs(x) > 270 || y < -135 || y > 32 || typing() || !(e.target instanceof Element) ||
      (!actor.contains(e.target) && e.target.closest('button, input, a, [role="button"], [data-node-id], [data-canvas-pointer-lock], [contenteditable]'))) {
      gestures.reset()
      return
    }
    const gesture = gestures.sample(x + PET_SIZE / 2, y + PET_SIZE, e.timeStamp)
    if (gesture === 'stroke' && actor.contains(e.target)) action('pat')
    if (gesture === 'beckon') {
      stop()
      const goal = { x: pointer.x - Math.sign(x) * 66, y: pointer.y + 48 }
      const to = petWalkTarget(field.bounds, field.blocks, feet, goal)
      if (motion.matches || !to || distance(feet, to) < 15 || distance(to, goal) >= distance(feet, goal)) perform('hello')
      else stroll(to, 'beckon')
    }
  }, events)
  host.addEventListener('pointerleave', () => { pointer = undefined; gestures.reset() }, events)
  motion.addEventListener('change', () => { if (!lift) { stop(); idle() } }, events)
  // Only actual media in a visible node may invite her to a screening.
  let lastScreening = -Infinity
  host.addEventListener('playing', e => {
    if (!(e.target instanceof HTMLMediaElement) || e.target.autoplay || e.target.loop || e.target.muted ||
        paused || lift || menu || currentWork() || napping() || typing() || outsidePress || motion.matches ||
        cards.current || Date.now() - lastScreening < 45000 || Date.now() - lastResult < 7500) return
    const card = e.target.closest<HTMLElement>('.generation-canvas-v2-node[data-node-id]')
    if (!card?.dataset.nodeId) return
    stop()
    field = measureGarden(host)
    if (cards.visiting('screening', card.dataset.nodeId)) lastScreening = Date.now()
    else idle()
  }, { ...events, capture: true })
  const unwatch = watchPetScene(host, refresh, () => cards.gripping, (event, nodeId) => {
    if (napping()) return
    if (chatting || phase === 'waiting') return false
    if (paused || lift || menu || typing() || outsidePress || cards.gripping) return false
    // A pending result can wait for a user-directed visit or the tail of the
    // previous reaction. Start the cooldown only after accepting a real card.
    if (Date.now() - lastResult < 5000 || (cards.current && cards.current.occasion !== 'wander')) return false
    lastResult = Date.now()
    if (nodeId && !motion.matches) {
      stop()
      field = measureGarden(host)
      if (cards.visiting(event === 'done' ? 'fresh' : 'error', nodeId)) return
    }
    if (event === 'done') { post.notice('studio'); perform('wrapped'); return }
    stop()
    pose('think', 'error')
    delayed(idle, 3150)
  })
  return {
    action, closeMenu, openLetter, respond: post.act,
    handed: () => post.notice('studio'),
    tickle() {
      if (paused || walk || menu || lift || performing || chatting || motion.matches || napping() ||
          outsidePress || currentWork() || typing() || Date.now() < quietUntil || Date.now() < hoverUntil ||
          actor.dataset.petPose !== 'idle' || !document.hasFocus()) return
      if (Math.random() < .4) perform('tickle', true)
    },
    work(nextPhase: PetWorkPhase, cue?: PetWorkCue) {
      if (nextPhase === phase && wardrobe.cue === cue) return
      wardrobe.update(nextPhase, cue)
      if (!petWorking(phase) || !petWorking(nextPhase)) workRound = 0
      phase = nextPhase
      if (post.active && phase !== 'idle') { post.close(); menu = false }
      // An in-flight stride finishes at its original destination, then
      // uses the newest status. Never pull the pet out of someone's hand.
      if (paused || lift || menu || napping()) return
      // A burst of tool receipts updates the label immediately. Let an
      // ongoing routine finish instead of flashing through first poses.
      if (!motion.matches && workPose && workPose !== 'knock' && petWorking(workPose) && petWorking(phase)) return
      if (phase === 'waiting') {
        stop()
        // A manual restore has already mounted the controls under the
        // pointer. Only a new, unsolicited question needs an approach.
        if (motion.matches || outsidePress || host.querySelector('[data-pet-reply]')) idle()
        else requestChoice()
        return
      }
      if (workTarget && !actor.dataset.petApproaching) return
      if (cards.current && cards.current.occasion !== 'wander' && !chatting) return
      stop()
      idle()
    },
    converse(active: boolean) {
      if (active === chatting) return
      chatting = active
      if (post.active && active) { closeMenu(); return }
      if (menu || lift) return
      const waking = napping()
      if (active) {
        memory.napUntil = 0
        if (phase === 'idle') workRound = 0
      }
      if (!waking && (workTarget || (workPose && workPose !== 'idle' && workPose !== 'waiting'))) return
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
