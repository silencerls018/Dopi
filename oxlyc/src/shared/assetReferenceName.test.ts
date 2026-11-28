import { describe, expect, it } from 'vitest'
import { assetReferenceTagRegex, isAssetReferenceTag, videoAssetReferenceRange } from './assetReferenceName'

describe('共享资产引用名称', () => {
  it.each(['[剧本原文]', '固定文字：保持原文', '剧本原文:内容', '## 分镜', '~~~', '```'])('在下一栏 %s 前截止，只返回素材段的原始偏移', next => {
    const prompt = `原文 @真人\r\n## 【素材引用】\r\n- @角色\r\n${next}\r\n@真人`
    const range = videoAssetReferenceRange(prompt)!
    expect(prompt.slice(range.start, range.end)).toBe('\n- @角色\r\n')
    expect(range.end).toBe(prompt.indexOf(next))
  })

  it('允许素材栏到文末；自由提示词没有素材栏', () => {
    const prompt = '素材引用：\n@人物'
    expect(videoAssetReferenceRange(prompt)).toEqual({ start: prompt.indexOf('\n'), end: prompt.length })
    expect(videoAssetReferenceRange('剧本里写了[素材引用] @人物')).toBeUndefined()
  })

  it('保留实际创作名称，并在说明正文中读到完整标签', () => {
    const tags = ['@东京湾干裂海床｜全景', '@武装市民（车队护送）', '@难民·棱柱贴额', '@EDRA(官方通告)', '@人物/版本_2.1']
    expect(tags.every(isAssetReferenceTag)).toBe(true)
    expect([...tags.map(tag => `- ${tag}：具体素材说明。`).join('\n').matchAll(assetReferenceTagRegex())].map(match => match[0]))
      .toEqual(tags)
  })

  it('不把空白、栏目分隔符、嵌套引用和句末标点纳入资产身份', () => {
    expect(['@', '@人物 名', '@人物：说明', '@人物@其他', '@人物.'].some(isAssetReferenceTag)).toBe(false)
    expect([...'- @人物：说明。'.matchAll(assetReferenceTagRegex())].map(match => match[0])).toEqual(['@人物'])
  })
})
