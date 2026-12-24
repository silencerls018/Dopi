import type { PetElements, PetFrame } from './petFrames'
import type { RompEffect } from './PetRompArt'
import type { PetPoint } from './petPaths'
import type { PuppyFriend } from './puppyBond'
import type { PetPose } from './PetSprite'
import { bubbleOffset, distance, type Garden } from './petStage'
import { rompMovement, type Animal } from './petRompPartner'
import { rompGap, rompStage, type RompStage } from './petRompPath'
import './petRomp.css'

type Cast = Pick<PetElements, 'actor' | 'layer' | 'show' | 'puppy' | 'kittenScene'>
type Line = NonNullable<PetFrame['memoryLine']>
export type RompFrame = { animal: Animal; beat: string; effect?: RompEffect }
type Story = 'hat' | 'mess' | 'tag' | 'nap' | 'kiss' | 'wrestle'
type Target = { animal: Animal; element: HTMLElement; feet: PetPoint }
const cancelled = Symbol('romp-ended')

// Pointer capture belongs to Ranran. A kitten on a ledge is click-through,
// so hit-test the painted companions even when a node is underneath.
export function nearFriend(pointer: PetPoint, center: PetPoint, targets: (Target & { half: number; height: number })[],
  overNode: boolean, size: number) {
  let best: Target | undefined, closest = Infinity
  for (const candidate of targets) {
    const { feet, half, height } = candidate
    const x = Math.abs(pointer.x - feet.x)
    const y = Math.abs(pointer.y - (feet.y - height / 2))
    const direct = x <= half && y <= height / 2
    if (overNode && !direct) continue
    const reach = Math.hypot(x, y * 1.12)
    const body = distance(center, { x: feet.x, y: feet.y - height / 2 })
    if (reach > 101 && body > Math.min(137, size * .43 + 50)) continue
    const score = direct ? reach - 200 : Math.min(reach, body + 16)
    if (score < closest) { best = candidate; closest = score }
  }
  return best
}

function pickTarget(layer: HTMLElement, field: Garden, feet: PetPoint, event: PointerEvent, overNode: boolean) {
  const { viewport, scale, size } = field
  const pointer = { x: (event.clientX - viewport.left) / scale, y: (event.clientY - viewport.top) / scale }
  const targets = []
  for (const animal of ['cat', 'dog'] as const) {
    const element = layer.querySelector<HTMLElement>(animal === 'cat' ? '[data-kitten]' : 'button[data-puppy]')
    if (!element || element.closest('[hidden], [inert], [data-puppy-cage], [data-puppy-chase]')) continue
    const box = element.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) continue
    const center = (box.left + box.width / 2 - viewport.left) / scale
    const bottom = (box.bottom - viewport.top) / scale
    targets.push({ animal, element, feet: { x: center, y: bottom }, half: box.width / scale / 2, height: box.height / scale })
  }
  return nearFriend(pointer, { x: feet.x, y: feet.y - size / 2 }, targets, overNode, size)
}

// Keep the two repertoires independent. Save the hat prank for a landing
// with headroom, and draw each subsequent game once before reshuffling.
export function rompStories() {
  let first = true, previous: Story | undefined
  const all: Story[] = ['hat', 'nap', 'tag', 'mess', 'kiss', 'wrestle']
  let rest = [...all]
  return (stage: RompStage) => {
    const possible = (s: Story) => (s !== 'hat' || stage.head) && (s !== 'tag' || stage.chase)
    let pool = rest.filter(possible)
    if (!pool.length) {
      rest = [...all]
      pool = rest.filter(s => s !== previous && possible(s))
    }
    const choice = first && stage.head ? 'hat' : pool[Math.floor(Math.random() * pool.length)]
    if (choice === 'hat') first = false
    rest.splice(rest.indexOf(choice), 1)
    previous = choice
    return choice
  }
}

