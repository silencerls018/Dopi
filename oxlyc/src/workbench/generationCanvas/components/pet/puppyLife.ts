import type { PetMemory } from './petFrames'
import { canvasCovered } from './petMischief'
import { freeToNibble } from './petVisits'
import { petWalkTarget, type PetPoint } from './petPaths'
import { distance, type Garden } from './petStage'
import { createShuffleBag } from './petShuffle'
import type { PetSceneState } from './petWatch'
import type { PuppyPose } from './PuppySprite'
import { contactMs, type Duet, type PuppyEvents, type PuppyFriend } from './puppyBond'
import { dogPose } from './petRompPartner'
import { cushionFits, meetPuppy, fetchTrip, puppyStride, withinReach, puppySolos, type PuppySolo } from './puppyGames'
import { puppyMotion, type Pace } from './puppyMotion'
import { puppyHome, puppyLanding, puppyNodeVisit, puppyRoam, puppyRoute } from './puppyPaths'
import { readPuppyCaged, setPuppyCaged } from './petPreference'
import { puppyChase } from './puppyChase'
import { playPuppyChase, type ChaseStep } from './puppyChasePlay'
import { puppyKitten } from './puppyKitten'
import { puppyDanceRoute, type DancePartner } from './petCelebration'
import type { NodeVisit } from './petVisits'

type PuppyAction = 'pat' | 'home' | 'release'
type Game = PuppyAction | PuppySolo | 'follow' | 'fetch' | 'trick' | 'chase' | 'rest' | 'roam' | 'welcome' | 'zoom' | 'greet' | 'kitten' | 'dance' | 'romp'
export type PuppyFrame = {
  home?: PetPoint
  west: boolean
  stake: number
  left: boolean
  pose: PuppyPose
  tethered: boolean
  caged: boolean
  chase?: ChaseStep
  perch?: number
  game: Game
  hint?: 'space'
}
type Options = {
  button: HTMLButtonElement
  ball: HTMLElement
  host: HTMLElement
  memory: PetMemory
  owner: () => PuppyFriend | undefined
  isBlocked?: () => boolean
  show: (frame: PuppyFrame) => void
  still: boolean
}

const between = (a: number, b: number) => a + (b - a) * Math.random()
const duration = (pose: PuppyPose) => pose === 'sleep' ? between(8800, 16800) : pose === 'lie' ? between(4300, 7100)
  : pose === 'eat' ? 3800 : pose === 'sniff' ? 1500 : between(1900, 3600)

