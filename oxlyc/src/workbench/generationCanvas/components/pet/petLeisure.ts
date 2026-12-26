import type { PetFrame, PetMemory } from './petFrames'
import { pastimeReply, pastimeRound } from './petPastimes'
import { createPlaySessions, type PlaySession } from './petPlaySession'
import { bubbleOffset, distance, type Garden } from './petStage'
import type { PetPoint } from './petPaths'
import { exploreRim, roamTarget } from './petRoam'
import { dashToCard } from './petDash'
import type { petCardPlay } from './petCardPlay'
import { diversions, playTogether, type PetStory } from './petStories'
import { createShuffleBag } from './petShuffle'
import { planHideout, type NodeHideout, type PetHideout } from './petHideout'
import { createSmallTalk } from './petChatter'

type Stage = {
  actor: HTMLButtonElement
  memory: PetMemory
  readonly field: Garden
  readonly feet: PetPoint
  show: (frame: PetFrame) => void
  delayed: (next: () => void, ms: number) => void
  idle: () => void
  busy: () => boolean
  canSpeak: () => boolean
  story: (name: PetStory) => void
  hide: (spot: NodeHideout) => void
  walk: (point: PetPoint, pace: 'walk' | 'run') => void
  explore: (path: PetPoint[]) => void
}

export function createLeisure(stage: Stage) {
  const { actor, memory, show, delayed, idle } = stage
  const sessions = createPlaySessions()
  const diversion = createShuffleBag(Object.keys(diversions) as (keyof typeof diversions)[])
  let turns = 0
  const smallTalk = createSmallTalk(memory)
  let resting: PetFrame | undefined
  let joined = false
  let strides = 0, exploreAfter = Date.now() + 65000
  function between(step: number, pointer: PetPoint | undefined, rimAfter: number, dashAfter: number,
    lastRim: ReadonlyMap<PetHideout['edge'], number>) {
    const { field, feet } = stage
    if (step % 2 === 0 || !field.nodeCount) return false
    if (Date.now() >= Math.max(exploreAfter, rimAfter)) {
      exploreAfter = Date.now() + 75000 + Math.random() * 30000
      const path = exploreRim(field, feet, lastRim, Date.now())
      if (path) { stage.explore(path); return true }
    }
    if (Date.now() >= dashAfter && Math.random() < .13) {
      const dash = dashToCard(field, feet)
      if (dash) { stage.walk(dash, 'run'); return true }
    }
    const to = roamTarget(field, feet, ++strides, Math.random(), pointer)
    if (!to) return false
    const near = !!field.home && distance(feet, field.home) < 58
    const run = (step > 1 || !near) && distance(feet, to) >= 140 && Math.random() < .45
    stage.walk(to, run ? 'run' : 'walk')
    return true
  }
  function end() {
    resting = undefined
    sessions.end()
    delete actor.dataset.petSession
  }
  function rest(next: () => void) {
    const session = sessions.check()
    if (!session) { end(); return false }
    const ms = Math.max(1, Math.min(sessions.rest, session.until - performance.now()))
    const frame: PetFrame = session.type === 'toy' ? { pose: 'toyHug', plaything: session.name }
      : session.type === 'nibble' ? { pose: session.round % 2 ? 'chew' : 'think' }
      : resting?.pastime === session.name ? resting : { pose: 'idle' }
    const aside = smallTalk(stage.field, stage.feet, ms, stage.canSpeak)
    // Keep hold of a toy or game. Borrow only the existing rest time and
    // interruptible timer, even during a longer pause between bites.
    show(aside ? { ...aside, ...frame, pose: frame.pose === 'idle' ? aside.pose : frame.pose } : frame)
    if (aside && ms > 4200) {
      const until = performance.now() + ms
      delayed(() => {
        show(frame)
        delayed(next, Math.max(1, until - performance.now()))
      }, 4200)
    } else delayed(next, ms)
    return true
  }
  function play(session: PlaySession, cards: ReturnType<typeof petCardPlay>) {
    const { field, feet } = stage
    // The short classic stories repeat sooner. Insert a quiet break
    // without skipping the next variation or restarting the session.
    if (!session.round) turns = 0
    if (turns >= (session.type === 'story' ? 2 : 3) && stage.canSpeak()) {
      turns = 0
      stage.story(diversion())
      return
    }
    turns++
    const round = session.round++
    actor.dataset.petSession = session.name
    if (session.type === 'nibble' || session.type === 'toy') {
      if (session.type === 'nibble' ? cards.snack() : cards.playToy(session.name, round)) return
      // Choose a game that fits before committing. If the layout changes
      // later, keep the same interest and retry from the new safe spot.
      if (!round) { play(sessions.fallback(), cards); return }
      if (session.type === 'nibble') show({ pose: 'toyWatch', left: feet.x > field.width / 2 })
      else show({ pose: 'toyCup', plaything: session.name })
      delayed(idle, 2400)
      return
    }
    if (session.type === 'story') {
      if (session.name === 'peek') {
        const spot = planHideout(field, feet, Math.random())
        if (spot) stage.hide(spot)
        else play(sessions.fallback(), cards)
        return
      }
      // Give her a break between berries so the short "full" reaction
      // doesn't replace the rest of the entire session.
      if (session.name === 'berry' && (memory.berries ?? 0) >= 3 && Date.now() - (memory.lastBerry ?? 0) < 45000) {
        show({ pose: round % 2 ? 'chew' : 'berry', left: !!(round % 3) })
        delayed(idle, 6400)
        return
      }
      stage.story(session.name === 'berry' ? playTogether('berry', memory, Date.now()) : session.name)
      return
    }
    game(pastimeRound(session.name, round), false)
  }
  function join() {
    const session = sessions.check()
    if (joined || session?.type !== 'game' || actor.dataset.petGame !== session.name || stage.busy()) return false
    game(pastimeReply(session.name, actor.hasAttribute('data-left')), true)
    return true
  }
  function game({ kind, beats }: ReturnType<typeof pastimeRound>, together: boolean) {
    joined = together
    resting = undefined
    function next(index: number) {
      const beat = beats[index]
      if (stage.busy()) { idle(); return }
      if (!beat) {
        const last = beats[beats.length - 1]
        resting = { pose: last.pose, left: last.left, pastime: kind }
        idle()
        return
      }
      const bubble = beat.memoryLine && (together || Date.now() - (memory.lastAside ?? 0) > 85000) && stage.canSpeak()
        ? bubbleOffset(stage.field, stage.feet) : undefined
      if (bubble) memory.lastAside = Date.now()
      // A visitor may borrow her hands between turns, never in the
      // middle of handing a player a bubble, a flower or the kite string.
      show({ ...beat, pastime: kind, duet: together, bubble })
      delayed(() => next(index + 1), beat.ms)
    }
    next(0)
  }
  return {
    end, rest, join,
    pause: sessions.pause,
    resume: sessions.resume,
    get active() { return sessions.active },
    get continuing() {
      if (sessions.check()) return true
      delete actor.dataset.petSession
      return false
    },
    play: (cards: ReturnType<typeof petCardPlay>) => play(sessions.choose(!!stage.field.nodeCount), cards),
    between,
  }
}
