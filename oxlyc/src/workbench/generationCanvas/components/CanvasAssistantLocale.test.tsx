import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it } from 'vitest'
import { setUiTextLocale } from '../../../../electron/i18n/uiText'
import { chatText } from '../../../../electron/shared/canvasChatCopy'
import { activityText, attachmentRequestText } from '../agent/canvasActivityText'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

afterEach(() => setUiTextLocale('zh-CN'))

it('keeps file names, card names and original choice values intact when localizing host controls', () => {
  setUiTextLocale('en')
  const question = { id: 'q', directionCanvasId: 'c', promptTarget: true as const, prompt: '你指的是哪张正式资产卡？',
    answer: 'a', options: [{ id: 'a', label: '猎手', value: '所指资产卡「猎手」[a]' }] }
  const html = renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c"
    message={{ id: 'm', role: 'assistant', content: '', status: 'done',
      canvasActivity: [{ id: 'step', toolName: 'canvas.feedback', label: '选择资产卡', kind: 'question', status: 'done', question }] }} />)
  expect(html).toContain('Which asset card do you mean?')
  expect(html).toContain('Asset card “猎手” [a]')
  expect(question.options[0].value).toBe('所指资产卡「猎手」[a]')
  expect(chatText('已保存 {1}', 'Saved {1}', '$&-{2}-猎手.md')).toBe('Saved $&-{2}-猎手.md')
  expect(attachmentRequestText('请查看这些附件。', [{}])).toBe('Please review the attachments.')
  expect(attachmentRequestText('请查看这些附件。')).toBe('请查看这些附件。')
  expect(activityText('正在读取当前画布')).toBe('Reading this canvas')
  expect(activityText('已交稿 4 / 5 段 · 已入库，新增 20 项，全剧资产库共 25 项。')).toBe('Segments submitted: 4 / 5 · Added 20 assets. Library total: 25.')
})

it('displays localized action receipts and retry controls without changing the assistant’s original text', () => {
  const render = () => renderToStaticMarkup(<CanvasAssistantMessage projectId="p" canvasId="c" onRetry={() => {}}
    message={{ id: 'a', createdAt: 1, role: 'assistant', content: '保留原有回复', status: 'error',
      canvasActivity: [{ id: 'step', toolName: 'oxlyc_workspace', label: '处理工作区文件', status: 'error',
        message: '操作未完成，请查看回复或画布中的说明' }] }} />)
  setUiTextLocale('en')
  const english = render()
  for (const label of ['Process workspace files', 'Action incomplete.', 'Resend message', 'Turn incomplete', '保留原有回复']) {
    expect(english).toContain(label)
  }
  expect(english).not.toMatch(/操作未完成|处理工作区文件|重发原消息|本轮未完成/u)
  setUiTextLocale('zh-CN')
  const chinese = render()
  for (const label of ['处理工作区文件', '操作未完成', '重发原消息', '本轮未完成', '保留原有回复']) {
    expect(chinese).toContain(label)
  }
})