// One cancellable sequence per puppy. No per-frame React updates, polling
// loops, canvas commands or writes to the user's project.
export function startPuppyLife({ button, ball, host, owner, memory, show, still, isBlocked }: Options) {
  const body = puppyMotion(button, ball, still)
  const restPose = createShuffleBag(['lie', 'sit', 'sleep', 'sniff', 'eat', 'idle', 'dream', 'sneeze'] as const)
  const play = createShuffleBag(['zoom', 'trick', 'explore', 'roll', 'sprint', 'feed', 'bounce', 'sneeze', 'dream'] as const)
  let field: Garden
  let home: PetPoint | undefined
  let caged = readPuppyCaged()
  let west = true, left = true, loose = !caged && !!memory.puppyLoose
  let stake = 55
  let chaseStep: ChaseStep | undefined
  let perch: number | undefined
  let socialAt = Date.now() + 8500
  let chaseAt = Date.now() + between(78000, 116000)
  const duetGame = createShuffleBag(['fetch', 'follow', 'greet'] as const)
  // Start with a head rub, then finish the bag before drawing any repeats.
  let firstHello = true
  const affection = createShuffleBag(['stroke', 'five', 'boop'] as const, () => firstHello ? 0 : Math.random())
  let nextContact = affection()
  firstHello = false
  let game: Game = 'rest', pose: PuppyPose = 'lie'
  let timer = 0, paused = true, destroyed = false, first = true
  let duet: Duet | undefined
  let leaveRomp: (() => void) | undefined
  let dance: DancePartner | undefined
  let lastChase = 0, lastMark = 0
  let nibble = true
  let firstVisit = false
  const available = () => !destroyed && !paused && !!home
  const busy = () => canvasCovered(host) || owner()?.busy !== false ||
    !!document.activeElement?.matches('input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')
  const kitten = puppyKitten({
    // The chain post occupies the side facing the flower bed.
    canMeet: side => available() && !still && !caged && !isBlocked?.() && game === 'rest' &&
      !duet && (loose || side === west) && !readPuppyCaged(),
    begin() { stop(); game = 'kitten'; return body.feet },
    busy, display, after, settle,
  })
  function display(next: PuppyPose, direction = left, hint?: PuppyFrame['hint']) {
    if (destroyed) return
    pose = next
    left = direction
    show({ home, west, stake, left, pose, game, tethered: !loose && !caged && !leaveRomp, hint, caged, chase: chaseStep, perch })
  }
  function stop() {
    const leave = leaveRomp
    leaveRomp = undefined
    leave?.()
    dance = undefined
    perch = undefined
    chaseStep = undefined
    window.clearTimeout(timer)
    timer = 0
    body.stop()
    kitten.cancel()
    const previous = duet
    duet = undefined
    previous?.done()
  }
  function after(ms: number, task: () => void) {
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = 0
      if (!available()) return
      if (duet && !duet.active) { settle(); return }
      task()
    }, ms)
  }
  function settle(delay = between(1100, 2400), next: PuppyPose = loose ? 'idle' : 'lie', hint?: PuppyFrame['hint']) {
    stop()
    if (!available()) return
    game = 'rest'
    if (!loose && home) body.place(home)
    display(next, loose ? left : west, hint)
    if (!still || hint || next === 'cry') after(delay, choose)
  }
  function travel(path: PetPoint[], pace: Pace, done: () => void, timeScale = 1) {
    let i = 0
    const leg = () => {
      if (!available()) return
      if (duet && !duet.active) { settle(); return }
      const target = path[i++]
      if (!target) { done(); return }
      const here = body.feet
      if (distance(here, target) > 1) display(pace, Math.abs(target.x - here.x) > 2 ? target.x < here.x : left)
      body.stride(target, pace, leg, timeScale)
    }
    leg()
  }
  function roam(zoom = false, laps = 0) {
    const path = puppyRoam(field, body.feet)
    if (!path) { settle(2800, 'lie'); return }
    game = zoom ? 'zoom' : 'roam'
    const pace = zoom || distance(body.feet, path[path.length - 1]) > 275 ? 'run' : 'walk'
    travel(path, pace, () => {
      if (laps) {
        display('bow', !left)
        after(380, () => roam(true, laps - 1))
      } else settle(between(760, 2100), Math.random() < .4 ? 'shake' : 'sniff')
    })
  }
  function homeward() {
    if (!home) return
    game = 'home'
    const path = puppyRoute(field, body.feet, home)
    const arrive = () => {
      loose = memory.puppyLoose = false
      settle(2650, 'sit')
    }
    // A new wall can seal off the bed completely. Recall immediately instead
    // of crossing a card or leaving a leash attached across the workspace.
    if (!path || still) arrive()
    else travel(path, 'run', arrive)
  }
  function hopBack(turn: Duet) {
    if (!home || still) return false
    const from = body.feet
    const to = { x: from.x + (left ? 22 : -22), y: from.y + (perch ?? 0) }
    // Keep the post usable. If necessary, land just behind it.
    if (Math.abs(to.x - (home.x + (west ? stake : -stake))) < 50 && Math.abs(to.y - home.y) < 40) {
      to.y = home.y - 42
    }
    if (puppyRoute(field, from, to)?.length !== 1) return false
    perch = undefined
    display('jump')
    body.stride(to, 'jump', () => {
      if (!turn.active) { settle(); return }
      display('sit')
      after(440, () => settle(1750, 'sit'))
    })
    return true
  }
  function reunion(friend: PuppyFriend, turn: Duet) {
    if (!withinReach(friend.field, body.feet, friend.feet, left, nextContact)) {
      // A toolbar can leave just enough space for a bow but not a touch.
      turn.act('heart', !left)
      display('bow')
      after(1120, () => settle(1750, 'sit'))
      return
    }
    const beat = nextContact
    nextContact = affection()
    turn.react(beat, !left, beat)
    display(beat)
    after(still ? 1250 : contactMs[beat], () => {
      turn.act(beat === 'five' ? 'cheer' : beat === 'boop' ? 'giggle' : 'toyLaugh', !left)
      if (hopBack(turn)) return
      display(beat === 'boop' ? 'shake' : 'lie')
      after(still ? 450 : 840, () => settle(1750, 'sit'))
    })
  }
  function fetch(friend: PuppyFriend, turn: Duet) {
    const trip = fetchTrip(field, body.feet, friend.feet, nextContact)
    if (!trip) return false
    socialAt = Date.now() + between(12500, 17000)
    game = 'fetch'
    display('bow', friend.feet.x < body.feet.x)
    const releaseBall = () => {
      turn.act('toyThrow', trip.left)
      body.toss(trip.samples, trip.duration, trip.left)
      const landed = performance.now() + (still ? 200 : trip.duration)
      after(still ? 150 : 280, () => {
        turn.act('toyWatch', trip.left)
        travel(trip.out, 'run', () => {
          display('sniff', trip.left)
          after(Math.max(330, landed - performance.now() + 170), () => {
            body.stopBall()
            turn.act('reachOut', !trip.back.left)
            display('fetch', trip.left)
            after(240, () => travel(trip.back.path, 'fetch', () => {
              perch = trip.back.perch
              display('fetch', trip.back.left)
              after(320, () => {
                turn.act('cheer', !left, 'stars')
                display('jump')
                after(740, () => reunion(friend, turn))
              })
            }))
          })
        })
      })
    }
    turn.pursue(trip.approach, () => {
      turn.act('toyWindup', trip.left)
      display('bow', friend.feet.x < body.feet.x)
      after(560, releaseBall)
    })
    return true
  }
  function greet(friend: PuppyFriend, turn: Duet, chase: boolean, summoned = false) {
    game = chase ? 'follow' : 'greet'
    socialAt = Date.now() + between(11000, 16500)
    const here = friend.feet
    const dest = chase && !still ? petWalkTarget(field.bounds, field.blocks, here, {
      x: here.x + (here.x > field.width / 2 ? -340 : 340), y: here.y + (here.y > field.height / 2 ? -97 : 97),
    }) : null
    const meet = (dest && distance(here, dest) > 90) ? meetPuppy(field, body.feet, dest, nextContact) : undefined
    const spot = meet ?? meetPuppy(field, body.feet, here, nextContact)
    if (!spot) {
      socialAt = Date.now() + 2900
      settle(1800, 'sit', summoned ? 'space' : undefined)
      return true
    }
    // Neither actor guesses the other's arrival time. A bend or a slow
    // frame can leave either of them waiting for the other one.
    let remaining = 2
    const arrived = () => {
      if (--remaining === 0) after(320, () => reunion(friend, turn))
    }
    const wave = () => {
      turn.act('wave', !spot.left)
      arrived()
    }
    if (meet && dest) turn.pursue([dest], wave)
    else wave()
    display('bow', here.x < body.feet.x)
    after(300, () => travel(spot.path, 'run', () => {
      perch = spot.perch
      display('sit', spot.left)
      arrived()
    }))
    return true
  }
  function trick() {
    const visit = puppyNodeVisit(field, body.feet)
    if (!visit) return false
    game = 'trick'
    const ready = () => {
      const card = visit.node.element
      return card?.isConnected && freeToNibble(card) &&
        !owner()?.busy && field.nodes.some(r => r.element === card && r.top === visit.node.top &&
          r.left === visit.node.left && r.right === visit.node.right && r.bottom === visit.node.bottom)
    }
    travel(visit.path, 'run', () => {
      if (!ready()) { settle(); return }
      display('sniff', visit.left)
      after(870, () => {
        if (!ready()) { settle(); return }
        const bite = nibble || Date.now() - lastMark < 130000
        nibble = !bite
        if (!bite) lastMark = Date.now()
        // The muzzle/droplets reach across the last few pixels of the gap.
        // Neither the card's DOM nor its generated media is ever edited.
        display(bite ? 'bite' : 'mark', bite ? visit.left : !visit.left)
        after(bite ? 2100 : 1670, () => {
          display('shake', !visit.left)
          after(740, () => roam(true))
        })
      })
    })
    return true
  }
  function chase(friend: PuppyFriend, turn: Duet) {
    if (!home) return false
    const plan = puppyChase(field, friend.feet, body.feet, home)
    if (!plan) return false
    chaseAt = Date.now() + 24000
    game = 'chase'
    playPuppyChase(plan, {
      turn, travel, after, display, cancel: () => settle(), launch: body.launch,
      mark(step) { chaseStep = step },
      lock() {
        caged = true
        loose = memory.puppyLoose = false
        setPuppyCaged(true)
        settle(2700, 'cry')
      },
    })
    return true
  }

  function together(kind: 'fetch' | 'chase' | 'greet' | 'follow', summoned = false) {
    const friend = owner()
    if (!friend || friend.busy) return false
    const turn = friend.invite(summoned, () => settle())
    if (!turn) return false
    duet = turn
    if (!summoned) {
      if (kind === 'chase') {
        if (chase(friend, turn)) return true
        chaseAt = Date.now() + 24000
      }
      if (kind === 'fetch' && fetch(friend, turn)) return true
      return greet(friend, turn, kind !== 'greet')
    }
    // A quiet greeting fits even on boards with no throwing lane.
    if (kind === 'greet') return greet(friend, turn, false, true)
    const started = kind === 'fetch'
      ? fetch(friend, turn) || chase(friend, turn)
      : chase(friend, turn) || fetch(friend, turn)
    return started || greet(friend, turn, false, true)
  }
  function summon() {
    // A click on the cage itself is the only action that opens its door.
    if (!available() || caged || readPuppyCaged() || owner()?.busy) return false
    stop()
    const roll = Math.random()
    const kind = roll < .33 ? 'fetch' : roll < .72 ? 'greet' : 'chase'
    if (!loose) {
      loose = memory.puppyLoose = true
      firstVisit = true
      chaseAt = Date.now() + between(78000, 116000)
    }
    socialAt = Date.now() + 15000
    if (together(kind, true)) return true
    settle()
    return false
  }

  // Ranran can invite the puppy at a natural break in her own game, too.
  // This avoids depending on two independently chosen rests coinciding.
  function join() {
    if (!available() || !loose || still || !['roam', 'zoom', 'rest'].includes(game) ||
        Date.now() < socialAt || !owner()?.available || canvasCovered(host)) return false
    socialAt = Date.now() + 3500
    stop()
    const started = together(Date.now() >= chaseAt ? 'chase' : duetGame())
    if (!started && !timer) settle()
    return started
  }
  function solo(kind: PuppySolo, index = 0) {
    const beat = puppySolos[kind][index]
    if (!beat || busy() || isBlocked?.()) { settle(1550, 'sit'); return }
    game = kind
    const [pose, ms] = beat
    display(pose, loose ? left : west)
    if (kind === 'bounce' && pose === 'pat') body.bounce(left, ms)
    after(ms, () => solo(kind, index + 1))
  }
  function choose() {
    if (!available()) return
    if (still) { display(loose ? 'sit' : 'lie'); return }
    if (!loose) {
      const next = caged ? (pose === 'sleep' ? 'sit' : pose === 'sit' ? 'lie' : 'sleep') : restPose()
      if (next === 'dream' || next === 'sneeze') return solo(next)
      display(next, west)
      after(duration(next), choose)
      return
    }
    if (busy()) {
      settle(3600, 'lie')
      return
    }
    if (Date.now() >= socialAt && join()) return
    const next = firstVisit ? 'trick' : play()
    firstVisit = false
    if (next === 'trick' && trick()) return
    if (next === 'zoom' || next === 'sprint') roam(true, next === 'zoom' ? 1 : 0)
    else if (next === 'explore' || next === 'trick') roam()
    else solo(next)
  }
  function action(name: PuppyAction) {
    if (!available() || (caged && name !== 'release')) return
    stop()
    game = name
    if (name === 'home') { homeward(); return }
    if (name === 'release') {
      chaseAt = Date.now() + (caged ? between(145000, 220000) : between(78000, 116000))
      socialAt = Date.now() + between(2300, 3700)
      if (caged) {
        caged = false
        setPuppyCaged(false)
      }
      loose = memory.puppyLoose = true
      firstVisit = true
      display('jump', west)
      after(600, () => still ? settle() : roam(true, 1))
      return
    }
    display('pat')
    after(1750, () => settle(1550, 'sit'))
  }
  function scene(state: PetSceneState) {
    if (destroyed) return
    if (state === 'ready' && leaveRomp) return
    if (state !== 'ready') {
      paused = true
      stop()
      game = 'rest'
      display(loose ? 'idle' : 'lie')
      return
    }
    const friend = owner()
    if (!friend) return
    const resume = paused
    field = friend.field
    paused = false
    const base = field.home ?? friend.feet
    const anchor = puppyHome(field, !!host.querySelector('[data-pet-memory-prop]'), base)
    if (!anchor) {
      paused = true
      stop()
      home = undefined
      display('lie')
      return
    }
    const dx = base.x - anchor.x
    const offset = Math.abs(base.y - anchor.y) >= 76 ? 55 : Math.max(43, Math.min(55, Math.abs(dx) - 96))
    const changed = !home || distance(anchor, home) > .5 || west !== (dx >= 0) || stake !== offset
    stake = offset
    home = anchor
    west = dx >= 0
    if (loose && !first) {
      const landing = puppyLanding(field, body.feet)
      const blocked = !landing || distance(landing, body.feet) > .5 || (perch && !cushionFits(field, body.feet, perch)) ||
        (body.target && puppyRoute(field, body.feet, body.target)?.length !== 1)
      if (!resume && !blocked && !(changed && (game === 'home' || game === 'chase'))) {
        if (changed) display(pose)
        return
      }
      stop()
      body.place(puppyLanding(field, body.feet) ?? home)
    } else {
      if (!changed && !resume && !first) return
      stop()
      body.place(home)
    }
    first = false
    settle(2200)
  }
  function celebrate({ rect, anchor }: Pick<NodeVisit, 'rect' | 'anchor'>) {
    if (!available() || still || !loose || caged || readPuppyCaged() || duet || leaveRomp || isBlocked?.() || busy() ||
        ['home', 'pat', 'chase', 'kitten'].includes(game)) return
    stop()
    field = owner()?.field ?? field
    const spot = puppyDanceRoute(field, body.feet, rect, anchor)
    if (!spot) { settle(); return }
    let ready = false
    const turn: DancePartner = {
      get approaching() { return dance === turn && !ready },
      beat(pose) {
        if (dance !== turn || !ready) return
        game = 'dance'
        display(pose, spot.left)
      },
      done() { if (dance === turn) settle(1600, 'sit') },
    }
    dance = turn
    game = 'follow'
    // Scale every leg of a detour together; never cut straight through a
    // card. Even if Ranran is already there, join before her first turn.
    const ms = spot.path.reduce((t, p, i) => t + puppyStride(spot.path[i - 1] ?? body.feet, p, 'run'), 0)
    travel(spot.path, 'run', () => { ready = true; display('bow', spot.left) }, Math.min(1, 1050 / ms))
    return turn
  }
  function welcome() {
    if (!available() || game === 'home' || caged) return
    stop()
    game = 'welcome'
    const place = owner()?.feet
    const meet = loose && place && meetPuppy(field, body.feet, place)
    const wag = () => {
      display('jump', place ? place.x < body.feet.x : !west)
      after(930, () => {
        display(meet ? 'lick' : 'pat')
        after(1550, () => settle(1600, 'sit'))
      })
    }
    if (meet) travel(meet.path, 'run', wag)
    else wag()
  }
  function stride(to: PetPoint) {
    if (!available() || !loose || still || !['roam', 'rest'].includes(game) || owner()?.busy ||
      Date.now() - lastChase < 22000 || distance(to, body.feet) < 128) return
    stop()
    const spot = meetPuppy(field, body.feet, to)
    if (!spot) { settle(); return }
    lastChase = Date.now()
    game = 'follow'
    display('bow', to.x < body.feet.x)
    after(350, () => travel(spot.path, 'run', () => settle(1250, 'sit')))
  }
  const romp: PuppyEvents['romp'] = (cancel, spontaneous) => {
    if (!available() || caged || readPuppyCaged() || dance || duet || leaveRomp) return
    if (spontaneous && (game !== 'rest' || !['sit', 'lie', 'sniff', 'idle'].includes(pose) || isBlocked?.())) return
    stop()
    leaveRomp = cancel
    game = 'romp'
    socialAt = Date.now() + 20000
    return {
      place: body.place,
      act: (mood, right) => display(dogPose[mood], !right),
      done() {
        if (leaveRomp !== cancel) return
        leaveRomp = undefined
        settle()
      },
    }
  }
  scene('ready')
  return {
    scene, stride, welcome, action, summon, join, celebrate, romp, meetKitten: kitten.meetKitten,
    syncCage(next: boolean) {
      if (caged === next) return
      stop()
      caged = next
      loose = memory.puppyLoose = !next
      if (home) body.place(home)
      settle(1800, next ? 'sit' : 'jump')
    },
    interrupt() { if (duet || dance || game in puppySolos || game === 'trick' || game === 'follow' || game === 'kitten') settle() },
    destroy() { destroyed = true; stop() },
  }
}
