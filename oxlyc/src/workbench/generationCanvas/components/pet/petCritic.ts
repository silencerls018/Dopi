import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'

export type Face = 'peek' | 'blink' | 'inspect' | 'wow' | 'smug' | 'laugh' | 'wink' | 'stars' | 'caught' | 'puff' | 'yes' | 'worried'
type Line = readonly [zh: string, en: string]
export type Aside = { face: Face; ms: number; line?: Line; duck?: boolean }
export type Occasion = 'fresh' | 'wander' | 'drop' | 'error' | 'screening'
const say = (face: Face, zh: string, en: string, ms = 2250): Aside => ({ face, ms, line: [zh, en] })
const look = (face: Face, ms: number): Aside => ({ face, ms })
const duck: Aside = { face: 'blink', ms: 435, duck: true }

// Local, deliberately tiny observations. The only media data is a few
// samples from a preview already on screen. No captions, prompts or model calls.
export function paletteHint(pixels: Uint8ClampedArray) {
  let red = 0, green = 0, blue = 0, saturation = 0, n = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] < 170) continue
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2]
    n++
    red += r
    green += g
    blue += b
    saturation += Math.max(r, g, b) - Math.min(r, g, b)
  }
  if (!n) return
  if (saturation < 11 * n) return 'mono'
  if (green > Math.max(red, blue) + n * 12) return 'green'
  if (red > blue + 24 * n && red > green + 10 * n) return 'warm'
  if (blue > red + 18 * n && blue > green + 6 * n) return 'blue'
  if (red + green + blue < 175 * n) return 'dark'
}

const palette = {
  warm: say('stars', '这暖色，像刚烤好的小饼干。', 'Warm as a fresh cookie!'),
  blue: say('stars', '这抹蓝，能借我染根发带吗？', 'Can I borrow that blue for my bow?'),
  green: say('wink', '这片绿，跟我的花圃好搭。', 'That green matches my garden!'),
  mono: say('smug', '黑白片？那腮红我先收起来。', 'Monochrome? I’ll hide my blush.'),
  dark: say('peek', '嘘，这么暗，适合偷偷溜进去。', 'Dark enough to sneak in…'),
}

const pictures = [
  [say('peek', '这张是你生成的吗？', 'Did you make this one?'), say('smug', '还行吧。也就看了七八遍。', 'It’s fine. I only peeked eight times.')],
  [say('inspect', '等一下，我挑个毛病。', 'Let me find a flaw.'), say('puff', '怎么又没给我留位置！', 'Where’s my cameo?!')],
  [say('wow', '咦，这里有张新壁纸。', 'Ooh, new wallpaper.'), say('wink', '我先替花圃预订了。', 'Dibs for my garden!')],
  [say('inspect', '我就看一眼。', 'Just one little look.'), say('stars', '刚才眨眼了，重看。', 'I blinked. One more!')],
  [say('peek', '可以把它夹进我的画本吗？', 'Can I put it in my sketchbook?'), say('laugh', '好啦，我用眼睛收藏了。', 'Saved it in my head!')],
]
const clips = [
  [say('wow', '首映席还有空位吗？', 'Room for one at the premiere?'), say('wink', '我和兔兔挤一个座就好。', 'Bunny and I can share!')],
  [say('peek', '片尾字幕记得加我。', 'Put me in the credits!'), say('smug', '职务？气氛组组长。', 'Chief of morale, of course.')],
  [say('inspect', '这一条，再来一次。', 'One more take!'), say('laugh', '我说的是再放一次啦。', 'I meant play it again.')],
]

export function reactionToNode(node: GenerationCanvasNode, occasion: Occasion,
  turn: number, tint?: ReturnType<typeof paletteHint>): Aside[] {
  const kind = node.result?.type ?? node.kind
  if (occasion === 'error' || node.status === 'error') return [
    say('worried', '这条没跑完呀。', 'This take didn’t finish.'),
    say('wink', '我陪你歇一下，再试。', 'Take a breath. I’m here.'),
  ]
  if (node.status === 'running' || node.status === 'queued') return [
    say('inspect', '还在酝酿……', 'Still cooking…'),
    say('puff', '我没催它，我就瞅瞅。', 'I’m looking, not rushing!'),
  ]
  if (occasion === 'screening') return [
    say('wow', '嘘，开场了！', 'Shh! It’s starting.'),
    say('peek', '我保证不剧透。', 'No spoilers. Promise.'),
  ]
  if (kind === 'text') return turn % 2
    ? [say('peek', '偷偷练一下我的台词……', 'Rehearsing my lines…'), say('caught', '啊？这段是旁白？', 'Wait, that’s narration?')]
    : [say('inspect', '我来念第一句。', 'I’ll read the first line.'), say('wink', '咳咳，先给我个麦。', 'Ahem. Where’s my mic?')]
  if (kind === 'audio') return [
    say('peek', '一、二，三四……', 'One, two, three, four…'),
    say('laugh', '我的脚先听懂了！', 'My feet got it first!'),
  ]
  if (kind === 'scene3d' || kind === 'model3d' || kind === 'panorama') return [
    say('wow', '这里面能住人吗？', 'Is there room in there?'),
    say('wink', '我带花圃一起搬。', 'I’ll bring the garden!'),
  ]
  if (kind === 'whiteboard') return [say('wink', '借我一支笔，画完兔兔就还。', 'Lend me a pen for one bunny?')]
  if (!node.result) return [say('wink', '空镜头！要不先拍我？', 'Empty frame! Can I audition?')]
  if (kind === 'video') {
    if (node.result.durationSeconds && node.result.durationSeconds <= 6 && turn % 2) return [
      say('wow', '只有' + Math.ceil(node.result.durationSeconds) + '秒？', 'Just ' + Math.ceil(node.result.durationSeconds) + ' seconds?'),
      say('puff', '不许眨眼，错过就得重播。', 'Don’t blink or we’ll miss it!'),
    ]
    return clips[turn % clips.length]
  }
  if (tint && turn % 2) return [say('inspect', '让我凑近点……', 'A little closer…'), palette[tint]]
  if (node.result.width && node.result.height && node.result.width > node.result.height * 2 && turn % 3 === 2) {
    return [say('wow', '好宽的画！', 'What a wide shot!'), say('laugh', '从这头看到那头，得小跑。', 'I need to jog to the other side.')]
  }
  return pictures[turn % pictures.length]
}

export function visitBeats(lines: Aside[], reduced: boolean, celebrate = true): Aside[] {
  if (reduced) return [{ ...lines[0], ms: 3100 }]
  return [
    look('peek', 615), look('blink', 125), ...lines.slice(0, 1),
    ...(lines.length > 1 ? [look('blink', 130), ...lines.slice(1)] : []),
    look(celebrate ? 'yes' : 'blink', celebrate ? 1190 : 185), { ...duck, ms: 245 },
  ]
}

export function spottedBeats(patted: boolean): Aside[] {
  return patted
    ? [look('caught', 340), duck, say('puff', '嘘！我的刘海露出来啦？', 'Were my bangs showing?'),
      say('wink', '帮我保密，分你一颗心。', 'Keep my secret? Have a heart!')]
    : [look('caught', 380), duck, say('smug', '谁偷看了？我在扶画框。', 'Peeking? I’m holding the frame!')]
}
