import type { PetPose } from './PetSprite'
import type { PetAccent } from './PetAccents'
import type { PetLine } from './petWords'

export type PeekPhase = 'tuck' | 'eyes' | 'blink' | 'head' | 'duck' | 'found' | 'exit'

export type Beat = {
  pose: PetPose
  ms: number
  effect?: 'hearts' | 'stars' | 'petals'
  accent?: PetAccent
  line?: PetLine
  peek?: PeekPhase
}

function beat(pose: PetPose, ms: number, extras?: Omit<Beat, 'pose' | 'ms'>): Beat {
  return { pose, ms, ...extras }
}

const turning = (pose: PetPose, ms: number) => beat(pose, ms, { accent: 'music' })
const followCircle = (right: boolean) => [
  turning('twirl', 310), turning(right ? 'spinRight' : 'spinLeft', 195), turning('spinBack', 190),
  turning(right ? 'spinLeft' : 'spinRight', 195), turning('twirl', 375),
  beat(right ? 'clap' : 'hug', 720, { effect: right ? 'stars' : 'hearts' }), beat('wink', 1450, { line: 'spin' }),
]
const flight = (pose: PetPose, ms: number) => beat(pose, ms, { accent: 'butterfly' })

// Short, self-contained scenes that fit between rounds of any activity.
export const diversions = {
  butterflyPortrait: [
    flight('reach', 1090), flight('blink', 160), flight('nose', 1420), flight('wave', 830),
    beat('imagine', 670), beat('draw', 1380), beat('sketchShow', 2060, { line: 'artist', effect: 'stars' }),
  ],
  sleepySketch: [
    beat('draw', 1040), beat('yawn', 770), beat('bunnyNap', 3800, { accent: 'dream' }),
    beat('blink', 160), beat('imagine', 920), beat('draw', 1400, { effect: 'hearts' }),
  ],
  flowerWaltz: [
    beat('flower', 1170), turning('twirl', 590), turning('spinLeft', 190), turning('spinBack', 195),
    turning('spinRight', 190), turning('twirl', 420), beat('crown', 2090, { line: 'crown', effect: 'petals' }),
  ],
  missedPhoto: [
    beat('camera', 1100), beat('inhale', 490), beat('sneeze', 390, { accent: 'flash' }),
    beat('blink', 210), beat('print', 1350), beat('giggle', 1950, { line: 'blurryPhoto' }),
  ],
  bunnyEncore: [
    beat('hide', 840), beat('peek', 600), beat('hide', 530), beat('hug', 1390, { accent: 'confetti' }),
    turning('nuzzle', 940), turning('hug', 1760),
  ],
  frozenDance: [
    turning('clap', 640), turning('toyToe', 490), turning('clap', 520), turning('toyToe', 510),
    beat('toyInnocent', 1530), beat('blink', 140), beat('giggle', 1800, { line: 'freeze' }),
  ],
  wish: [
    beat('think', 1020), beat('land', 390), beat('stretch', 900, { effect: 'stars' }),
    beat('toyCup', 1130), beat('blink', 310), beat('heart', 1800, { effect: 'hearts', line: 'wish' }),
  ],
}

