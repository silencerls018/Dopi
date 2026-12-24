import type { PetPoint } from './petPaths'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { danceBeats, type Celebration, type DancePartner } from './petCelebration'
import type { PetElements } from './petFrames'
import { bubbleOffset, measureGarden, visitBubble, type Garden } from './petStage'
import { assistantThinking } from './petWatch'
import { canvasBusy, petMischief } from './petMischief'
import { petToyPlay } from './petToyPlay'
import { gnawBeats, tugLines, type FreshSnack } from './petGnaw'
import { trackGrip } from './petGrip'
import { nextBiteDock } from './petVisitPath'
import { critique, followCard, freeToNibble, freshSnack, planNibble, planVisit, visitValid, type NodeVisit, type VisitFrame } from './petVisits'
import { spottedBeats, type Aside, type Occasion } from './petCritic'

export type PlayStage = Pick<PetElements, 'host' | 'layer' | 'memory' | 'show' | 'onToy' | 'onFloor' | 'puppy'> & {
  readonly field: Garden
  readonly feet: PetPoint
  readonly interrupted: boolean
  motion: MediaQueryList
  signal: AbortSignal
  typing: () => boolean | undefined
  busy: () => boolean
  canSpeak: () => boolean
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
  const mischief = petMischief(host, stage.signal, () => { stop(); idle() }, stage.onToy, layer)
  const toys = petToyPlay(stage)
  let visit: NodeVisit | undefined
  let celebration: Celebration | undefined
  let partner: DancePartner | undefined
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
    const { snack, chomp, letGo } = mischief.latch(scene, quick)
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
    let hop = 0
    let jaw: VisitFrame['jaw']
    const dash = () => {
      letGo()
      const from = scene.anchor
      const dock = nextBiteDock(measureGarden(host, stage.field.size), scene.card, scene, hop++)
      if (dock) {
        // Rebind to the new edge and relative height, even mid-drag. Do
        // not restart the snack, the timer or the interaction cooldown.
        scene.release?.()
        Object.assign(scene, dock)
        place(scene.anchor)
        scene.release = trackGrip(scene, layer, place, finish)
      }
      return { x: (from.x - scene.anchor.x) / scene.actorScale, y: (from.y - scene.anchor.y) / scene.actorScale }
    }
    const play = (index: number) => {
      if (visit !== scene || !mischief.gripping) return
      const beat = beats[index]
      if (!beat || !scene.card.isConnected || scene.card.dataset.nodeId !== scene.id ||
          scene.card.matches('[data-status="running"], [data-status="queued"], [data-status="error"]')) {
        finish()
        return
      }
      const dashFrom = beat.phase === 'dash' ? dash() : undefined
      // Hold the upper lip on this edge until the next pounce. A bite is
      // pressure and release, not switching faces on every timer tick.
      if (beat.phase === 'open' && !jaw) jaw = hop % 2 === 0 ? 'smile' : 'focused'
      if (dashFrom || beat.phase === 'swallow' || beats[index + 1]?.phase === 'release') jaw = undefined
      const crumbs = beat.phase === 'chomp'
      const rise = scene.edge === 'top' ? 0 : beat.rise
      if (crumbs) chomp(rise)
      const line = dashFrom ? undefined : Date.now() < tugUntil ? tugLines[snack] : allowCaption ? beat.line : undefined
      const bubble = line && visitBubble(stage.field, stage.feet)
      if (bubble) memory.lastAside = Date.now()
      show({
        pose: crumbs ? 'chew' : beat.phase === 'open' ? 'bite' : 'peek',
        visit: { ...beat, line, rise, id: scene.id, edge: scene.edge, dashFrom, jaw },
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

  function endDance() {
    partner?.done()
    partner = undefined
    celebration = undefined
  }

  function celebrate(scene: NodeVisit, result: Celebration) {
    stage.acting()
    const play = (index: number) => {
      if (visit !== scene || celebration !== result || stage.interrupted) return
      if (stage.busy() || stage.working() || motion.matches || layer.dataset.lightweight ||
          !visitValid(scene, stage.field) || scene.card.dataset.status !== 'success') { idle(); return }
      const beat = danceBeats[index]
      if (!beat) {
        endDance()
        if (result.resumeGame || scene.aisle) idle()
        else review(scene)
        return
      }
      if (index === 0) scene.card.dispatchEvent(new Event('dopi:result-dance', { bubbles: true }))
      partner?.beat(beat.puppy)
      show({ pose: beat.pose, accent: beat.accent, effect: beat.effect, celebrating: scene.id,
        left: scene.anchor.x > (scene.rect.left + scene.rect.right) / 2 })
      delayed(() => play(index + 1), beat.ms)
    }
    // Give a nearby puppy one count to catch up. A longer run can join
    // mid-dance; a locked, absent or busy partner never delays the solo.
    if (partner?.approaching) {
      show({ pose: 'wave', left: scene.edge === 'right' })
      delayed(() => play(0), 460)
    } else play(0)
  }

  function arrive(scene: NodeVisit) {
    if (visit !== scene || !visitValid(scene, stage.field) || typing()) { idle(); return }
    if (celebration) {
      const node = useGenerationCanvasStore.getState().nodes.find(n => n.id === scene.id)
      if (node?.status !== 'success' || node.result?.id !== celebration.resultId) { idle(); return }
    }
    if (scene.occasion === 'fresh' || scene.occasion === 'drop' || scene.occasion === 'screening') stage.shared()
    lastCard = scene.id
    lastWander = Date.now()
    stage.visited(lastWander)
    followCard(scene, place)
    if (celebration) celebrate(scene, celebration)
    else review(scene)
  }

  function review(scene: NodeVisit) {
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

  function visiting(occasion: Occasion, nodeId?: string, dance?: Celebration) {
    const skip = Date.now() - lastWander < 80000 ? lastCard : undefined
    const scene = planVisit(stage.field, stage.feet, occasion, nodeId, skip, false, !!dance)
    if (!scene) return false
    stop()
    visit = scene
    celebration = dance
    if (dance) partner = stage.puppy?.current?.celebrate(scene)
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
      if (typing() || assistantThinking() || canvasBusy(host) || (scene && !hit && !visitValid(scene, stage.field))) { idle(); return }
      if (trick === 'nibble' && scene) { gnaw(scene); return }
      stage.acting()
      const beat = beats[index]
      if (!beat) {
        // Only node distortions time out. A thrown toy waits for user input.
        if (scene) {
          show({ pose: plan.story === 'nap' ? 'sleep' : 'tease', trick })
          delayed(idle, plan.level === 'late' ? 30000 : 12000)
        } else idle()
        return
      }
      if (beat.impact) {
        impact()
        hit = true
      }
      const bubble = (beat.words || beat.line) && (visitBubble(stage.field, stage.feet)
        ?? (hit ? bubbleOffset({ ...stage.field, raw: [] }, stage.feet) : undefined))
      const munch = plan.story === 'cookie' && scene && beat.pose === 'bite'
      show({ pose: beat.pose, effect: beat.effect, trick, contact, left: contact === 'right', line: beat.line,
        visit: munch && scene ? { id: scene.id, edge: scene.edge, ms: beat.ms, face: 'puff',
          jaw: 'smile', phase: beat.impact ? 'chomp' : 'open' } : undefined,
        story: beat.tears ? 'tumble' : undefined, memoryLine: beat.words, bubble })
      delayed(() => play(index + 1), beat.ms)
    }
    if (scene) approach(scene, play)
    else play()
    return true
  }


  return {
    visiting, playTrick, snack, playToy: toys.start,
    get current() { return visit },
    get celebrating() { return !!celebration },
    get playing() { return toys.active },
    toysFit: toys.fits,
    get gripping() { return mischief.gripping },
    get caught() { return mischief.caught },
    get active() { return mischief.active || toys.active },
    tug() { if (!tugUntil) tugUntil = Date.now() + 2400 },
    spotted(patted: boolean) {
      if (!visit) return
      if (celebration) {
        if (patted) idle()
        return
      }
      visit.noticed = true
      peekAtCard(visit, spottedBeats(patted), patted)
    },
    clear() {
      endDance()
      mischief.clear()
      toys.clear()
      visit?.release?.()
      visit = undefined
    },
  }
}
