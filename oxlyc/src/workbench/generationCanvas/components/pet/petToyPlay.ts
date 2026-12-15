import toybox from '../../../../assets/canvas-pet/toybox.webp'
import type { PlayStage } from './petCardPlay'
import type { PetFrame } from './petFrames'
import type { PetText } from './petLetters'
import { canvasBusy } from './petMischief'
import type { PetPoint } from './petPaths'
import type { Plaything } from './petPlaythings'
import { createShuffleBag } from './petShuffle'
import { bubbleOffset, distance } from './petStage'
import { planScatter, stumbleSpot, type ToyTrip } from './petToyLayout'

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

function playBubble(stage: PlayStage, trips: ToyTrip[]) {
  const toys = trips.map(({ end: { x, y } }) => ({ left: x - 25, top: y - 25, right: x + 25, bottom: y + 25 }))
  return bubbleOffset({ ...stage.field, raw: stage.field.raw.concat(toys) }, stage.feet)
}

export function petToyPlay(stage: PlayStage) {
  const { host, layer, signal, motion, show, onFloor, delayed, idle } = stage
  const picks = ([['ball', 'yarn'], ['bunny', 'duck'], ['train', 'plane'], ['top', 'block']] as const)
    .map(pair => createShuffleBag<Plaything>(pair))
  let due = Date.now() + 33000
  let active = false, listening = false, taught = false
  let released: ToyTrip[] = []
  let favorite: ToyTrip | undefined
  let sheet: HTMLImageElement | undefined

  const clear = () => {
    if (!active) return
    active = listening = false
    favorite = undefined
    released = []
    onFloor(undefined)
  }
  const interrupt = () => {
    due = Math.max(due, Date.now() + 12000)
    if (active) { stage.stop(); idle() }
  }
  const options = { capture: true, passive: true, signal }
  window.addEventListener('blur', interrupt, { signal })
  for (const name of ['pointerdown', 'wheel', 'dragenter', 'keydown']) {
    window.addEventListener(name, interrupt, options)
  }
  // Observe the pointer in canvas coordinates. The toys themselves are
  // transparent to all input, including selection boxes and node handoffs.
  host.addEventListener('pointermove', event => {
    if (!listening || event.buttons || event.pointerType === 'touch') return
    const { viewport, scale } = stage.field
    const point = { x: (event.clientX - viewport.left) / scale, y: (event.clientY - viewport.top) / scale }
    const hit = released.find(trip => distance(point, trip.end) < 34)
    if (!hit || favorite === hit) return
    favorite = hit
    onFloor({ trips: released, chosen: hit.item })
  }, options)

  const blocked = () => stage.interrupted || stage.busy() || stage.working() || motion.matches ||
    document.hidden || !document.hasFocus() || layer.matches('[data-lightweight], [data-holding], [data-offered]')

  function sequence(beats: Beat[], finish: () => void) {
    let index = 0
    const next = () => {
      if (!active || signal.aborted) return
      if (blocked()) { interrupt(); return }
      const beat = beats[index++]
      if (!beat) { finish(); return }
      const [ms, frame, action] = beat
      action?.()
      show(frame)
      delayed(next, ms)
    }
    next()
  }

  function fetch(origin: PetPoint) {
    if (canvasBusy(host)) { interrupt(); return }
    listening = false
    const trip = favorite ?? released[Math.floor(Math.random() * released.length)]
    const { left, item } = trip
    const others = released.filter(t => t !== trip)
    onFloor({ trips: released, chosen: item })
    const miss = Math.random() < .48 && stumbleSpot(stage.field, origin, trip)
    const pickup: Beat[] = [
      [420, { pose: 'toyPick', left }, () => onFloor({ trips: released })],
      [870, { pose: 'toyHug', left, plaything: item, effect: 'hearts' }, () => onFloor({ trips: others, carried: item })],
    ]
    const bubble = favorite ? playBubble(stage, others) : undefined
    const putAway: Beat[] = [
      [bubble ? 1860 : 370, { pose: 'toyHug', plaything: item, bubble, memoryLine: bubble ? found[item] : undefined }],
      [1150 + others.length * 120, { pose: 'toyOpen' }, () => onFloor({ trips: others, collecting: origin })],
      [510, { pose: 'toyClose' }, () => onFloor(undefined)],
      [940, { pose: 'toyInnocent', effect: 'petals' }],
    ]
    const pickUp = () => stage.followPath([trip.fetch], 'visit', () => sequence(pickup, () => {
      stage.followPath([origin], 'visit', () => sequence(putAway, idle))
    }))
    if (!miss) { pickUp(); return }
    stage.followPath([miss], 'visit', () => sequence([
      [260, { pose: 'toyDive', left }], [670, { pose: 'toyMiss', left, effect: 'stars' }],
    ], pickUp))
  }

  function scatter(origin: PetPoint, trips: ToyTrip[]) {
    const beats: Beat[] = [[530, { pose: 'toyChest' }], [520, { pose: 'toyOpen' }], [640, { pose: 'toyDig' }]]
    for (const { left, item, kick } of trips) {
      beats.push(
        [300, { pose: 'toyCup', left, plaything: item }],
        [360, { pose: kick ? 'toyToe' : 'toyWindup', left, plaything: item }],
        [340, { pose: kick ? 'toyKick' : 'toyThrow', left }, () => {
          released = trips.slice(0, released.length + 1)
          listening = true
          onFloor({ trips: released, chosen: favorite?.item })
        }],
        [350, { pose: 'toyWatch', left }],
      )
    }
    beats.push([1050, { pose: 'toyLaugh' }])
    sequence(beats, () => {
      const bubble = !favorite && !taught && released.length > 1 ? playBubble(stage, released) : undefined
      if (bubble) taught = true
      sequence([[3200, { pose: 'toyInnocent', bubble,
        memoryLine: bubble ? ['鼠标指一个，我去捡！', 'Point to one. I’ll fetch it!'] : undefined }]], () => fetch(origin))
    })
  }

  function start() {
    if (active || Date.now() < due || blocked() || canvasBusy(host)) return false
    // Load the sheet only for a pet that actually gets time and room to play.
    const draw = createShuffleBag(picks.map(pick => pick()))
    const origin = stage.feet
    const trips = planScatter(stage.field, origin, picks.map(() => draw()))
    if (!trips.length) { due = Date.now() + 12000; return false }
    if (!sheet) {
      sheet = new Image()
      sheet.src = toybox
    }
    due = Date.now() + 70000 + Math.random() * 30000
    active = true
    stage.acting()
    stage.visited(Date.now())
    const ready = () => {
      if (!active || signal.aborted) return
      if (!sheet?.naturalWidth || blocked()) { interrupt(); return }
      scatter(origin, trips)
    }
    if (sheet.complete) ready()
    else {
      const image = sheet
      delayed(interrupt, 2200)
      void image.decode().then(ready, () => {
        if (sheet === image) sheet = undefined
        if (active) interrupt()
      })
    }
    return true
  }

  return { start, clear, get active() { return active } }
}
