import { describe, expect, it } from 'vitest'
import {
  CREATION_AI_MODES,
  getCreationAiMode,
  modeAllowsWriteTools,
  extractWorkbenchDocumentText,
  buildCreationAiPrompt,
} from './creationAiModes'

describe('creationAiModes — chatOnly 能力声明驱动写工具门禁', () => {
  it('chatOnly 模式（通用问答）不允许写文档工具', () => {
    const general = getCreationAiMode('general')
    expect(general.chatOnly).toBe(true)
    expect(modeAllowsWriteTools(general)).toBe(false)
  })

  it('创作类模式（写故事/写剧本…）允许写文档工具', () => {
    const story = getCreationAiMode('story')
    expect(story.chatOnly).toBeFalsy()
    expect(modeAllowsWriteTools(story)).toBe(true)
  })

  it('全部模式的写工具门禁 = chatOnly 取反（单一真相源，不另立第二份判定）', () => {
    for (const mode of CREATION_AI_MODES) {
      expect(modeAllowsWriteTools(mode)).toBe(!mode.chatOnly)
    }
  })
})

describe('native crew tasks preserve the request across UI modes', () => {
  it.each(CREATION_AI_MODES)('passes the same creative request in $id', (mode) => {
    const request = '读这场戏，派给剧组，按模板完成提示词并落画布。'
    expect(buildCreationAiPrompt({ mode, userRequest: request, nativeRole: true })).toBe(request)
  })
})

describe('creation document text preserves actual paragraph boundaries', () => {
  const extract = (content: unknown[]) => extractWorkbenchDocumentText({ version: 1, title: '', updatedAt: 0, contentJson: { type: 'doc', content } })
  it('keeps bold speakers and their dialogue on one line', () => {
    expect(extract([{ type: 'paragraph', content: [
      { type: 'text', text: '旁白', marks: [{ type: 'bold' }] },
      { type: 'text', text: '（OV）：奋勇抗敌，浴血奋战——' },
    ] }])).toBe('旁白（OV）：奋勇抗敌，浴血奋战——')
  })
  it('preserves real hard breaks and intentional empty paragraphs', () => {
    expect(extract([
      { type: 'paragraph', content: [{ type: 'text', text: '第一行' }, { type: 'hardBreak' }, { type: 'text', text: '第二行' }] },
      { type: 'paragraph' },
      { type: 'paragraph', content: [{ type: 'text', text: '下一段' }] },
    ])).toBe('第一行\n第二行\n\n下一段')
  })
  it('separates list paragraphs without splitting inline formatting', () => {
    expect(extract([{ type: 'bulletList', content: [
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '人物', marks: [{ type: 'italic' }] }, { type: 'text', text: '：你好。' }] }] },
      { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: '动作' }] }] },
    ] }])).toBe('人物：你好。\n动作')
  })
})
