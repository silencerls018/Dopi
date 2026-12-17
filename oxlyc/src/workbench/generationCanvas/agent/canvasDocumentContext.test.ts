import { expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasDocumentContext } from './canvasDocumentContext'

const old = { id: 'doc1', fileName: '旧稿.docx', kind: 'file', status: 'ready', sizeBytes: 1200,
  url: 'oxlyc-local://asset/one/assets/original.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const
const next = { ...old, id: 'doc2', fileName: '新稿.docx', url: 'oxlyc-local://asset/one/assets/new.docx' }
const upload: WorkbenchAiMessage = { role: 'user', id: 'u', content: '拆资产', attachments: [old] }
const answer: WorkbenchAiMessage = { role: 'assistant', id: 'a', content: '已读', canvasActivity: [
  { id: 'read', label: '读文档', toolName: 'oxlyc_read_chat_attachment', status: 'done' },
] }
const history = [upload, answer]
const pasted = '建立资产，不用写提示词：1-1 山谷 外\n人物：小林\n△清晨起雾。'

it('does not implicitly reopen an older script for a pasted script, new subject, or new attachment', () => {
  expect(canvasDocumentContext(history, pasted, [], 'one', 'board')).toEqual({ documents: [], fresh: true })
  expect(canvasDocumentContext(history, '给卫星写三视图', [], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext(history, '拆这份附件', [next], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext(history, '拆旧稿.docx', [{ ...next, fileName: old.fileName }], 'one', 'board').documents).toEqual([])
  const changed = [...history, { ...upload, attachments: undefined, content: pasted }, answer]
  expect(canvasDocumentContext(changed, '继续', [], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext(changed, '回看上一个附件', [], 'one', 'board').documents).toEqual([old])
})

it('continues the relevant document batch and supports an explicit comparison across turns', () => {
  const more = [...history, { ...upload, id: 'u2', attachments: [next] }, answer]
  expect(canvasDocumentContext(more, '继续读', [], 'one', 'board').documents).toEqual([next])
  expect(canvasDocumentContext(history, '将新稿与旧稿.docx对比', [next], 'one', 'board').documents).toEqual([old])
  expect(canvasDocumentContext(history, '拆解：\n台词中提及旧稿.docx', [], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext(history, '打开旧稿.docx', [], 'other', 'board').documents).toEqual([])
  const node = { ...old, source: { projectId: 'one', canvasId: 'other-board', nodeId: 'node' } }
  expect(canvasDocumentContext([{ ...upload, attachments: [node] }], '打开旧稿.docx', [], 'one', 'board').documents).toEqual([])
})

it('keeps the selected script when answering its writing picker but drops it for unrelated pasted text', () => {
  const question = { id: 'q', originCanvasId: 'board', prompt: '选择写词规则', writingSkillPicker: true as const,
    sourceTitle: next.fileName, options: [{ id: 'writer', label: '电影', value: '使用电影写词规则' }] }
  const source = [{ ...upload, attachments: [old, next] }, { ...answer, canvasActivity: [{ ...answer.canvasActivity![0], question }] }]
  const reply = { messageId: 'a', questionId: 'q', optionId: 'writer' }
  expect(canvasDocumentContext(source, '使用电影写词规则', [], 'one', 'board', reply).documents).toEqual([next])
  expect(canvasDocumentContext(source, pasted, [], 'one', 'board')).toEqual({ documents: [], fresh: true })
})