export function createPetRomp({ actor, layer, show, puppy, kittenScene }: Cast) {
  const games = { cat: rompStories(), dog: rompStories() }
  return (friend: PuppyFriend, event: PointerEvent, overNode: boolean, still: boolean) => {
    const { field } = friend
    const target = pickTarget(layer, field, friend.feet, event, overNode)
    if (!target) return false
    const { element, animal } = target
    const stage = rompStage(field, friend.feet, target.feet)
    if (!stage) return false
    const cat = animal === 'cat'
    const partner = cat ? kittenScene?.current : puppy?.current
    if (!partner) return false
    const handle = partner.romp(() => finish())
    if (!handle) return false
    const { feet, side, chase } = stage
    const beside = { x: feet.x + side * rompGap(field.size), y: feet.y }
    const home = !cat && element.dataset.tethered === 'true' ? target.feet : beside
    const companion = rompMovement(element, handle, target.feet, animal, still)
    let closed = false, timer = 0
    let rejectWait: (() => void) | undefined
    let safe = home
    const release = () => {
      if (closed) return
      closed = true
      window.clearTimeout(timer)
      rejectWait?.()
      delete actor.dataset.romp
      delete actor.dataset.rompGame
      companion.release(safe)
    }
    function finish() {
      if (closed) return
      release()
      turn?.done()
    }
    const turn = friend.invite(true, release)
    if (!turn) { release(); return false }
    const duo = turn
    const game = still ? 'nap' : games[animal](stage)
    actor.dataset.romp = animal
    actor.dataset.rompGame = game
    const valid = () => !closed && duo.active && element.isConnected && !layer.hidden
    const awaitBeat = (start: (next: () => void) => void) => new Promise<void>((resolve, reject) => {
      rejectWait = () => reject(cancelled)
      if (!valid()) { reject(cancelled); return }
      start(() => {
        rejectWait = undefined
        if (!valid()) reject(cancelled)
        else resolve()
      })
    })
    const wait = (ms: number) => awaitBeat(next => { timer = window.setTimeout(next, ms) })
    const pursue = (to: PetPoint, beat: string, effect?: RompEffect) =>
      awaitBeat(next => duo.pursue([to], next, { animal, beat, effect }))
    let facing = side
    const face = (beat: string, pose: PetPose, effect?: RompEffect, line?: Line) => {
      const bubble = line && bubbleOffset(field, friend.feet)
      show({ pose, left: facing < 0, romp: { animal, beat, effect }, memoryLine: bubble ? line : undefined, bubble })
    }
    const look = (mood: Parameters<typeof companion.act>[0]) => companion.act(mood, facing < 0)
    const hop = (to: PetPoint, ms = 460, lift = 27) => wait(companion.move(to, ms, lift))
    const lap = { x: feet.x + side * (field.size * .22 + 13), y: feet.y - field.size * .045 }
    const cuddle = async (beat: string) => {
      await hop(lap, 320, 9)
      look('nuzzle')
      face(beat, 'giggle', 'snuggle')
      await wait(1490)
      await hop(beside, 340, 12)
    }
    const run = async () => {
      if (!chase) {
        look('surprise')
        await wait(620)
        return
      }
      facing = chase.x > feet.x ? 1 : -1
      const away = { x: chase.x + facing * rompGap(field.size), y: chase.y }
      const ms = Math.round(distance(feet, chase) * 3.7)
      const lead = facing === side ? 240 : 390
      const dirt = game === 'hat' ? 'mud' : undefined
      face('dare', 'pout', dirt ?? 'fume', ['别跑！', 'Come back!'])
      companion.move(away, ms + lead - 55, 7, true)
      await wait(lead)
      await pursue(chase, 'chase', dirt)
      if (home === beside) safe = away
      look('prank')
      face('cornered', 'reachOut', dirt)
      await wait(680)
      // The animal doubles back past her feet, then she runs after it.
      companion.move(beside, ms + lead - 65, 9, true)
      await wait(lead)
      await pursue(feet, 'return', dirt)
      facing = side
      safe = home
      look('play')
      face('pant', 'blink', dirt)
      await wait(760)
    }
    const wash = async () => {
      look('watch')
      face('wipe', 'pout', 'scrub')
      await wait(1510)
      await cuddle('forgive')
    }

    async function play() {
      if (!still) look('sniff')
      if (distance(friend.feet, feet) > 1) await pursue(feet, 'approach')
      if (still) {
        companion.move(lap, 0, 0)
        look('curl')
        face('nest', 'giggle', 'snuggle')
        await wait(1850)
        return
      }
      face('hello', 'wink')
      await hop(beside, 340, 15)
      look('prank')
      await wait(390)
      const head = { x: feet.x + side * field.size * .024, y: feet.y - field.size * .905 }
      const shoulder = { x: feet.x + side * (field.size * .275 + 14), y: feet.y - field.size * .39 }
      if (game === 'hat') {
        face('climb', 'reachOut')
        await hop(shoulder, 340, 14)
        look('reach')
        face('clamber', 'think')
        await wait(290)
        await hop(head, 420, 12)
        look('prank')
        face('hat', 'idle', 'ruffle')
        await wait(1080)
        look('shake')
        face('temper', 'pout', 'fume')
        await wait(890)
        face('shake', 'flail', 'ruffle')
        await hop(beside, 520, 19)
        look('surprise')
        face('frazzled', 'flail', 'blast', cat ? ['谁拿我当猫爬架！', 'I’m not a cat tree!'] : ['小白！我的发型！', 'My hair, Xiaobai!'])
        await wait(1530)
        await run()
        await wash()
      } else if (game === 'nap' || game === 'kiss') {
        if (game === 'kiss') {
          face('nose', 'nose')
          await hop(shoulder, 380, 18)
          look('nuzzle')
          face('kiss', 'giggle', 'snuggle')
          await wait(1690)
          face('tickle', 'sneeze')
        }
        await hop(lap, 380, 12)
        look('nuzzle')
        face('nest', 'giggle', 'snuggle')
        await wait(1290)
        look('sleep')
        face('doze', 'blink', 'snuggle', ['再靠一小会儿。', 'Five more minutes.'])
        await wait(2760)
        await hop(beside, 370, 14)
      } else if (game === 'tag') {
        face('tag', 'tease')
        look('reach')
        await wait(870)
        await run()
        await cuddle('truce')
      } else {
        face('ready', 'reachOut')
        look('prank')
        await wait(690)
        if (game === 'wrestle') {
          await hop(lap)
          look('play')
          face('tussle', 'carry', 'ruffle')
          await wait(1050)
          await hop(beside)
          look('shake')
          face('spun', 'flail', 'blast')
        } else {
          await hop(shoulder)
          look('reach')
          face('splat', 'wink', 'mud')
          await wait(630)
          await hop(beside, 420)
          look('prank')
          face('dirty', 'pout', 'mud', ['证据还在脸上呢。', 'The paw prints give it away.'])
        }
        await wait(1680)
        await wash()
      }
      if (distance(home, beside) > 2) await hop(home, 420, 16)
    }
    void play().catch(error => {
      if (error !== cancelled) console.warn('[canvas:pet] Companion scene interrupted', error)
    }).finally(finish)
    return true
  }
}
