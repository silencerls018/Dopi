import type { PetPoint } from './petPaths'
import type { PetElements } from './petFrames'
import { bubbleOffset, visitBubble, type Garden } from './petStage'
import { assistantThinking } from './petWatch'
import { petMischief } from './petMischief'
import { petToyPlay } from './petToyPlay'
import { gnawBeats, tugLines, type FreshSnack } from './petGnaw'
import { trackGrip } from './petGrip'
import { critique, followCard, freeToNibble, freshSnack, planNibble, planVisit, visitValid, type NodeVisit } from './petVisits'
import { spottedBeats, type Aside, type Occasion } from './petCritic'

export type PlayStage = Pick<PetElements, 'host' | 'layer' | 'memory' | 'show' | 'onToy' | 'onFloor'> & {
  readonly field: Garden
  readonly feet: PetPoint
  readonly interrupted: boolean
  motion: MediaQueryList
  signal: AbortSignal
  typing: () => boolean | undefined
  busy: () => boolean
  working: () => boolean
  acting: () => void
  visited: (at: number) => void
  shared: () => void
  place: (point: PetPoint) => void
  followPath: (path: PetPoint[], purpose: 'visit', arrived: () => void) => void
  delayed: (next: () => void, ms: number) => void
  stop: () => void
  idle: () => void
  refresh: () => void
}

