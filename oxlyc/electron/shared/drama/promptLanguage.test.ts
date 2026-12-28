import { describe, expect, it } from 'vitest'
import { dramaHeadingLanguage, dramaPromptReadingVersions, inspectDramaPromptText, resolveDramaPromptText } from './promptLanguage'
import { dramaAssetPromptVersions, importDramaMasterTable } from './model'
import { basicPortraitPrompt } from './characterBases'
import { assetReviewPrompt, prepareAssetPrompt } from './assetWriting'

const zh = '夜里的候车室，一盏钨丝灯照亮窗边。'
const en = 'A tungsten lamp lights the window of a waiting room at night.'
describe('built-in portrait framing and prompt languages', () => {
  const english = 'The hunter stands beside a stream at the edge of the dark forest, watching the winter sunlight move over the ground.'
  const chinese = '猎人站在森林边缘的小溪旁，低头看着冬日的阳光从地面上缓缓移动。'
  const lead = '单幅真人电影剧照，画面中只出现一次该角色。'
  const englishLead = 'A single live-action film still. The character appears only once in the frame. '

  it('keeps an English base portrait usable when the writer omitted the language flag', () => {
    const { assets } = importDramaMasterTable({ assets: { 人物资产: [['猎人', '01', english]], 场景资产: [], 道具资产: [] },
      roles: [], rows: [], scene_index: [{ sc: '01', scname: '林地' }] })
    const builtin = { mode: 'builtin' as const, source: 'prompt-skill', fingerprint: '', promptSkillId: '' }
    const { prompt } = prepareAssetPrompt(assetReviewPrompt(assets[0], { prompt: english }), builtin, false, assets)
    const studio = '单人定妆照，画面中只出现一次该角色。纯灰色背景。'
    expect(prompt).toContain('film still. Cinematic drama. "' + english + '"')
    expect(prompt).toMatch(/single-character studio portrait.*solid neutral gray background.*Color palette:.*--ar 9:16 --v 9$/)
    expect(basicPortraitPrompt(prompt)).toBe(prompt)
    const legacy = 'Single-character studio portrait. The character appears only once in the frame. Solid neutral gray background. ' + english
    expect(basicPortraitPrompt(lead + english)).toBe(legacy)
    expect(basicPortraitPrompt(studio + english)).toBe(legacy)
    expect(basicPortraitPrompt('"' + english + '"')).toMatch(/^Single-character studio portrait\./)
    expect(basicPortraitPrompt(lead + 'An actor with a badge reading "商会".')).toMatch(/^Single-character studio portrait\./)
    expect(basicPortraitPrompt(chinese)).toBe(studio + chinese)
    expect(basicPortraitPrompt(english, 'zh')).toBe(studio + english)
    expect(basicPortraitPrompt('纯白色背景。灰眼睛。')).not.toContain('纯灰色背景')
    expect(basicPortraitPrompt('Solid black background. Brown eyes.')).not.toContain('gray background')
    expect(resolveDramaPromptText(prompt, 'zh')).toBe(prompt)
  })

  it('never treats an old framing sentence as a standalone translation or removes original text', () => {
    for (const text of [lead + english, lead + 'English: ' + english, lead + '\r\n' + english,
      '单人正面全身形象照，人物从头到脚完整入画。' + english, englishLead + '\n\n' + chinese + '天色渐暗。']) {
      expect(dramaPromptReadingVersions(inspectDramaPromptText(text))).toEqual({ kind: 'single', text })
      expect(resolveDramaPromptText(text, 'zh')).toBe(text)
      expect(resolveDramaPromptText(text, 'en')).toBe(text)
    }
  })

  it('keeps the original language spans editable and genuinely unclear versions blocked', () => {
    const labelled = lead + '中文：' + chinese + '\nEnglish: ' + english
    expect(inspectDramaPromptText(labelled)).toEqual({ kind: 'pair', zh: chinese, en: english })
    expect(inspectDramaPromptText(lead + chinese + '\nEnglish: ' + english)).toEqual({ kind: 'pair', zh: lead + chinese, en: english })
    for (const text of [lead + chinese + '\n\n' + english, lead + '白色背景。\nA white background.',
      lead + '黑衣猎人。\n' + english, lead + 'English: ' + english + '\nEnglish: Another draft.',
      labelled + '\nEnglish: Another draft.', '单幅真人电影剧照，画面中只有一个人，穿旧风衣。\n' + english]) {
      expect(inspectDramaPromptText(text)).toEqual({ kind: 'ambiguous', text })
      expect(() => resolveDramaPromptText(text, 'en')).toThrow('边界不清')
    }
  })
})

