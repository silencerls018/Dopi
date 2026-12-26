import type { PetElements, PetFrame } from './petFrames'
import type { RompEffect } from './PetRompArt'
import type { PetPoint } from './petPaths'
import type { PuppyFriend } from './puppyBond'
import type { PetPose } from './PetSprite'
import { bubbleOffset, distance, petPanels, type Garden } from './petStage'
import { rompMovement, type Animal } from './petRompPartner'
import { rompGap, rompStage, type RompStage } from './petRompPath'
import './petRomp.css'

type Cast = Pick<PetElements, 'actor' | 'layer' | 'show' | 'puppy' | 'kittenScene'>
type Line = NonNullable<PetFrame['memoryLine']>
export type RompFrame = { animal: Animal; beat: string; effect?: RompEffect }
const greetings = {
  cat: ['peekaboo', 'copycat', 'pollen'],
  dog: ['snapshot', 'twins', 'audition'],
} as const
type Story = 'hat' | 'mess' | 'tag' | 'nap' | 'kiss' | 'wrestle' | typeof greetings[Animal][number]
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

function candidates(layer: HTMLElement, field: Garden, feet: PetPoint, event: PointerEvent | undefined, overNode: boolean): Target[] {
  const { viewport, scale, size } = field
  const targets = []
  for (const animal of ['cat', 'dog'] as const) {
    const element = layer.querySelector<HTMLElement>(animal === 'cat' ? '[data-kitten]' : 'button[data-puppy]')
    if (!element || element.closest('[hidden], [inert], [data-puppy-cage], [data-puppy-chase]')) continue
    const box = element.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) continue
    const center = (box.left + box.width / 2 - viewport.left) / scale
    const bottom = (box.bottom - viewport.top) / scale
    if (!event && Math.hypot(center - feet.x, bottom - feet.y) > rompGap(size) + 180) continue
    targets.push({ animal, element, feet: { x: center, y: bottom }, half: box.width / scale / 2, height: box.height / scale })
  }
  if (!event) return targets.sort((a, b) => distance(a.feet, feet) - distance(b.feet, feet))
  const pointer = { x: (event.clientX - viewport.left) / scale, y: (event.clientY - viewport.top) / scale }
  const hit = nearFriend(pointer, { x: feet.x, y: feet.y - size / 2 }, targets, overNode, size)
  return hit ? [hit] : []
}

// Keep the two repertoires independent. Save the hat prank for a landing
// with headroom, and draw each subsequent game once before reshuffling.
export function rompStories(animal: Animal) {
  let first = true, previous: Story | undefined
  const short: readonly Story[] = greetings[animal]
  const all: Story[] = ['hat', 'nap', 'tag', 'mess', 'kiss', 'wrestle', ...short]
  let rest = [...all]
  return (stage: RompStage, spontaneous = false) => {
    const possible = (s: Story) => spontaneous ? short.includes(s) : (s !== 'hat' || stage.head) && (s !== 'tag' || stage.chase)
    let pool = rest.filter(possible)
    if (!pool.length) {
      if (spontaneous) rest.push(...short)
      else rest = [...all]
      pool = rest.filter(s => s !== previous && possible(s))
    }
    const choice = !spontaneous && first && stage.head ? 'hat' : pool[Math.floor(Math.random() * pool.length)]
    if (choice === 'hat') first = false
    rest.splice(rest.indexOf(choice), 1)
    previous = choice
    return choice
  }
}

