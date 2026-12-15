import type { Aside, Face } from './petCritic'

export const snacks = ['sneak', 'crunch', 'gulp', 'heart'] as const
export type Snack = typeof snacks[number]
export type FreshSnack = 'image' | 'video'
export type GnawBeat = Aside & {
  phase: 'climb' | 'inhale' | 'open' | 'chomp' | 'taste' | 'release'
  rise: number
}

type Line = NonNullable<Aside['line']>
type Four<T> = [T, T, T, T]
type Course = {
  bites: Four<number>
  pace: number
  reactions: Four<Face>
  lines: [...Four<Line>, Line]
}

const menu: Record<Snack, Course> = {
  sneak: {
    bites: [4, 3, 5, 3], pace: 755, reactions: ['caught', 'worried', 'puff', 'worried'],
    lines: [
      ['我就尝一小口。', 'Just one tiny bite.'],
      ['呜……怎么是苦的呀。', 'Oof… why is it bitter?'],
      ['往上啃一点试试。', 'Maybe higher up?'],
      ['这边也苦！', 'Still bitter!'],
      ['抱一下，嘴巴苦。', 'I need a hug. And sugar.'],
    ],
  },
  crunch: {
    bites: [5, 6, 4, 6], pace: 535, reactions: ['inspect', 'smug', 'caught', 'puff'],
    lines: [
      ['这块脆脆的！', 'Ooh, crunchy!'],
      ['咔嚓、咔嚓……', 'Crunch, crunch…'],
      ['我在帮你修圆角。', 'Rounding the corners!'],
      ['嗯？你要直角？', 'You wanted sharp ones?'],
      ['我拿小手捏回去。', 'I’ll pinch them back.'],
    ],
  },
  gulp: {
    bites: [3, 4, 3, 4], pace: 835, reactions: ['wow', 'puff', 'worried', 'caught'],
    lines: [
      ['嗷呜——', 'Chooomp!'],
      ['这口好像有点大。', 'That was a big bite.'],
      ['左脸也能藏一口。', 'One in each cheek.'],
      ['唔，腮帮子满了……', 'My cheeks are full…'],
      ['嗝。你没听见吧？', 'Hic! Did you hear that?'],
    ],
  },
  heart: {
    bites: [4, 4, 4, 4], pace: 710, reactions: ['stars', 'blink', 'inspect', 'laugh'],
    lines: [
      ['这块我来保护！', 'I’ll guard this one!'],
      ['甜的！像草莓牛奶。', 'Strawberry milk!'],
      ['谁也不许偷吃。', 'No sneaking bites.'],
      ['除了我。还有你。', 'Except us two.'],
      ['给你留了颗小心心。', 'Left you a little heart.'],
    ],
  },
}
export const tugLines: Record<Snack, Line> = {
  sneak: ['等、等一下！我还挂着呢！', 'Wait! I’m still hanging on!'],
  crunch: ['咔嚓……饼干开走啦！', 'My cookie’s driving away!'],
  gulp: ['唔唔！让我先咽下去！', 'Mmph! Let me swallow!'],
  heart: ['抓紧啦！一起兜风！', 'Hang on! We’re going for a ride!'],
}
const fresh: Record<FreshSnack, Line> = {
  image: ['新图还热乎，我先尝尝！', 'A warm print! First bite!'],
  video: ['片头让我咬一帧！', 'Just one frame, please!'],
}

// Hold a whole sentence across a flurry of bites. Give her a moment to
// react and change grips between flurries, without restarting the bubble.
export function gnawBeats(snack: Snack, kind?: FreshSnack): GnawBeat[] {
  const { bites, pace, reactions, lines } = menu[snack]
  const beats: GnawBeat[] = [{ phase: 'climb', face: 'peek', rise: 0, ms: 760 }]
  const steps = [0, 5, 12, 4]
  for (const [round, count] of bites.entries()) {
    const line = !round && kind ? fresh[kind] : lines[round]
    const rise = steps[round]
    beats.push({ phase: 'inhale', face: 'peek', rise, line, ms: 205 })
    for (let i = 0; i < count; i++) {
      const ms = pace + [60, -45, -80, 40, 0, -25][i % 6]
      const open = Math.round(ms * .51)
      const wide = i === count - 1 || (snack === 'gulp' && i === 0)
      beats.push(
        { phase: 'open', face: wide ? 'stars' : i % 2 ? 'laugh' : 'wow', rise, line, ms: open },
        { phase: 'chomp', face: i % 2 ? 'puff' : 'blink', rise, line, ms: ms - open },
      )
    }
    beats.push({ phase: 'taste', face: reactions[round], rise, line, ms: 760 })
  }
  beats.push({ phase: 'taste', face: snack === 'sneak' ? 'worried' : 'smug', rise: 0, line: lines[4], ms: 2070 },
    { phase: 'release', face: 'blink', rise: 0, ms: 355 })
  return beats
}
