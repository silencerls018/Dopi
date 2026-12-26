import { expect, it } from 'vitest'
import { CANVAS_CHAT_ATTACHMENT_TOOL } from '../../../../electron/shared/canvasAttachments'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { conversationContext, directCanvasHistory } from './directCanvasHistory'
import { directDocumentContext } from './directDocumentContext'

const scope = { canvasId: 'main', directVendorKey: 'vendor' }
const file = (name: string) => ({
  id: name, url: 'oxlyc-local://asset/demo/assets/' + name, fileName: name + '.docx',
  contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  kind: 'file' as const, status: 'ready' as const, sizeBytes: 512,
})
const plan = file('美术方案'), script = file('分场稿')
const upload: Message = { id: 'upload', role: 'user', content: '请查看这些附件。', attachments: [plan, script],
  canvasRequest: { ...scope, independent: true } }
const summary: Message = { id: 'read', role: 'assistant', content: '第二份是剧本。', status: 'done',
  canvasActivity: [{ id: 'read', toolName: CANVAS_CHAT_ATTACHMENT_TOOL, status: 'done', label: '读文档', message: '工具记录' }] }
const start: Message = { id: 'start', role: 'user', content: '现在开始拆资产', canvasRequest: scope }
const ask: Message = { id: 'question', role: 'assistant', status: 'done', content: '选哪一份？',
  canvasActivity: [{ id: 'a', toolName: DRAMA_ANALYSIS_TOOL, label: '拆资产', status: 'done' }] }
const reply: Message = { id: 'reply', role: 'assistant', status: 'done', content: '收到。' }
const read = [upload, summary]
const batch = (history: Message[], text = start.content) =>
  directDocumentContext(conversationContext(history, text, 'vendor'), text, 'demo', 'main', 'vendor')?.documents.map(d => d.fileName)
const names = [plan.fileName, script.fileName]

it('carries one batch from a chat read into a breakdown and through a source choice', () => {
  expect(batch(read)).toEqual(names)
  expect(batch(read, '拆资产，不用写提示词')).toEqual(names)
  expect(batch(read, '这两份文档有什么差别？')).toEqual(names)
  expect(batch(read, '继续读后面的场次')).toEqual(names)
  expect(batch([...read, { ...start, content: '这份剧本有几场？' }, reply])).toEqual(names)
  expect(batch(read, '用第二份拆资产')).toEqual(names)
  expect(batch(read, '用分场稿.docx拆资产')).toEqual([script.fileName])
  const pending = [...read, start, ask]
  for (const text of ['第二份', '2', script.fileName]) expect(batch(pending, text)).toEqual(names)
  for (const text of ['第三份', '不要拆第二份', '换个话题，拆资产', '继续写首诗']) expect(batch(pending, text)).toBeUndefined()
  expect(batch([...read, start, reply], '2')).toBeUndefined()
})

it('recovers the original upload after a failed tool and memory question without including tool internals', () => {
  const failed: Message = { ...ask, content: '没找到项目正文。',
    canvasActivity: [{ ...ask.canvasActivity![0], status: 'error', message: '内部错误' }] }
  const reminder = { ...start, content: '我刚才不是给你剧本了吗？' }
  const history = [...read, start, failed]
  expect(batch(history, reminder.content)).toEqual(names)
  history.push(reminder, reply)
  const question = '你现在能看到的最早的记录是哪条？'
  expect(batch(history, question)).toBeUndefined()
  expect(batch([...history, { ...start, content: question }, reply])).toEqual(names)
  const messages = directCanvasHistory(history, 'main', true, 'vendor')
  expect(messages.map(m => m.content)).toEqual(history.map(m => m.content))
  expect(JSON.stringify(messages)).not.toMatch(/oxlyc|工具记录|内部错误|\.docx/u)
  for (const status of ['cancelled', 'error'] as const) {
    const prior = directCanvasHistory([...read, start, { ...failed, status }], 'main', false, 'vendor')
    expect(prior.map(m => m.content)).toEqual(read.map(m => m.content))
  }
})

it('does not reuse old files for new subjects, pasted text, explicit targets, or a disconnected wire', () => {
  for (const text of ['帮我整理画布', '不要拆资产', '拆资产是什么意思？', '按当前项目剧本拆资产', '把选中节点里的资产拆出来',
    '用粘贴的拆资产', '拆资产\nSC01 夜 内\n另一个故事', '不用刚才的剧本了', '打开全剧资产库']) {
    expect(batch(read, text), text).toBeUndefined()
  }
  for (const content of ['写首诗', '这是新稿\n1-1 海边 外', '用项目剧本拆资产', '换个话题']) {
    expect(batch([...read, { ...start, content }, reply]), content).toBeUndefined()
  }
  for (const item of [
    { ...script, source: { projectId: 'demo', canvasId: 'main', nodeId: 'n' }, fromWire: true as const },
    { ...script, url: 'oxlyc-local://asset/other/assets/file.docx' },
    { ...script, source: { projectId: 'demo', canvasId: 'other', nodeId: 'n' } },
  ]) expect(batch([...read, { ...upload, attachments: [item] }, summary])).toBeUndefined()
  expect(batch([...read, { ...upload, attachments: [script] }, summary])).toEqual([script.fileName])
})

it('never bridges another vendor, canvas, role with missing metadata, or cross-canvas operation', () => {
  for (const canvasRequest of [undefined, { ...scope, canvasId: 'other' }, { ...scope, operationCanvasId: 'other' },
    { ...scope, directVendorKey: 'other' }, { canvasId: 'main' }]) {
    const history = [...read, { ...start, canvasRequest }, reply]
    expect(batch(history)).toBeUndefined()
    expect(directCanvasHistory(history, 'main', false, 'vendor')).toEqual([])
  }
})

