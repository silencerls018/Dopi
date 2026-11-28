import { describe, expect, it } from 'vitest'
import { archivedPromptContentToText, archivedPromptTextToContent } from './archivedPromptEditorContent'

describe('archived prompt editor content', () => {
  it('round-trips headings, blank lines, and literal prompt syntax', () => {
    const prompt = [
      '场景语境 / SCENE CONTEXT',
      '@人物图：保持一致',
      '',
      '正向控制条件 / POSITIVE CONSTRAINTS',
      '不要添加字幕。',
    ].join('\n')

    expect(archivedPromptContentToText(archivedPromptTextToContent(prompt))).toBe(prompt)
  })

  it('keeps markdown-like characters as plain text', () => {
    const prompt = '# 标题\n**不是富文本**\n- 不是列表'
    expect(archivedPromptContentToText(archivedPromptTextToContent(prompt))).toBe(prompt)
  })
})
