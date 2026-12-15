import { expect, it } from 'vitest'
import { petArtBrief, petArtInvite, petArtTitle } from './petArtBrief'
import { letters } from './petLetters'
import type { Drawing } from './petPost'

const details = {
  garden: [['金星', 'golden star'], ['淡紫蝴蝶结', 'lilac bow']],
  bunny: [['场记板', 'clapperboard'], ['纸飞机', 'paper plane']],
  sky: [['蓝色尾鳍', 'blue tail'], ['粉芯长耳朵', 'long ears with pink centers']],
  studio: [['蜂蜜色灯光', 'honey light'], ['绿藤', 'green vines']],
  dream: [['木秋千', 'wooden swing'], ['小帆船', 'sailboat']],
  berry: [['三颗红草莓', 'Three ripe strawberries'], ['两杯草莓牛奶', 'two glasses of strawberry milk']],
  lantern: [['橘色星星灯', 'orange star lantern'], ['粉色花朵灯', 'pink flower lantern']],
  seaside: [['珊瑚粉扇贝', 'coral-pink scallop shell'], ['红色小鱼风筝', 'red fish kite']],
  picnic: [['两份胡萝卜三明治', 'two carrot sandwiches'], ['两杯柠檬气泡水', 'two glasses of sparkling lemonade']],
} as const

it.each([false, true])('writes only the chosen scene and dialogue for all drawings (English = %s)', en => {
  const lang = en ? 1 : 0
  const titles = new Set<string>()
  for (const kind of Object.keys(letters) as Drawing['kind'][]) {
    for (const variant of [0, 1] as const) {
      const page = { kind, variant, heart: false }
      const title = petArtTitle(page, en)
      const request = petArtBrief(page, en)
      const selected = letters[kind].answers[variant]
      expect(title.trim()).toBeTruthy()
      expect(petArtInvite(page, en)).toMatch(/[？?]$/)
      expect(petArtInvite(page, en)).not.toBe(petArtInvite({ ...page, variant: variant === 0 ? 1 : 0 }, en))
      titles.add(title)
      expect(request).toContain(details[kind][variant][lang])
      expect(request).not.toContain(details[kind][1 - variant][lang])
      expect(request).toContain(selected.choice[lang])
      expect(request).toContain(selected.reply[lang])
      expect(request).not.toContain(letters[kind].answers[1 - variant].choice[lang])
      expect(request).not.toContain(selected.reply[1 - lang])
      expect(request).toContain(en ? 'Do not call tools' : '不要调用工具')
      expect(request).toContain(en ? 'single plain paragraph' : '只写一段')
      const extra = { ...page, heart: true, projectId: 'private', prompt: 'private notes' }
      expect(petArtBrief(extra, en)).toBe(request)
      expect(petArtTitle(extra, en)).toBe(title)
    }
  }
  expect(titles.size).toBe(Object.keys(details).length * 2)
})
