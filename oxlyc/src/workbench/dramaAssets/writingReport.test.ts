import { expect, it } from 'vitest'
import { parseSingleAssetWriting } from './promptRewrite'
import { cleanSkillWriting } from './writingReport'
import { withoutWritingReport } from '../../../electron/shared/drama/writingReport'
import type { DramaAsset } from './model'

const asset: DramaAsset = {
  id: 'portrait', category: 'character', name: '陈林', canonicalName: '陈林', subject: '陈林', subjectId: 'lin',
  prompt: '', sourcePrompt: '', sourceName: '', variant: '', scope: '', isLead: false, archived: false,
  usages: [], states: [], dependencies: [],
}
const prompt = 'Portrait of a man in a wool coat.'
const negativePrompt = 'No CGI, no watermark.\r\n\r\n- Hands: duplicate fingers\r\n- Face: plastic skin'
const report = ['- 模型路线：自然语言正文。', '- 选型依据：单张底图。', '- 外观与着装：根据剧本设计。',
  '- 文本与负向：无需文字。', '- 字数：正向 2220 字符，负向 379 字符。', '- 未交付项：未提交节点。'].join('\r\n')

it.each(['执行要点', '### **执行要点**：', '【执行要点】'])('剔除带有写词检查项的%s，保留多段负向词和原始回执', heading => {
  const received = [negativePrompt, '', heading, '', report].join('\r\n')
  const reply = ['FINAL PROMPT', prompt, 'NEGATIVE PROMPT', received].join('\r\n')
  expect(parseSingleAssetWriting(reply, asset, true)).toEqual({ asset, prompt: [prompt, 'NEGATIVE PROMPT', negativePrompt].join('\r\n') })
  const writing = { prompt, negativePrompt: received, profile: { mode: 'external', source: 'writer', fingerprint: 'v1' } } as const
  expect(cleanSkillWriting(writing).negativePrompt).toBe(negativePrompt)
  expect(writing.negativePrompt).toBe(received)
  expect(cleanSkillWriting({ ...writing, verbatimPromptFields: true }).negativePrompt).toBe(received)
  expect(cleanSkillWriting({ ...writing, skillNegativePrompt: null }).negativePrompt).toBe(received)
})

it('省略报告标题时只回溯报告条目，保留相邻的带标签负向词', () => {
  expect(withoutWritingReport(negativePrompt + '\r\n' + report)).toBe(negativePrompt)
})

it('执行要点标题不会跨越其他提示词段落截取报告', () => {
  const chinese = '中文：执行要求\r\n执行要点\r\n- 背景：排除杂物'
  const english = 'English: no background clutter'
  const text = [chinese, english, report].join('\r\n')
  expect(withoutWritingReport(text)).toBe(chinese + '\r\n' + english)
})

it('保留画面内文字、写作指令和未附检查项的同名标题', () => {
  for (const text of ['Keep the words “执行要点”.', '执行要点：保留原背景。', '执行要点\n- 眼部：避免失焦\n- 背景：排除杂物']) {
    expect(withoutWritingReport(text)).toBe(text)
    expect(parseSingleAssetWriting(text, asset, true).prompt).toBe(text)
  }
})
