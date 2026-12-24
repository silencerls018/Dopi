import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { sanitizeCanvasChatActivities, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { applyCanvasChatActivity, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { CanvasAssistantMessage } from './CanvasAssistantMessage'

const scope = { projectId: 'p', canvasId: 'c' }
const message = { id: 'reply', role: 'assistant' as const, content: '', status: 'done' as const }
const fileName = '对白 (2).srt'
const receipt: CanvasChatActivity = { id: 'save', toolName: 'oxlyc_deliver_file', label: '生成文件', status: 'done',
  deliveredFile: { projectId: 'p', fileName, bytes: 64 } }

function render(canvasActivity: CanvasChatActivity[], content = '') {
  return renderToStaticMarkup(<CanvasAssistantMessage {...scope} message={{ ...message, content, canvasActivity }} />)
}

it('preserves file actions after a missing model reply or interrupted turn, even after save and reload', () => {
  const live = applyCanvasChatActivity(message, receipt, scope)
  const stopped = settleCanvasChatActivities(live, 'cancelled')
  const saved = sanitizeCanvasChatActivities(JSON.parse(JSON.stringify(stopped.canvasActivity)))
  for (const content of ['', '已保存字幕。']) {
    const html = render(saved, content)
    expect(html).toContain('打开文件：对白 (2).srt')
    expect(html).toContain('在文件夹中显示：对白 (2).srt')
    expect(html).toContain('title="./exports/画布助手/对白 (2).srt"')
  }
})

it('shows one set of file actions per output even with repeated receipts and Markdown links', () => {
  const html = render([receipt, { ...receipt, id: 'repeat' },
    { ...receipt, id: 'vtt', deliveredFile: { projectId: 'p', fileName: '对白.vtt', bytes: 73 } }],
  '请查看[字幕](<./exports/画布助手/对白 (2).srt>)、[备用](./exports/画布助手/对白.vtt) 和 [原稿](./原稿.md)')
  expect(html.match(/打开文件：/g)).toHaveLength(3)
  expect(html.match(/在文件夹中显示：/g)).toHaveLength(3)
  expect(html).toContain('打开文件：原稿.md')
})

it('never presents foreign, failed or unrelated operations as delivered files', () => {
  const foreign = { ...receipt, deliveredFile: { projectId: 'other', fileName, bytes: 1 } }
  expect(applyCanvasChatActivity(message, foreign, scope)).toBe(message)
  const html = render([foreign, { ...receipt, id: 'error', status: 'error' }, { ...receipt, id: 'other', toolName: 'other' }])
  expect(html).not.toContain('打开文件：')
})
