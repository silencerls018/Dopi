import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { sanitizeCanvasChatActivities, type CanvasChatActivity } from '../../../../electron/shared/canvasChat'
import { applyCanvasChatActivity, settleCanvasChatActivities } from '../agent/canvasChatMessages'
import { recordSavedCanvasFile } from '../agent/canvasPendingFiles'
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

const draft = { ...scope, id: '5a65e35d-b7c5-4a2b-83ed-f0fcde93ad06', fileName: '提示词.md', bytes: 128, expiresAt: Date.now() + 60_000 }
const failed: CanvasChatActivity = { id: 'draft', toolName: 'oxlyc_workspace', label: '导出文件', status: 'error',
  message: '本轮未自动导出。', pendingFile: draft }
const owner = { ...scope, roleId: 'hermes', threadId: 'thread' }
const attempts = [failed, { ...failed, id: 'retry' }]

it('checks one temporary file per ID without turning links or repeated attempts into a successful delivery', () => {
  const canvasActivity = sanitizeCanvasChatActivities(JSON.parse(JSON.stringify(attempts)))
  const html = renderToStaticMarkup(<CanvasAssistantMessage {...owner}
    message={{ ...message, content: '[下载](./exports/画布助手/提示词.md)', canvasActivity }} />)
  expect(html.match(/保存到项目/g)).toHaveLength(1)
  expect(html).toContain('正在检查临时草稿')
  expect(html).not.toContain('打开文件：')
  expect(html).not.toContain('在文件夹中显示：')
  expect(html).not.toContain(draft.id)
})

it('keeps draft controls out of previews, other canvases, invalid receipts and cancelled steps', () => {
  expect(render(attempts)).not.toContain('保存到项目')
  for (const other of [{ ...draft, projectId: 'another' }, { ...draft, canvasId: 'another' }]) {
    expect(applyCanvasChatActivity(message, { ...failed, pendingFile: other }, scope)).toBe(message)
  }
  const canvasActivity: CanvasChatActivity[] = [
    { ...failed, pendingFile: { ...draft, canvasId: 'other' } },
    { ...failed, id: 'foreign', pendingFile: { ...draft, projectId: 'other' } },
    { ...failed, id: 'path', pendingFile: { ...draft, fileName: '../outside.md' } },
    { ...failed, id: 'cancel', status: 'cancelled' },
  ]
  const html = renderToStaticMarkup(<CanvasAssistantMessage {...owner} message={{ ...message, canvasActivity }} />)
  expect(html).not.toContain('保存到项目')
  expect(html).not.toContain('打开文件：')
})

it('persists the saved collision suffix on the matching reply only and survives a reload', () => {
  const source = { ...message, canvasActivity: attempts }
  const other = { ...source, id: 'other' }
  const saved = { fileName: '提示词 (2).md', bytes: draft.bytes }
  const [updated, unchanged] = recordSavedCanvasFile([source, other], message.id, draft, saved)
  expect(unchanged).toBe(other)
  const restored = sanitizeCanvasChatActivities(JSON.parse(JSON.stringify(updated.canvasActivity)))
  expect(restored.filter(row => row.deliveredFile)).toHaveLength(1)
  expect(restored.some(row => row.pendingFile)).toBe(false)
  const html = renderToStaticMarkup(<CanvasAssistantMessage {...owner} message={{ ...message, canvasActivity: restored }} />)
  expect(html.match(/打开文件：提示词 \(2\).md/g)).toHaveLength(1)
  expect(html).toContain('在文件夹中显示：提示词 (2).md')
  expect(html).not.toContain('临时文件草稿')
  expect(recordSavedCanvasFile([updated], message.id, draft, saved)[0]).toBe(updated)
  expect(recordSavedCanvasFile([source], message.id, { ...draft, id: crypto.randomUUID() }, saved)[0]).toBe(source)
  expect(recordSavedCanvasFile([source], message.id, draft, { ...saved, bytes: 0 })[0]).toBe(source)
  expect(recordSavedCanvasFile([source], message.id, draft, { ...saved, fileName: '../其他.md' })[0]).toBe(source)
})