// Each beat uses the pet controller's single interruptible timer. Adjacent
// beats sharing an accent retain the same animated object across poses.
export const stories = {
  ...diversions,
  clockwise: followCircle(true),
  counterclockwise: followCircle(false),
  tickle: [
    beat('nose', 375), beat('inhale', 310), beat('sneeze', 410),
    beat('blink', 180), beat('giggle', 1050, { effect: 'stars' }),
  ],
  butterfly: [
    flight('reach', 1050), flight('blink', 135), flight('nose', 1105),
    flight('inhale', 365), flight('sneeze', 415), flight('blink', 430),
    beat('tease', 1960, { line: 'sneeze' }),
  ],
  berry: [
    beat('berry', 820), beat('bite', 465), beat('chew', 510), beat('bite', 330),
    beat('chew', 1380, { line: 'jam' }), beat('heart', 1210, { effect: 'hearts' }),
  ],
  full: [
    beat('chew', 650), beat('hug', 2280, { line: 'full', effect: 'hearts' }),
  ],
  water: [
    beat('can', 700), beat('pour', 2400, { accent: 'sprinkle' }),
    beat('flower', 650), beat('bouquet', 980, { effect: 'petals' }),
    beat('crown', 2080, { line: 'crown', effect: 'stars' }),
  ],
  dance: [
    turning('land', 310), turning('twirl', 440), turning('spinRight', 175),
    turning('spinBack', 168), turning('spinLeft', 168), turning('twirl', 215),
    turning('spinRight', 125), turning('spinBack', 125), turning('spinLeft', 125),
    turning('twirl', 530), turning('land', 240), turning('stretch', 839),
    beat('tease', 1850, { line: 'spin' }),
  ],
  photo: [
    beat('camera', 770), beat('snap', 725, { accent: 'flash' }),
    beat('print', 1050), beat('photoShow', 2130, { line: 'picture', effect: 'stars' }),
  ],
  sketch: [
    beat('imagine', 870), beat('draw', 930), beat('imagine', 410),
    beat('draw', 960), beat('sketchShow', 2350, { line: 'artist', effect: 'stars' }),
  ],
  peek: [
    beat('hide', 790, { peek: 'tuck' }),
    beat('peek', 1120, { peek: 'eyes' }),
    beat('blink', 135, { peek: 'blink' }),
    beat('peek', 1530, { peek: 'head' }),
    beat('hide', 660, { peek: 'duck' }),
    beat('peek', 1080, { peek: 'eyes' }),
    beat('giggle', 1870, { peek: 'found', line: 'hidden', effect: 'petals' }),
    beat('wave', 680, { peek: 'exit' }),
  ],
  window: [
    beat('reach', 640), beat('hide', 520), beat('peek', 1050),
    beat('giggle', 1520, { line: 'outside', effect: 'hearts' }),
  ],
  sky: [
    beat('think', 570), beat('land', 290), beat('stretch', 790, { effect: 'stars' }),
    beat('cheer', 1470, { line: 'ceiling' }),
  ],
  ledge: [
    beat('nose', 780), beat('land', 940), beat('flail', 510),
    beat('pout', 1480, { line: 'below' }),
  ],
  bonk: [
    beat('land', 730), beat('inhale', 380), beat('flail', 1860, { line: 'ouch' }),
    beat('pout', 2010), beat('nuzzle', 1130),
  ],
  tumble: [
    beat('land', 650), beat('blink', 320), beat('pout', 2270, { line: 'wall' }),
    beat('nuzzle', 1020), beat('tease', 830),
  ],
  comfort: [
    beat('nuzzle', 860, { effect: 'hearts' }), beat('hug', 1530, { line: 'better' }),
    beat('giggle', 910, { effect: 'hearts' }),
  ],
  pat: [beat('nuzzle', 990, { effect: 'hearts' }), beat('heart', 1720, { line: 'patter' })],
  highFive: [beat('reachOut', 490), beat('clap', 530, { effect: 'stars' }), beat('cheer', 1340)],
  toeTap: [turning('toyToe', 680), turning('twirl', 650), turning('land', 350), beat('wink', 1080)],
  gift: [
    beat('nuzzle', 540, { effect: 'hearts' }), beat('hide', 550), beat('gift', 2000, { line: 'present' }),
    beat('hug', 1840, { accent: 'confetti' }), beat('heart', 960),
  ],
  bedtime: [
    beat('yawn', 740), beat('hug', 1420, { line: 'snooze' }),
    beat('bunnyNap', 4060, { accent: 'dream' }),
  ],
  wake: [beat('yawn', 560), beat('stretch', 1530, { effect: 'stars', line: 'rise' }), beat('blink', 145)],
  night: [beat('hug', 1650, { line: 'night' }), beat('bunnyNap', 4150, { accent: 'dream' }), beat('yawn', 750)],
  doze: [beat('yawn', 740), beat('hug', 1110), beat('bunnyNap', 5300, { accent: 'dream' }), beat('stretch', 1260)],
  dizzy: [beat('nose', 410), beat('land', 580), beat('think', 1800, { effect: 'stars', line: 'dizzy' })],
  hello: [beat('blink', 150), beat('wave', 1260, { line: 'come' }), beat('wink', 780)],
  wrapped: [beat('clap', 640), beat('cheer', 2010, { line: 'encore', accent: 'confetti' })],
  reply: [beat('reach', 530), beat('wave', 1910, { line: 'reply', effect: 'stars' })],
  waiting: [beat('imagine', 1020), beat('draw', 1100), beat('think', 820)],
  curious: [beat('blink', 110), beat('reach', 970), beat('wink', 700)],
  blink: [beat('blink', 126), beat('idle', 178), beat('blink', 110)],
  shy: [beat('hide', 600), beat('peek', 1160), beat('nuzzle', 1080)],
  rub: [beat('pout', 1290, { line: 'rub' }), beat('giggle', 1480, { effect: 'hearts' })],
}
export type PetStory = keyof typeof stories