describe('explicit and unmarked drama prompts', () => {
  it.each([
    [zh + ' English: ' + en, zh, en],
    [en + ' Chinese: ' + zh, zh, en],
    ['深夜的候车室。 英文：X', '深夜的候车室。', 'X'],
    ['深夜的候车室\nEnglish: X', '深夜的候车室', 'X'],
    ['雨夜的候车室 English: A waiting room on a rainy night.', '雨夜的候车室', 'A waiting room on a rainy night.'],
    ['A rainy night at the station 中文：雨夜的候车室', '雨夜的候车室', 'A rainy night at the station'],
    ['The waiting room at night. Chinese: 夜', '夜', 'The waiting room at night.'],
    ['X\n中文：夜', '夜', 'X'],
    ['中文：' + zh + ' English: ' + en, zh, en],
    ['### English Prompt\r\n' + en + '\r\n\r\n**中文提示词：** ' + zh, zh, en],
    ['【中文版】' + zh + '\n[EN] ' + en, zh, en],
    ['FINAL PROMPT (English): ' + en + '\n最终提示词（中文）：' + zh, zh, en],
  ])('exposes both independently of order and label presentation', (raw, chinese, english) => {
    expect(inspectDramaPromptText(raw)).toEqual({ kind: 'pair', zh: chinese, en: english })
    expect(resolveDramaPromptText(raw, 'zh')).toBe(chinese)
    expect(resolveDramaPromptText(raw, 'en')).toBe(english)
  })

  it.each([
    'ARRI ALEXA 35，85mm 镜头，ROBIN LANE 穿深色夹克。冷光，--ar 16:9 --style raw',
    '候车室门上贴着“English: EXIT / Chinese: 出口”，地板泛光。',
    'A note reading "English: do not enter. Chinese: 请勿进入" on a glass door.',
    '玻璃上印着 `English: Do not enter. Chinese: 请勿进入`。背景虚化。',
    '角色：LIN。\n```json\n{"English":"Exit","Chinese":"出口"}\n```',
    'English: ' + en,
    '英文：X',
    '拍摄玻璃门，门牌上写着：\n英文：EXIT',
    'A weathered sign reads:\nChinese: 出口',
    '候车室门口的牌子写着 English: Please keep this exit clear at all times.',
    '雨夜的候车室，玻璃上是“English: A waiting room”',
    '玻璃上写着。\nA white background.',
    '红色跑车。\n--ar 16:9 --style raw',
    '人物肖像。\nRobin Lane.',
    '特写一块路牌，牌面文字如下。\n中文：出口\nEnglish: EXIT',
    '中文：' + zh,
    '门灯映在桌面，人物穿着磨白的黑色夹克，手指搭在木凳边。\nBlue coat.',
    'FINAL PROMPT\n' + en + '\nNEGATIVE PROMPT\nblur, artifacts, text overlay',
    '窗外的雨滴沿着玻璃慢慢流下，站台尽头的红色信号灯仍在闪烁。\nNegative Prompt: avoid any blurred text on the sign or artifacts along the edges of the wet glass',
  ])('passes a single prompt through byte for byte', text => {
    expect(inspectDramaPromptText(text)).toEqual({ kind: 'single', text })
    expect(resolveDramaPromptText(text, 'en')).toBe(text)
    expect(resolveDramaPromptText(text, 'zh')).toBe(text)
  })

  it('preserves model parameters, line breaks, and positive/negative sections in each version', () => {
    const body = en + '\n--ar 21:9 --no text'
    const raw = 'FINAL PROMPT (English)\n' + body + '\nNEGATIVE PROMPT (English)\nsoft focus\n' +
      '最终提示词（中文）\n' + zh + '\n负向提示词（中文）\n模糊焦点'
    expect(resolveDramaPromptText(raw, 'en')).toBe('FINAL PROMPT:\n' + body + '\n\nNEGATIVE PROMPT:\nsoft focus')
    expect(resolveDramaPromptText(raw, 'zh')).toBe('最终提示词:\n' + zh + '\n\n负向提示词:\n模糊焦点')
  })

  it('asks for manual labels when full unlabelled language blocks or contradictory labels are present', () => {
    const paragraph = '深夜的候车室里只剩一盏昏黄的灯，旅客坐在窗边，望向远处的站台。'
    const english = 'A lone traveller waits beside the window under a dim light in the station, looking towards the distant platform.'
    for (const text of [paragraph + '\n\n' + english, paragraph + ' ' + english,
      '白色背景。\nA white background.', '红色跑车。 A red sports car.', 'A red sports car.\n红色跑车。',
      '白色背景。\nWhite background.',
      '拍摄雨中的旧路牌。 English: EXIT',
      '画面中有一块旧路牌 English: Passengers must wait behind the yellow line.',
      'FINAL PROMPT (English): A lamp\n负向提示词（中文）：模糊',
      '编辑指令（中文）：去掉台灯\nNEGATIVE PROMPT (English): Blur',
      '中文：' + paragraph + '\n\n' + english, '中文：' + zh + '\nEnglish: ' + en + '\nEnglish: Another version.',
      'FINAL PROMPT (English): ' + en + '\nNEGATIVE PROMPT (English): Noise\n最终提示词（中文）：' + zh]) {
      expect(inspectDramaPromptText(text)).toEqual({ kind: 'ambiguous', text })
      expect(() => resolveDramaPromptText(text, 'en')).toThrow(/中文：.*English:/)
    }
  })

  it('distinguishes language qualifiers from the semantic prompt field', () => {
    expect(dramaHeadingLanguage('**NEGATIVE PROMPT (English):**')).toBe('en')
    expect(dramaHeadingLanguage('### 最终提示词（中文）')).toBe('zh')
    expect(dramaHeadingLanguage('NEGATIVE PROMPT')).toBeUndefined()
    expect(dramaHeadingLanguage('imprint on bottle (English)')).toBeUndefined()
  })

  it('reads complete unlabelled paragraph versions from a reloaded master-table card in either order', () => {
    const chinese = '一盏旧台灯放在木桌正中，磨砂灯罩照亮桌角。墙面保留细小的裂纹，门上的纸片写着“候车室”。'
    const english = 'An old lamp stands in the middle of a wooden desk. Its frosted shade lights the corner; cracks cross the wall behind a door marked “候车室”.'
    for (const raw of [chinese + '\n\n' + english, english + '\r\n \r\n' + chinese]) {
      const { assets } = importDramaMasterTable({ assets: { 人物资产: [], 场景资产: [['候车室', '01', raw]], 道具资产: [] },
        roles: [], rows: [], scene_index: [{ sc: '01', scname: '夜', scenes: ['候车室'] }] })
      const card = JSON.parse(JSON.stringify(assets[0]))
      expect(dramaPromptReadingVersions(dramaAssetPromptVersions(card))).toEqual({ kind: 'pair', zh: chinese, en: english })
      expect(() => resolveDramaPromptText(card.prompt, 'zh')).toThrow('中英文版本边界不清')
      expect(() => resolveDramaPromptText(card.prompt, 'en')).toThrow('中英文版本边界不清')
      expect(card.sourcePrompt).toBe(raw)
    }
    for (const text of [
      chinese + '\n\nKeep the same composition in the second shot. The lamp and the door must remain on the same side of the desk.',
      '木桌放在长廊尽头，脚下是湿漉漉的石板。门牌占据了整个画面的中心。\n\n' + english,
      chinese + '\n\n' + english + '\n\n最后一段补充只适用于英文版。',
    ]) {
      expect(dramaPromptReadingVersions(inspectDramaPromptText(text)).kind).not.toBe('pair')
    }
  })

  it('derives both versions on import, legacy reload and manual edit without rewriting the source', () => {
    const raw = zh + ' English: ' + en
    const result = importDramaMasterTable({ meta: { title: '候车室' }, assets: {
      人物资产: [], 场景资产: [['候车室', '01', raw]], 道具资产: [],
    }, roles: [], rows: [], scene_index: [{ sc: '01', scname: '夜', scenes: ['候车室'] }] })
    const card = JSON.parse(JSON.stringify(result.assets[0]))
    expect(card.prompt).toBe(raw)
    expect(dramaAssetPromptVersions(card)).toEqual({ kind: 'pair', zh, en })
    card.prompt = '雨夜的候车室。'
    expect(dramaAssetPromptVersions(card)).toEqual({ kind: 'single', text: card.prompt })
    expect(card.sourcePrompt).toBe(raw)
  })
})