export function createPetRomp({ actor, layer, show, puppy, kittenScene }: Cast) {
  const games = { cat: rompStories('cat'), dog: rompStories('dog') }
  let meetAfter = Date.now() + 30000
  return (friend: PuppyFriend, event?: PointerEvent, overNode = false, still = false) => {
    const spontaneous = !event
    if (spontaneous && (Date.now() < meetAfter || still || layer.dataset.lightweight ||
        !friend.available || layer.dataset.holding || layer.dataset.wiring || layer.dataset.offered ||
        layer.parentElement?.querySelector(petPanels))) return false
    const { field } = friend
    function meet() {
      for (const target of candidates(layer, field, friend.feet, event, overNode)) {
        const stage = rompStage(field, friend.feet, target.feet, spontaneous)
        if (!stage) continue
        const partner = target.animal === 'cat' ? kittenScene?.current : puppy?.current
        const handle = partner?.romp(finish, spontaneous)
        if (handle) return { target, stage, handle }
      }
    }
    const meeting = meet()
    if (!meeting) return false
    const { stage, target, handle } = meeting
    const { animal, element } = target
    const cat = animal === 'cat'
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
    const turn = friend.invite(!spontaneous, release)
    if (!turn) { release(); return false }
    meetAfter = Date.now() + 90000
    const duo = turn
    const game = still ? 'nap' : games[animal](stage, spontaneous)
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
    const cue = (beat: string, pose: PetPose, mood: Parameters<typeof look>[0], ms: number, effect?: RompEffect, line?: Line) => {
      look(mood)
      face(beat, pose, effect, line)
      return wait(ms)
    }
    const cuddle = async (beat: string) => {
      await hop(lap, 320, 9)
      await cue(beat, 'giggle', 'nuzzle', 1490, 'snuggle')
      await hop(beside, 340, 12)
    }
    // Short, ground-level games also fit an unplanned meeting. Let a
    // single gesture (the cat stretching or the pup rolling) play through
    // across several of her poses rather than restarting it on each cut.
    const greeting = {
      async peekaboo() {
        await cue('count', 'hide', 'sniff', 840)
        await hop(lap, 390, 10)
        await cue('peek', 'peek', 'watch', 650)
        await cue('hideAgain', 'hide', 'reach', 780)
        await cue('found', 'giggle', 'nuzzle', 1600, 'snuggle', ['好吧，算你先找到我。', 'You found me first!'])
        await hop(beside, 360, 9)
      },
      async copycat() {
        await cue('lesson', 'nose', 'play', 740)
        face('yawn', 'yawn')
        await wait(760)
        face('copy', 'stretch')
        await wait(1600)
        await cue('paws', 'nuzzle', 'prank', 1600, undefined, ['踩奶这步我还没学会。', 'How do you knead like that?'])
      },
      async pollen() {
        await cue('flowers', 'bouquet', 'watch', 760)
        await hop(lap, 380, 15)
        await cue('itch', 'inhale', 'sniff', 830)
        face('achoo', 'sneeze', 'petals')
        await hop(beside, 430, 19)
        await cue('flurry', 'blink', 'surprise', 720, 'petals')
        await cue('crown', 'crown', 'reach', 1560, undefined, ['咦，吹成花环了。', 'Achoo! A flower crown!'])
      },
      async snapshot() {
        await cue('focus', 'camera', 'watch', 850)
        await hop(lap, 360, 16)
        await cue('shutter', 'snap', 'reach', 540, 'flash')
        face('develop', 'print')
        await hop(beside, 360, 10)
        look('sniff')
        await wait(530)
        await cue('pawPrint', 'photoShow', 'prank', 1680, 'print', ['怎么只有一只爪？', 'All I got was a paw!'])
      },
      async twins() {
        await cue('readySet', 'twirl', 'prank', 590)
        look('play')
        for (const pose of ['spinRight', 'spinBack', 'spinLeft', 'twirl'] as const) {
          face('waltz', pose)
          await wait(195)
        }
        face('dizzy', 'dazed')
        await wait(820)
        await cue('encore', 'giggle', 'shake', 1580, 'snuggle', ['你横着转也算呀！', 'Sideways spins count too!'])
      },
      async audition() {
        await cue('action', 'clap', 'watch', 860)
        await cue('pretend', 'think', 'curl', 950)
        await cue('check', 'nose', 'sleep', 760)
        face('surprise', 'flail')
        await hop(lap, 380, 20)
        await cue('takeTwo', 'giggle', 'nuzzle', 1760, 'snuggle', ['喊停之前不许舔导演！', 'No kisses until I yell cut!'])
        await hop(beside, 360, 10)
      },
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
      } else if (game === 'mess' || game === 'wrestle') {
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
      } else await greeting[game]()
      if (distance(home, beside) > 2) await hop(home, 420, 16)
    }
    void play().catch(error => {
      if (error !== cancelled) console.warn('[canvas:pet] Companion scene interrupted', error)
    }).finally(finish)
    return true
  }
}