// The centre, head, keyboard and stroking gestures retain the familiar pat.
export function tapStory(x: number, y: number) {
  if (y >= .8) return 'toeTap'
  if (y >= .54 && Math.abs(x - .5) >= .16) return 'highFive'
  return 'pat'
}
export type PetTap = ReturnType<typeof tapStory>

// Keep CSS-timed props (especially the butterfly landing on her nose)
// in sync. Only lengthen pauses in the slower, repeating stories.
export function beatDuration(name: PetStory, step: Beat, relaxed: boolean) {
  if (!relaxed || step.ms <= 200 || step.accent || Object.hasOwn(diversions, name)) return step.ms
  return step.ms * (1.45 + Math.random() * .5)
}

// Keep short memories only while this workspace is open. No account, canvas
// data or network access is involved in playing or getting a surprise.
export type PlayMemory = { pats?: number; lastPat?: number; berries?: number; lastBerry?: number; lastPlay?: PetStory }

export function playTogether(action: 'pat' | 'berry', memory: PlayMemory, now: number): PetStory {
  if (action === 'pat') {
    memory.pats = now - (memory.lastPat ?? 0) < 45000 ? (memory.pats ?? 0) + 1 : 1
    memory.lastPat = now
    if (memory.pats >= 3) { memory.pats = 0; return 'gift' }
    return 'pat'
  }
  // Snacks are separated by walks and other vignettes. Remember a snack
  // for ten minutes, but let her recover quickly once she's had enough.
  const appetite = (memory.berries ?? 0) >= 3 ? 45000 : 600000
  memory.berries = now - (memory.lastBerry ?? 0) < appetite ? (memory.berries ?? 0) + 1 : 1
  memory.lastBerry = now
  return memory.berries >= 3 ? 'full' : 'berry'
}

export function idleStory(atHome: boolean, hour: number, last: PetStory | undefined, chance: number): PetStory {
  const choices: PetStory[] = atHome
    ? ['water', 'butterfly', 'photo', 'sketch', 'peek', 'dance']
    : ['sketch', 'photo', 'butterfly', 'peek', 'dance', 'curious']
  choices.push('berry')
  if (hour >= 22 || hour < 6) choices.push('night', 'doze')
  else if (hour < 10) choices.push('wake')
  else if (hour >= 12 && hour < 15) choices.push('doze')
  const next = choices.filter(item => item !== last)
  return next[Math.floor(chance * next.length)]
}

export function stillBeat(story: PetStory) {
  // One readable key pose for explicit requests with reduced motion.
  const beats = stories[story]
  const highlight = beats.find(item => item.line) ?? beats.reduce((a, b) => b.ms >= a.ms ? b : a)
  return beat(highlight.pose, 2200, { line: highlight.line })
}
