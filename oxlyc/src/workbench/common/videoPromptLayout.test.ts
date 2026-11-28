import { describe, expect, it } from 'vitest'
import { normalizeVideoPromptLayout } from './videoPromptLayout'
import { videoTemplatePrompt } from '../../../electron/kanban/videoPromptTemplateFixtures'
import { videoTemplateV2Prompt } from '../../../electron/kanban/videoPromptTemplateV2Fixtures'

describe('video prompt layout', () => {
  it('preserves the preamble and custom nesting around a retired template heading', () => {
    const source = '我的开场说明\n自定义大栏目\n场景语境 / SCENE CONTEXT\n\n正文一\n自定义子栏目\n正文二'
    expect(normalizeVideoPromptLayout(source)).toBe(source)
  })

  it('keeps custom ordering, repeated titles and empty sections intact', () => {
    const source = '质量 / QUALITY\n身份稳定\n\n表演指导 / PERFORMANCE DIRECTION\n先看向门口\n质量 / QUALITY\n另一个镜头\n待填写栏目'
    expect(normalizeVideoPromptLayout(source)).toBe(source)
  })

  it('leaves ordinary prose unchanged', () => {
    expect(normalizeVideoPromptLayout('第一行\n第二行')).toBe('第一行\n第二行')
  })

  it('preserves every section when reopening either complete shot layout', () => {
    for (const prompt of [videoTemplatePrompt(), videoTemplateV2Prompt()]) {
      expect(normalizeVideoPromptLayout(prompt)).toBe(prompt)
      expect(normalizeVideoPromptLayout(prompt.replace(/\n/g, '\r\n'))).toBe(prompt)
    }
  })
})
