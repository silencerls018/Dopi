import type { PetText } from './petLetters'
import type { Beat } from './petStories'
import { createShuffleBag } from './petShuffle'

export type PrankLevel = 'small' | 'chain' | 'chaos' | 'late'
export type Prank = 'doodle' | 'domino' | 'cookie' | 'yarn' | 'flip' | 'repair' | 'nap'
export type PrankBeat = Beat & { impact?: boolean; words?: PetText; tears?: boolean }

export type Damage = 'tilt' | 'glass' | 'tear' | 'hang' | 'fall' | 'flip' | 'bite' | 'squash' | 'melt' | 'stack' | 'hide'

const main: Record<Prank, Damage> = {
  domino: 'glass', cookie: 'bite', yarn: 'hang', flip: 'flip', repair: 'glass', doodle: 'tilt', nap: 'fall',
}
const extras: Damage[] = ['squash', 'stack', 'bite', 'hang', 'tilt', 'tear', 'melt', 'flip', 'hide', 'fall', 'glass']

// One impact, then successively more distant cards. Keep the neighbouring
// cards different even on a small board with only two or three pictures.
export function damagePlan(level: PrankLevel, story: Prank, random = Math.random) {
  const first = level === 'small' ? 'tilt' : level === 'chain' ? (story === 'domino' ? 'fall' : main[story]) : main[story]
  const second = first === 'glass' ? 'fall' : level === 'chain' ? 'tilt' : 'glass'
  const opening: Damage[] = level === 'small' ? ['tilt', 'tilt'] :
    [first, second, first === 'hang' ? 'flip' : 'hang', 'tear']
  const remaining = extras.filter(effect => !opening.includes(effect))
  const draw = createShuffleBag(remaining, random)
  const repeat = createShuffleBag(extras, random)
  return (i: number): Damage => opening[i] ?? (i < opening.length + remaining.length ? draw() : repeat())
}

// Check at the next natural break. Missing a milestone never queues a
// backlog, and a returning user always gets a fresh quiet interval.
export function prankClock(now = Date.now) {
  let since = now()
  let last = 0
  return {
    reset() { since = now(); last = 0 },
    due(): PrankLevel | undefined {
      const age = now() - since
      if (age >= 600000 && (last < 600000 || age - last >= 300000)) return 'late'
      if (age >= 300000 && last < 300000) return 'chaos'
      if (age >= 180000 && last < 180000) return 'chain'
      if (age >= 90000 && last < 90000) return 'small'
    },
    played() { last = now() - since },
  }
}

export function prankStories(random = Math.random) {
  const big = createShuffleBag(['domino', 'cookie', 'yarn', 'flip', 'doodle', 'repair'] as const, random)
  const chain = createShuffleBag(['domino', 'yarn', 'flip'] as const, random)
  const late = createShuffleBag(['repair', 'nap'] as const, random)
  let previous: Prank | undefined
  return (level: PrankLevel): Prank => {
    if (level === 'small') return previous = 'doodle'
    const draw = level === 'late' ? late : level === 'chain' ? chain : big
    let next = draw()
    if (previous === next) next = draw()
    return previous = next
  }
}

const beat = (pose: Beat['pose'], ms: number, words?: PetText): PrankBeat => ({ pose, ms, words })
const opening: Record<Prank, PrankBeat[]> = {
  domino: [beat('tease', 520), beat('pout', 580), beat('land', 260)],
  flip: [beat('spinLeft', 310), beat('spinBack', 240), beat('spinRight', 300)],
  doodle: [beat('imagine', 740, ['就添两笔。', 'Just two little strokes.']), beat('draw', 500)],
  cookie: [beat('nose', 400), beat('bite', 380)],
  yarn: [beat('reachOut', 550), beat('brace', 880, ['这根线能拉吗？', 'Can I pull this one?'])],
  repair: [beat('study', 700, ['交给我，包修！', 'I can fix it!']), beat('brace', 450)],
  nap: [beat('yawn', 820), beat('stretch', 610)],
}

const outcomes: Record<Prank, PrankBeat[]> = {
  domino: [beat('blink', 480), beat('pout', 2000, ['最后一张自己倒的！', 'The last one fell all by itself!']), beat('hide', 900)],
  flip: [beat('twirl', 900), beat('dazed', 2000, ['你歪一下头试试。', 'Try tilting your head.'])],
  doodle: [beat('draw', 1100), beat('sketchShow', 1900, ['签名？我画个爪印吧。', 'I signed it with my paw.'])],
  cookie: [beat('chew', 940), beat('giggle', 2200, ['我留了一角给你呀。', 'I saved you a corner!'])],
  yarn: [beat('flail', 560), beat('plop', 720), beat('think', 2050, ['别急，我找找线头。', 'Wait, where’s the end of it?'])],
  repair: [beat('caught', 1500, ['多出来的这块装哪儿？', 'Where does this bit go?']), beat('draw', 1500),
    beat('proud', 1350, ['好啦！', 'All fixed!']), beat('blink', 470),
    { ...beat('flail', 850), tears: true }, { ...beat('pout', 2200, ['呜……再来一卷胶带。', 'One more roll of tape, please.']), tears: true }],
  nap: [beat('land', 620), beat('bunnyNap', 5800, ['倒下的这张，刚好当床。', 'This one makes a good bed.'])],
}

export function prankBeats(story: Prank, kick: boolean): PrankBeat[] {
  const pose = story === 'doodle' ? 'draw' : story === 'cookie' ? 'bite' : kick ? 'flail' : 'reachOut'
  return [...opening[story], { pose, ms: 440, impact: true, effect: story === 'doodle' ? 'petals' : 'stars' }, ...outcomes[story]]
}
