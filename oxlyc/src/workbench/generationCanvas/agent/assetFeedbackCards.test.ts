import { describe, expect, it } from 'vitest'
import { feedbackCardCandidates, hasFeedbackCardSubject } from './assetFeedbackCards'

function card(name: string, category: 'prop' | 'scene' | 'character' = 'prop', aliases: string[] = []) {
  return { id: category + '-' + name, name, canonicalName: name, sourceName: name, category, referenceAliases: aliases, archived: false }
}

const invitation = card('烫金慈善晚宴邀请函', 'prop', ['请柬'])
const views = card('烫金慈善晚宴邀请函（3视图）')
const directory = [
  card('巨型机甲', 'character', ['图', '1']), card('宇宙怪物', 'character'), card('函'), card('1'), card('12'),
  ...Array.from({ length: 34 }, (_, i) => card('背景道具' + i)), invitation, views,
]
const original = '我想把资产库里的邀请函道具改成这个形状。也就是说，你把必要的提示词帮我以图生图的形式填写到下面，用这张图做底图，然后用豆包再给我重新生成一个'
const correction = '邀请函，我说的是邀请函'

describe('formal card target matching', () => {
  it.each([original, correction, '邀请函', '帮我改一下邀请函道具的提示词', '修改资产库里的道具「邀请函」的提示词',
    '把资产库里的邀请函用豆包重新生成一张', '请把资产库里的邀请函道具用这张图做底图再生成一张'])(
    'finds both matching variants anywhere in the library for %s', text => {
      expect(hasFeedbackCardSubject([text])).toBe(true)
      expect(feedbackCardCandidates(directory, [text])).toEqual([invitation, views])
    })

  it('ranks a complete name above a longer variant and keeps explicit IDs stable', () => {
    expect(feedbackCardCandidates(directory, [original, invitation.name])).toEqual([invitation])
    expect(feedbackCardCandidates(directory, ['请修改资产库中烫金慈善晚宴邀请函的提示词'])).toEqual([invitation])
    expect(feedbackCardCandidates(directory, ['烫金慈善晚宴邀请函 (３视图)'])).toEqual([views])
    expect(feedbackCardCandidates(directory, [original, '所指资产卡「' + views.name + '」[' + views.id + ']'])).toEqual([views])
    expect(feedbackCardCandidates(directory, [original, '所指资产卡「' + views.name + '」[已删除]'])).toEqual([])
  })

  it('disambiguates aliases and overlapping categories without silently picking a look', () => {
    const scene = card('邀请函特写', 'scene', ['请柬'])
    const cards = [...directory, scene, { ...invitation, id: 'archived', archived: true }]
    expect(feedbackCardCandidates(cards, ['请柬'])).toEqual([invitation, scene])
    expect(feedbackCardCandidates(cards, ['请柬道具'])).toEqual([invitation])
    expect(feedbackCardCandidates(cards, ['场景：请柬'])).toEqual([scene])
    expect(feedbackCardCandidates(cards, [original, correction])).toEqual([invitation, views])
    expect(feedbackCardCandidates(cards, [original, '我说的是场景邀请函'])).toEqual([scene])
    expect(feedbackCardCandidates(cards, [original, '我说的是巨型机甲'])).toEqual([cards[0]])
  })

  it('does not fall back to a previous card or an unrelated reference when a new target is missing', () => {
    const missing = '请把玄关的资产提示词重写后贴给我'
    expect(hasFeedbackCardSubject([missing])).toBe(true)
    expect(feedbackCardCandidates(directory, [original, missing], views.id)).toEqual([])
    expect(feedbackCardCandidates(directory, ['把资产库里的餐具改成巨型机甲的样子'])).toEqual([])
    expect(feedbackCardCandidates(directory, ['资产库里的邀请函道具改成巨型机甲的样子'])).toEqual([invitation, views])
  })

  it('does not treat incidental single characters, quantities or a generic source choice as card names', () => {
    for (const text of ['函', '1', '12', '重写资产卡提示词', '请用全剧资产库里对应资产卡的原提示词。', '关于“你想改哪一处的提示词？”：请用全剧资产库里对应资产卡的原提示词。']) {
      expect(hasFeedbackCardSubject([text]), text).toBe(false)
      expect(feedbackCardCandidates(directory, [text]), text).toEqual([])
    }
    expect(feedbackCardCandidates(directory, ['用这张图，生成12张'])).toEqual([])
    expect(feedbackCardCandidates(directory, ['贴给我'], invitation.id)).toEqual([invitation])
  })
})
