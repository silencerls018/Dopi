import type { KeepsakeKind } from './PetKeepsakeArt'
import type { PetText } from './petLetters'
import type { Drawing } from './petPost'
import { afterstory } from './petAfterstories'

// Actions, never idle animation ticks or the number of messages sent.
export const moments = ['bunny', 'garden', 'sky', 'studio', 'dream', 'berry'] as const
export type Moment = typeof moments[number]
export type Bond = {
  days: number
  lastMet: string
  lastGift: string
  moments: Moment[]
  sign?: 'wink' | 'bump'
}

export function localDay(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-')
}

export function parseBond(value?: Partial<Bond> | null): Bond {
  const date = (s?: string) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) ? s : ''
  const days = value?.days ?? 0
  return {
    days: Number.isSafeInteger(days) && days > 0 ? days : 0,
    lastMet: date(value?.lastMet), lastGift: date(value?.lastGift),
    ...(value?.sign === 'wink' || value?.sign === 'bump' ? { sign: value.sign } : {}),
    moments: Array.isArray(value?.moments) ? [...new Set(value.moments.filter(m => moments.includes(m)))] : [],
  }
}

export function meet(bond: Bond, today: string, action?: Moment): Bond {
  let next = bond
  if (today > bond.lastMet) next = { ...next, days: next.days + 1, lastMet: today }
  if (action && !bond.moments.includes(action)) next = { ...next, moments: [...next.moments, action] }
  return next
}

export const friendship = [
  { days: 1, title: ['花圃新邻居', 'Garden neighbours'], surprise: ['兔兔提着灯搬进花圃', 'Bunny moves in with a lantern'] },
  { days: 2, title: ['好朋友', 'Friends'], surprise: ['一起去海边，花圃里会有萤火虫', 'Fireflies and a trip to the sea'] },
  { days: 4, title: ['小搭档', 'Partners'], surprise: ['一起去野餐，花圃会亮起小灯', 'A picnic and a garden light'] },
  { days: 7, title: ['知心搭档', 'Kindred spirits'], surprise: null },
] as const
export const bondLevel = (days: number) => days >= 7 ? 3 : days >= 4 ? 2 : days >= 2 ? 1 : 0
const journeys = ['lantern', 'seaside', 'picnic'] as const

// The first picture is a welcome gift. A later one needs a new local day
// AND two different shared experiences. They carry across absences.
export function newGift(pages: Drawing[], bond: Bond, today: string): KeepsakeKind | undefined {
  if (!pages.length) return 'garden'
  if (today <= bond.lastGift || bond.moments.length < 2) return
  const available = journeys.slice(0, bondLevel(bond.days))
  const milestone = available.find(kind => !pages.some(p => p.kind === kind))
  const personal = [...bond.moments].reverse()
  const candidates: KeepsakeKind[] = [...new Set([...personal, ...moments, ...available])]
  return milestone ?? candidates.find(kind => !pages.some(p => p.kind === kind)) ??
    candidates.find(kind => pages.filter(p => p.kind === kind).length < 2)
}

export const activityNames: Record<Moment, PetText> = {
  bunny: ['摸摸头', 'A head pat'], garden: ['回花圃', 'Call her home'], sky: ['拎我散步', 'Carry me'],
  studio: ['一起看作品', 'View a creation'], dream: ['叫醒我', 'Wake me'], berry: ['给画贴心', 'Heart a picture'],
}

export const greetings = {
  wink: { pose: 'wink', line: ['眨一下。嘘，我认出你啦。', 'Wink. Shh, I know it’s you.'] },
  bump: { pose: 'nuzzle', line: ['咚！今天的星星也碰到一起啦。', 'Bonk! Our stars just met again.'] },
} as const

const secret = {
  question: ['兔兔说好朋友要有暗号。下次见面，我们用哪个？', 'Bunny says friends need a secret sign. How should we say hello next time?'],
  choices: [['碰一下额头', 'A forehead bump'], ['悄悄眨眼睛', 'A tiny wink']],
  replies: [['咚。你听见了吗？脑袋里的星星碰到一起了。', 'Bonk! Hear that? The stars in our heads just touched.'],
    ['糟糕，两只眼睛一起闭上了。再来一次！', 'Oops, both eyes closed. One more try!']],
} as const

