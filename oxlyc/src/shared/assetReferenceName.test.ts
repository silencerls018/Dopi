import { describe, expect, it } from 'vitest'
import { assetReferenceTagRegex, isAssetReferenceTag, upsertPromptAssetReference, videoAssetReferenceRange } from './assetReferenceName'
import { buildDramaCardReference } from '../../electron/shared/drama/cardReference'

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

describe('助手写入资产说明', () => {
  const write = (prompt: string, detail = '冷白光会议室') => upsertPromptAssetReference(prompt, '听证室', detail)

  it('把说明写在对应名称后，保留正文和原换行，重试只更新该行', () => {
    const body = '剧本里的 @听证室 应保留。\r\n保持固定机位。'
    const expected = body + '\r\n\r\n【素材引用】\r\n@听证室 <冷白光会议室>'
    expect(write(body)).toBe(expected)
    expect(write(expected, '<冷白光会议室>')).toBe(expected)
    expect(write(expected, '白墙\n长桌')).toBe(expected.replace('冷白光会议室', '白墙 长桌'))
  })

  it('已有素材栏按加入顺序写入，保留其他项、固定文字和同前缀名称', () => {
    const prompt = '## [素材引用]\r\n- @听证室（夜） <备用>\r\n\r\n[剧本原文]\r\n@听证室 <原文>'
    const updated = write(prompt)
    expect(updated).toBe(prompt.replace('<备用>', '<备用>\r\n@听证室 <冷白光会议室>'))
    expect(upsertPromptAssetReference(updated, 'Alex Finch', '角色')).toBe(updated.replace('<冷白光会议室>', '<冷白光会议室>\r\n@Alex Finch <角色>'))
  })

  it.each(['@听证室', '@听证室 听证室；', '@听证室 <旧说明>', '@听证室 作为本镜场景参考'])('原有素材行 %s 就地补全，保留项目符号', line => {
    expect(write('素材引用：\n- ' + line)).toBe('素材引用：\n- @听证室 <冷白光会议室>')
  })

  it('支持空画布、空素材栏、已写出的独立说明行', () => {
    expect(write('')).toBe('【素材引用】\n@听证室 <冷白光会议室>')
    expect(write('【素材引用】\r\n[剧本原文]\r\n文本')).toBe('【素材引用】\r\n@听证室 <冷白光会议室>\r\n[剧本原文]\r\n文本')
    expect(write('普通提示\n@听证室 <旧说明>')).toBe('普通提示\n\n【素材引用】\n@听证室 <冷白光会议室>')
    expect(write('@听证室\r\n正文里的 @其他 保留。')).toBe('正文里的 @其他 保留。\r\n\r\n【素材引用】\r\n@听证室 <冷白光会议室>')
  })

  it('已带分号的说明就地更新，含空格的其他名称不受影响', () => {
    const old = '【素材引用】\n@听证室 夜景 <关灯>；\n@听证室 <旧说明>；\n@听证室 东厅 作为场景参考'
    expect(write(old)).toBe(old.replace('<旧说明>', '<冷白光会议室>'))
    expect(write(write(old))).toBe(write(old))
  })

  it.each([true, false])('重复写入时保留编辑器选择的卡/文件及其版本，只更新关联说明 %s', card => {
    const url = card ? buildDramaCardReference('p', 'kit:image:chosen', '听证室') : 'oxlyc-local://asset/p/room.png'
    const urls = card ? [] : [url]
    const chip = '@[asset:' + encodeURIComponent(url) + ']'
    const other = '@[asset:' + encodeURIComponent('oxlyc-local://asset/p/other.png') + ']'
    const old = '【素材引用】\n参考图：' + chip + ' 听证室；\n' + other + ' <保留>'
    const updated = upsertPromptAssetReference(old, '听证室', '白墙', urls)
    expect(updated).toBe(old.replace(' 听证室；', ' <白墙>；'))
    expect(upsertPromptAssetReference(updated, '听证室', '白墙', urls)).toBe(updated)
  })
})
