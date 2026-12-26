import type { PetFrame } from './petFrames'
import type { PetText } from './petLetters'
import { createShuffleBag } from './petShuffle'

type Step = [pose: PetFrame['pose'], ms: number]
type Take = { steps: Step[]; line: PetText }
type Scene = { setup: [Step[], Step[]]; takes: [Take, Take, Take] }

// Props follow the current pose on the pet's existing clock. A quieter
// opening and a separate outcome give each game six different little arcs.
const scenes = {
  bubbles: {
    setup: [
      [['toyPick', 1600], ['toyCup', 2700], ['toyPick', 1450]],
      [['toyCup', 3000], ['reach', 2000], ['toyPick', 1500]],
    ],
    takes: [
      { steps: [['toyCup', 3200], ['nose', 2600], ['blink', 260], ['giggle', 1600], ['toyLaugh', 2400]],
        line: ['鼻尖也会吹泡泡！', 'My nose can blow bubbles too!'] },
      { steps: [['toyCup', 2800], ['toyWatch', 3100], ['toyCup', 3200], ['reachOut', 1800], ['cheer', 2200]],
        line: ['这颗飞得最高。', 'That one went highest.'] },
      { steps: [['toyCup', 3600], ['inhale', 1400], ['sneeze', 880], ['blink', 220], ['nose', 2600], ['wink', 2000]],
        line: ['啊嚏！跑掉三个。', 'Achoo! Three got away.'] },
    ],
  },
  tower: {
    setup: [
      [['toyCup', 2300], ['land', 2700]],
      [['toyCup', 1500], ['land', 1800], ['toyPick', 2100]],
    ],
    takes: [
      { steps: [['reachOut', 2100], ['reach', 2200], ['toyInnocent', 2300], ['flail', 920], ['toyLaugh', 2800]],
        line: ['我盖的是……斜塔。', 'It’s a leaning tower. On purpose.'] },
      { steps: [['reachOut', 2350], ['pout', 1600], ['reach', 2250], ['think', 2450], ['cheer', 2350]],
        line: ['最上面插一面小旗！', 'A tiny flag on top!'] },
      { steps: [['reachOut', 1950], ['reach', 2000], ['camera', 2450], ['snap', 1200], ['toyInnocent', 2100], ['wink', 2200]],
        line: ['快门比积木快一点。', 'Just snapped it in time.'] },
    ],
  },
  drum: {
    setup: [
      [['brace', 1900], ['reachOut', 3200]],
      [['think', 1800], ['brace', 1500], ['reachOut', 2600]],
    ],
    takes: [
      { steps: [['brace', 1750], ['reachOut', 3800], ['brace', 1800], ['cheer', 1200], ['wink', 2200]],
        line: ['嘘，这是静音演唱会。', 'Shh. It’s a silent concert.'] },
      { steps: [['think', 2100], ['brace', 1700], ['reachOut', 2600], ['toyToe', 2000], ['giggle', 2250]],
        line: ['脚丫也要凑个拍子。', 'My toes wanted a turn, too.'] },
      { steps: [['brace', 1600], ['reachOut', 1850], ['brace', 1200], ['reachOut', 3200], ['nuzzle', 2600]],
        line: ['敲轻点，兔兔睡啦。', 'Softer now. Bunny’s asleep.'] },
    ],
  },
  magic: {
    setup: [
      [['toyCup', 2350], ['nose', 2450]],
      [['toyCup', 1800], ['toyPick', 2100], ['think', 1900]],
    ],
    takes: [
      { steps: [['toyPick', 2250], ['nose', 1950], ['toyHug', 2900], ['giggle', 1450], ['hug', 2750]],
        line: ['兔兔，耳朵藏好呀！', 'Bunny, tuck those ears in!'] },
      { steps: [['hide', 1750], ['toyPick', 1900], ['reachOut', 2600], ['pout', 2100], ['wink', 2200]],
        line: ['咦？兔兔怎么嘎嘎叫？', 'Why is my bunny quacking?'] },
      { steps: [['toyPick', 2500], ['inhale', 1400], ['sneeze', 860], ['bouquet', 2950], ['crown', 2600]],
        line: ['花都开到头上啦。', 'They blossomed on my head!'] },
    ],
  },
  pinwheel: {
    setup: [
      [['reach', 3100], ['inhale', 1600]],
      [['toyPick', 1900], ['reach', 2450], ['inhale', 1650]],
    ],
    takes: [
      { steps: [['reach', 3100], ['spinRight', 460], ['spinBack', 490], ['spinLeft', 460], ['pout', 1750], ['toyPick', 1700], ['reach', 2200]],
        line: ['怎么连我也转起来了？', 'Why am I spinning too?'] },
      { steps: [['reach', 2800], ['reachOut', 2600], ['inhale', 1900], ['reach', 3100], ['giggle', 2050]],
        line: ['风停了就换我吹。', 'No wind? I’ll blow!'] },
      { steps: [['reach', 3200], ['inhale', 1550], ['sneeze', 900], ['toyWatch', 2550], ['pout', 2050]],
        line: ['这个喷嚏有点大。', 'That was quite a sneeze.'] },
    ],
  },
  goldfish: {
    setup: [
      [['think', 2450], ['toyCup', 3300]],
      [['toyCup', 2500], ['nose', 1800], ['toyCup', 1900]],
    ],
    takes: [
      { steps: [['toyPick', 3100], ['toyHug', 2800], ['reachOut', 2000], ['wave', 2300]],
        line: ['小鱼，明天再见呀。', 'See you tomorrow, little fish.'] },
      { steps: [['toyPick', 2900], ['pout', 2100], ['toyCup', 2600], ['toyPick', 2700], ['toyLaugh', 2200]],
        line: ['它把我当水草啦！', 'It thinks I’m seaweed!'] },
      { steps: [['toyPick', 2900], ['pout', 1650], ['camera', 2450], ['snap', 1300], ['giggle', 2400]],
        line: ['照片里的鱼不会溜。', 'A fish in a photo can’t escape.'] },
    ],
  },
  hoop: {
    setup: [
      [['toyPick', 1700], ['toyToe', 2200], ['brace', 1500]],
      [['toyToe', 2100], ['reachOut', 2500], ['brace', 1350]],
    ],
    takes: [
      { steps: [['reachOut', 2700], ['toyToe', 2600], ['toyPick', 2100], ['giggle', 2600]],
        line: ['最后一圈是脚转的。', 'My ankles did the last spin.'] },
      { steps: [['toyToe', 2450], ['reachOut', 2850], ['spinRight', 400], ['spinBack', 450], ['spinLeft', 400], ['brace', 1800], ['cheer', 2150]],
        line: ['转完又回到正面啦。', 'A whole turn and here I am!'] },
      { steps: [['reachOut', 2300], ['toyPick', 1950], ['brace', 1550], ['toyToe', 2900], ['reachOut', 2100], ['wave', 2100]],
        line: ['一边转还能一边招手。', 'Look, I can wave and spin!'] },
    ],
  },
  kite: {
    setup: [
      [['toyPick', 2050], ['toyCup', 2400], ['toyThrow', 1100]],
      [['toyCup', 2300], ['toyWindup', 1700], ['toyThrow', 1150]],
    ],
    takes: [
      { steps: [['toyWatch', 3200], ['reachOut', 2150], ['toyWatch', 2650], ['wave', 2450]],
        line: ['风筝在跟云朵打招呼。', 'My kite is saying hi to the clouds.'] },
      { steps: [['toyWatch', 3100], ['flail', 1250], ['toyPick', 2150], ['toyHug', 2300], ['toyLaugh', 2250]],
        line: ['接住一颗小星星！', 'Caught a little star!'] },
      { steps: [['reachOut', 2700], ['toyWatch', 2300], ['brace', 1850], ['reachOut', 2600], ['cheer', 2200]],
        line: ['再放一点点线。', 'Just a little more string.'] },
    ],
  },
  flowers: {
    setup: [
      [['toyPick', 2600], ['can', 2300]],
      [['toyCup', 1700], ['toyPick', 2400], ['can', 2100]],
    ],
    takes: [
      { steps: [['pour', 2600], ['reach', 2100], ['flower', 2900], ['nose', 1600], ['sneeze', 850], ['giggle', 2100]],
        line: ['是花粉先挠我的。', 'The pollen tickled me first!'] },
      { steps: [['pour', 2700], ['think', 2400], ['reach', 1900], ['bouquet', 2550], ['crown', 2650]],
        line: ['给自己编了个小花冠。', 'I wove a little crown.'] },
      { steps: [['pour', 2150], ['can', 1500], ['pour', 1850], ['reach', 2100], ['camera', 1900], ['snap', 1250], ['wink', 1900]],
        line: ['今天又长高一点点。', 'A smidge taller today.'] },
    ],
  },
  boat: {
    setup: [
      [['examine', 2050], ['toyCup', 2100], ['toyPick', 1650]],
      [['study', 2700], ['toyCup', 2300], ['toyPick', 1250]],
    ],
    takes: [
      { steps: [['inhale', 1650], ['reach', 2300], ['toyWatch', 3050], ['wave', 2700]],
        line: ['开往花圃的小船出发啦。', 'All aboard for the garden!'] },
      { steps: [['reach', 2350], ['inhale', 1550], ['sneeze', 900], ['flail', 1300], ['toyPick', 1750], ['toyHug', 2300]],
        line: ['船长打了个喷嚏。', 'The captain sneezed.'] },
      { steps: [['nose', 1950], ['toyWatch', 3100], ['camera', 2400], ['snap', 1300], ['toyLaugh', 2650]],
        line: ['小船绕了个大圈。', 'My little boat went all the way around.'] },
    ],
  },
} satisfies Record<string, Scene>