const chats = [
  {
    question: ['我偷偷多缝了一个口袋。猜猜装什么？', 'I sewed on an extra pocket. Guess what goes in it?'],
    choices: [['一颗糖？', 'A sweet?'], ['给兔兔的？', 'For Bunny?']],
    replies: [['嘘，糖在另一个口袋。这个装你掉下来的灵感。', 'Shh, sweets go in the other pocket. This one catches your ideas.'],
      ['被你发现啦。它连耳朵都塞进去了，还以为我找不到。', 'You got it! Even the ears fit. Bunny thinks I can’t see them.']],
  },
  {
    question: ['你去忙的时候，我给小花上了一堂表演课。想看它演什么？', 'I gave Flower an acting class. What should it play?'],
    choices: [['演一阵风', 'A gust of wind'], ['演一棵树', 'A big tree']],
    replies: [['它吹了半天，只有我在摇。等下，我好像演反了。', 'It blew and blew. I was the only one swaying. Did we swap roles?'],
      ['它站得可直啦。刚刚还有一只小瓢虫搬进去了。', 'So tall and still! A tiny ladybird just moved in.']],
  },
  {
    question: ['刚才我趴在画框上，听见里面有声音。你猜是什么？', 'I heard something inside the picture frame. Guess what?'],
    choices: [['海浪在跑步', 'Waves racing'], ['小花在打呼', 'A snoring flower']],
    replies: [['难怪我鞋子里有一粒沙。下次带你一起去。', 'That explains the sand in my shoe! Come with me next time.'],
      ['我去给它盖片叶子。你说话小声一点哦。', 'I’ll tuck it under a leaf. Whisper, okay?']],
  },
  {
    question: ['我想给咱们的花圃挂个门牌。写什么呢？', 'Our garden needs a sign. What should it say?'],
    choices: [['灵感收留所', 'Home for lost ideas'], ['欢迎带零食', 'Snacks welcome']],
    replies: [['刚挂好，就有个小点子在敲门。它说自己还没长大。', 'A little idea is knocking already. It says it’s still growing.'],
      ['兔兔已经排好队了。它手里是半根胡萝卜……现在是四分之一。', 'Bunny is in line with half a carrot… make that a quarter.']],
  },
  {
    question: ['我试着把今天折起来。你猜折成了什么？', 'I tried folding today into something. Guess what?'],
    choices: [['纸飞机', 'A paper plane'], ['小信封', 'A little envelope']],
    replies: [['飞了一圈又回来了。原来今天还舍不得走。', 'It flew in a circle and came back. Today wants to stay a little longer.'],
      ['里面装了句悄悄话。凑近点……今天跟你玩，真开心。', 'There’s a whisper inside. Come closer… I loved playing with you today.']],
  },
  {
    question: ['今天片尾那行小字，我能写上我们俩的名字吗？', 'May I put both our names in the end credits?'],
    choices: [['并排写吧', 'Side by side'], ['别忘了兔兔', 'Bunny too!']],
    replies: [['那中间的空格，刚好够我们牵个手。', 'I’ll leave just enough room in the middle to hold hands.'],
      ['当然啦。它坚持用爪印签名，已经踩了三排了。', 'Of course! Bunny signed with paw prints. Three rows of them.']],
  },
] as const

export function gardenChat(bond: Bond, pages: Drawing[], memory?: Drawing) {
  const level = bondLevel(bond.days)
  const chooseSign = level >= 1 && !bond.sign
  const about = chooseSign ? undefined : memory
  const topic = chooseSign ? secret : about ? afterstory(about) : chats[(Math.max(1, bond.days) - 1 + bond.moments.length) % chats.length]
  const needed = moments.filter(k => !bond.moments.includes(k))
  const complete = pages.length >= (moments.length + journeys.length) * 2
  const hints: PetText = complete ? ['画册装满了，挑一张我们喜欢的再看看吧。', 'Our book is full. Let’s revisit a favourite.']
    : bond.moments.length >= 2 ? ['灵感攒好啦，明天再来拆信吧。', 'Ideas tucked away. Come back for a letter tomorrow.']
    : [`攒两段不同的回忆就能画下一张。试试${activityNames[needed[0]][0]}或${activityNames[needed[1]][0]}？`,
       `Two different memories inspire my next drawing. ${activityNames[needed[0]][1]} or ${activityNames[needed[1]][1].toLowerCase()}?`]
  return { ...topic, hints, complete, chooseSign, about }
}
