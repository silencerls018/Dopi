import toybox from '../../../../assets/canvas-pet/toybox.webp'
import type { PlayStage } from './petCardPlay'
import type { PetFrame } from './petFrames'
import type { PetText } from './petLetters'
import type { PetPoint } from './petPaths'
import type { Plaything } from './petPlaythings'
import { bubbleOffset, distance, type Garden } from './petStage'
import { planScatter, stumbleSpot, toyTrip, type ToyTrip } from './petToyLayout'

export type ToyFloor = {
  trips: readonly ToyTrip[]
  chosen?: Plaything
  carried?: Plaything
  collecting?: PetPoint
}

type Beat = [ms: number, frame: PetFrame, action?: () => void]

const found: Record<Plaything, PetText> = {
  ball: ['它比我还能蹦！', 'It bounces higher than me!'],
  bunny: ['兔兔说还想飞一次。', 'Bunny wants another flight.'],
  duck: ['抓到一只小嘎嘎！', 'Caught a little quacker!'],
  train: ['叮咚，花圃站到啦。', 'Next stop, the garden!'],
  plane: ['你寄的信到啦。', 'Air mail for you!'],
  top: ['它停了，我还在转…', 'It stopped. I’m still spinning…'],
  block: ['给你盖个小城堡？', 'Let’s build a tiny castle!'],
  yarn: ['它自己滚走的，真的。', 'It rolled off by itself. Honest.'],
}

export function petToyPlay(stage: PlayStage) {
  const { host, layer, signal, motion, show, onFloor, delayed, idle } = stage
  let turn: { origin: PetPoint; trip: ToyTrip; miss?: PetPoint; invited?: boolean } | undefined
  let watching = false, pointed = false
  let asked = false
  let sheet: HTMLImageElement | undefined

  const clear = () => {
    if (!turn) return
    turn = undefined
    watching = pointed = false
    onFloor(undefined)
  }

  // A pointer can suggest a fetch without stealing the editor's click.
  host.addEventListener('pointermove', event => {
    if (!turn || !watching || pointed || event.buttons || event.pointerType === 'touch') return
    const { viewport, scale } = stage.field
    const point = { x: (event.clientX - viewport.left) / scale, y: (event.clientY - viewport.top) / scale }
    if (distance(point, turn.trip.end) >= 34) return
    pointed = true
    onFloor({ trips: [turn.trip], chosen: turn.trip.item })
  }, { capture: true, passive: true, signal })

  const blocked = () => stage.interrupted || stage.working() || motion.matches ||
    document.hidden || layer.hasAttribute('data-holding')

  function fits(field: Garden) {
    if (!turn) return false
    const { origin, trip, miss } = turn
    return !!toyTrip(field, origin, trip.end, trip.item) && (!miss || !!stumbleSpot(field, origin, trip))
  }

  function sequence(beats: Beat[], finish: () => void) {
    let index = 0
    const next = () => {
      if (!turn || signal.aborted) return
      if (blocked()) { stage.stop(); idle(); return }
      const beat = beats[index++]
      if (!beat) { finish(); return }
      const [ms, frame, action] = beat
      action?.()
      // One toy is on the floor now. Invite a pointer hint once while the
      // toy can actually be indicated, and keep her reply for this throw.
      if (frame.pose === 'toyWatch' && watching && !asked && !pointed && ms >= 2100 &&
          Date.now() - (stage.memory.lastAside ?? -Infinity) >= 50000 && stage.canSpeak() &&
          window.matchMedia('(any-hover: hover)').matches) {
        const { end } = turn.trip
        const raw = [...stage.field.raw, { left: end.x - 25, right: end.x + 25, top: end.y - 25, bottom: end.y + 25 }]
        const bubble = bubbleOffset({ ...stage.field, raw }, stage.feet)
        if (bubble) {
          asked = turn.invited = true
          stage.memory.lastAside = Date.now()
          frame.bubble = bubble
          frame.line = 'pointToy'
        }
      }
      show(frame)
      delayed(next, ms)
    }
    next()
  }

  function fetch(round: number) {
    if (!turn) return
    const { origin, trip } = turn
    const { left, item } = trip
    watching = false
    if (!pointed && round % 3 === 1) {
      // Sometimes she coaxes it back instead of running after it.
      sequence([
        [1850, { pose: 'reachOut', left }],
        [1450, { pose: 'toyCup', left }, () => onFloor({ trips: [trip], collecting: origin })],
        [2600, { pose: 'toyHug', plaything: item, effect: 'hearts' }, () => onFloor(undefined)],
      ], idle)
      return
    }
    const miss = round % 3 === 0 && stumbleSpot(stage.field, origin, trip)
    turn.miss = miss || undefined
    const caption = pointed && (turn.invited || Date.now() - (stage.memory.lastAside ?? 0) > 45000)
    const pickup: Beat[] = [
      [980, { pose: 'toyPick', left }, () => onFloor({ trips: [trip] })],
      [2350, { pose: 'toyHug', left, plaything: item, effect: 'hearts' }, () => onFloor({ trips: [], carried: item })],
    ]
    const home = () => {
      const bubble = caption && stage.canSpeak() ? bubbleOffset(stage.field, stage.feet) : undefined
      if (bubble) stage.memory.lastAside = Date.now()
      sequence([[2600, { pose: 'toyHug', plaything: item, bubble, memoryLine: bubble ? found[item] : undefined }]], idle)
    }
    const pickUp = () => stage.followPath([trip.fetch], 'visit', () => sequence(pickup, () => {
      stage.followPath([origin], 'visit', home)
    }))
    if (!miss) { pickUp(); return }
    stage.followPath([miss], 'visit', () => sequence([
      [380, { pose: 'toyDive', left }], [1650, { pose: 'toyMiss', left, effect: 'stars' }],
    ], pickUp))
  }

  function toss(trip: ToyTrip, round: number) {
    const { left, item, kick } = trip
    const beats: Beat[] = []
    if (!round) beats.push([1180, { pose: 'toyChest' }], [1520, { pose: 'toyOpen' }], [1830, { pose: 'toyDig' }])
    if (round % 4 === 2) beats.push([2050, { pose: 'toyHug', plaything: item, left }])
    beats.push(
      [1820, { pose: 'toyCup', left, plaything: item }],
      [1040, { pose: kick ? 'toyToe' : 'toyWindup', left, plaything: item }],
      [620, { pose: kick ? 'toyKick' : 'toyThrow', left }, () => onFloor({ trips: [trip] })],
      [2200, { pose: 'toyWatch', left }, () => { watching = true }],
      [1700, { pose: round % 2 ? 'toyInnocent' : 'toyLaugh' }],
      [1500 + Math.random() * 2700, { pose: 'toyWatch', left }],
    )
    sequence(beats, () => fetch(round))
  }

  function start(item: Plaything, round: number) {
    if (turn || blocked()) return false
    if (!round) asked = false
    const origin = stage.feet
    const [trip] = planScatter(stage.field, origin, [item])
    if (!trip) return false
    if (!sheet) {
      sheet = new Image()
      sheet.src = toybox
    }
    const active = { origin, trip }
    turn = active
    stage.acting()
    stage.visited(Date.now())
    const ready = () => {
      if (turn !== active || signal.aborted) return
      if (!sheet?.naturalWidth || blocked()) { idle(); return }
      toss(trip, round)
    }
    if (sheet.complete) ready()
    else {
      const image = sheet
      delayed(idle, 2800)
      void image.decode().then(ready, () => {
        if (sheet === image) sheet = undefined
        if (turn === active) idle()
      })
    }
    return true
  }

  return { start, clear, fits, get active() { return !!turn } }
}