export type Pastime = keyof typeof scenes
export const pastimeKinds = Object.keys(scenes) as Pastime[]

// A tap changes the ending of the current round, with the prop still in
// the same hand. Durations allow its existing SVG animation to finish.
const together: Record<Pastime, Take> = {
  bubbles: { steps: [['reach', 2040], ['blink', 280], ['giggle', 1850]],
    line: ['啵！碰到你的手指啦。', 'Pop! Right on your fingertip.'] },
  tower: { steps: [['toyInnocent', 1530], ['reach', 920], ['cheer', 1990]],
    line: ['你扶这边，我插旗！', 'You held it steady! I got the flag!'] },
  drum: { steps: [['brace', 470], ['reachOut', 990], ['brace', 450], ['reachOut', 1900], ['wink', 1900]],
    line: ['你敲一下，我回两下。', 'One beat from you, two from me.'] },
  magic: { steps: [['nose', 940], ['hide', 650], ['reachOut', 1390], ['wink', 1950]],
    line: ['你一点，兔兔就变成鸭鸭了！', 'One tap and my bunny is a duck!'] },
  pinwheel: { steps: [['inhale', 750], ['reach', 1320], ['giggle', 2000]],
    line: ['原来你也偷偷吹了！', 'You blew on it too!'] },
  goldfish: { steps: [['toyPick', 1560], ['toyHug', 1510], ['reachOut', 1300], ['wave', 1900]],
    line: ['它摇尾巴跟你说谢谢呢。', 'That little tail wiggle was for you.'] },
  hoop: { steps: [['brace', 680], ['toyToe', 1200], ['reachOut', 1360], ['cheer', 1880]],
    line: ['你帮我数，我就不会数乱了！', 'I can spin if you count!'] },
  kite: { steps: [['brace', 980], ['reachOut', 1250], ['toyWatch', 1700], ['wave', 1900]],
    line: ['你拉着线，我跟它挥手。', 'You hold the string. I’ll wave!'] },
  flowers: { steps: [['reach', 1910], ['flower', 1300], ['bouquet', 1990]],
    line: ['你碰过的那朵，开得最大。', 'The one you touched grew the biggest.'] },
  boat: { steps: [['inhale', 910], ['reach', 1700], ['wave', 2250]],
    line: ['船长，下一站去你那边！', 'Captain, next stop is your side!'] },
}

function sequence(kind: Pastime, script: Step[], line: PetText, left: boolean, random?: () => number) {
  const beats = script.map(([pose, ms], index): PetFrame & { ms: number } => ({
    pose, ms: random ? Math.round(ms * (.94 + random() * .12)) : ms, left,
    memoryLine: index === script.length - 1 ? line : undefined,
  }))
  return { kind, beats }
}

export function pastimeReply(kind: Pastime, left: boolean) {
  const { steps, line } = together[kind]
  return sequence(kind, steps, line, left)
}

export function pastimeRound(kind: Pastime, round: number, random = Math.random) {
  const { setup, takes } = scenes[kind]
  const { steps, line } = takes[round % takes.length]
  return sequence(kind, [...setup[round % setup.length], ...steps], line, random() < .5, random)
}

export function createPastimes(random = Math.random) {
  const draw = createShuffleBag(pastimeKinds, random)
  return () => pastimeRound(draw(), 0, random)
}