// Node visits own one live card and its transient effects. Use the same
// interruptible timer as walking and mail, and always read the latest layout.
export function petCardPlay(stage: PlayStage) {
  const { host, layer, memory, show, motion, typing, place, followPath, delayed, stop, idle } = stage
  const mischief = petMischief(host, stage.signal, () => { stop(); idle() }, stage.onToy)
  const toys = petToyPlay(stage)
  let visit: NodeVisit | undefined
  let lastCard = ''
  let lastWander = Date.now()
  const encounters = new Map<string, number>()
  let tugUntil = 0
  const freshTurns = { image: 0, video: 0 }

  function gnaw(scene: NodeVisit, kind?: FreshSnack, quick = false) {
    scene.release?.()
    visit = scene
    stage.acting()
    lastCard = scene.id
    const { snack, chomp } = mischief.latch(scene, quick)
    tugUntil = 0
    const beats = gnawBeats(snack, kind, quick)
    const allowCaption = !quick || Date.now() - (memory.lastAside ?? 0) > 55000
    const finish = () => {
      lastWander = Date.now()
      stage.visited(lastWander)
      memory.feet = stage.feet
      idle()
      stage.refresh()
    }
    scene.release = trackGrip(scene, layer, place, finish)
    const play = (index: number) => {
      if (visit !== scene || !mischief.gripping) return
      const beat = beats[index]
      if (!beat || !scene.card.isConnected || scene.card.dataset.nodeId !== scene.id ||
          scene.card.matches('[data-status="running"], [data-status="queued"], [data-status="error"]')) {
        finish()
        return
      }
      const crumbs = beat.phase === 'chomp'
      if (crumbs) chomp(beat.rise)
      const line = Date.now() < tugUntil ? tugLines[snack] : allowCaption ? beat.line : undefined
      const bubble = line && visitBubble(stage.field, stage.feet)
      if (bubble) memory.lastAside = Date.now()
      show({
        pose: crumbs ? 'chew' : beat.phase === 'open' ? 'bite' : 'peek',
        visit: { ...beat, line, id: scene.id, edge: scene.edge },
        trick: 'nibble', snack, contact: scene.edge === 'left' ? 'right' : 'left',
        bubble, crumbs, effect: snack === 'heart' && beat.face === 'laugh' && !crumbs ? 'hearts' : undefined,
      })
      delayed(() => play(index + 1), beat.ms)
    }
    play(0)
  }

  function peekAtCard(scene: NodeVisit, beats: Aside[], patted = false, snack?: FreshSnack) {
    stage.acting()
    const play = (index: number) => {
      if (visit !== scene || stage.interrupted) return
      const beat = beats[index]
      if (stage.busy() || !visitValid(scene, stage.field)) { idle(); return }
      if (beat?.duck && snack && !motion.matches && !stage.working() && mischief.canSnack && freshSnack(scene) === snack) {
        gnaw(scene, snack)
        return
      }
      if (!beat) { idle(); return }
      const bubble = beat.line && visitBubble(stage.field, stage.feet)
      if (bubble) memory.lastAside = Date.now()
      show({ pose: 'peek', story: 'peek', visit: { ...beat, id: scene.id, edge: scene.edge }, bubble,
        effect: patted && index === 0 ? 'hearts' : undefined,
        accent: scene.card.dataset.kind === 'audio' && index === 0 && !motion.matches ? 'music' : undefined })
      delayed(() => play(index + 1), beat.ms)
    }
    play(0)
  }

  function arrive(scene: NodeVisit) {
    if (visit !== scene || !visitValid(scene, stage.field) || typing()) { idle(); return }
    if (scene.occasion === 'fresh' || scene.occasion === 'drop' || scene.occasion === 'screening') stage.shared()
    lastCard = scene.id
    lastWander = Date.now()
    stage.visited(lastWander)
    followCard(scene, place)
    const key = scene.card.dataset.kind ?? 'image'
    const turn = encounters.get(key) ?? 0
    encounters.set(key, turn + 1)
    // Keep the peek and thumbs-up. Alternate an encore with the usual short
    // visit for each medium so a batch of results doesn't become a queue.
    const kind = freshSnack(scene)
    const snack = kind && freshTurns[kind]++ % 2 === 0 ? kind : undefined
    peekAtCard(scene, critique(scene, turn, motion.matches), false, snack)
  }

  function approach(scene: NodeVisit, arrived: () => void) {
    if (motion.matches || scene.travel < 4) {
      place(scene.anchor)
      memory.feet = stage.feet
      arrived()
    } else followPath(scene.path, 'visit', arrived)
  }

  function visiting(occasion: Occasion, nodeId?: string) {
    const scene = planVisit(stage.field, stage.feet, occasion, nodeId, Date.now() - lastWander < 80000 ? lastCard : undefined)
    if (!scene) return false
    stop()
    visit = scene
    approach(scene, () => arrive(scene))
    return true
  }

  // The small bite is part of ordinary play. The long, disruptive tricks
  // retain their separate quiet period and never run over an active edit.
  function snack() {
    if (!mischief.canSnack || host.querySelector('[data-tidying="true"]')) return false
    const scene = planNibble(stage.field, stage.feet, lastCard)
    if (!scene) return false
    visit = scene
    approach(scene, () => {
      if (!visitValid(scene, stage.field) || !freeToNibble(scene.card) || stage.working()) { idle(); return }
      gnaw(scene, undefined, true)
    })
    return true
  }

  function playTrick() {
    const plan = typing() ? undefined : mischief.plan(stage.field, stage.feet)
    if (!plan) return false
    const { scene, trick, beats, impact } = plan
    const contact = scene?.edge === 'left' ? 'right' : scene ? 'left' : undefined
    let hit = false
    const play = (index = 0) => {
      if (!mischief.active) return
      if (typing() || assistantThinking() || (scene && !hit && !visitValid(scene, stage.field))) { idle(); return }
      if (trick === 'nibble' && scene) { gnaw(scene); return }
      stage.acting()
      const beat = beats[index]
      if (!beat) {
        // Only node distortions time out. A thrown toy waits for user input.
        if (scene) {
          show({ pose: 'tease', trick })
          delayed(idle, 12000)
        } else idle()
        return
      }
      if (beat.impact) {
        impact()
        hit = true
      }
      show({ pose: beat.pose, effect: beat.effect, trick, contact, left: contact === 'right', line: beat.line,
        bubble: beat.line ? bubbleOffset(stage.field, stage.feet) : undefined })
      delayed(() => play(index + 1), beat.ms)
    }
    if (scene) approach(scene, play)
    else play()
    return true
  }


  return {
    visiting, playTrick, snack, playToy: toys.start,
    get current() { return visit },
    get playing() { return toys.active },
    toysFit: toys.fits,
    get gripping() { return mischief.gripping },
    get active() { return mischief.active || toys.active },
    tug() { if (!tugUntil) tugUntil = Date.now() + 2400 },
    spotted(patted: boolean) {
      if (!visit) return
      visit.noticed = true
      peekAtCard(visit, spottedBeats(patted), patted)
    },
    clear() {
      mischief.clear()
      toys.clear()
      visit?.release?.()
      visit = undefined
    },
  }
}
