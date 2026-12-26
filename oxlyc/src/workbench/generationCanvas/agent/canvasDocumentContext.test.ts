import { expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasDocumentContext } from './canvasDocumentContext'
import { independentTask } from './independentTask'
import { DRAMA_ANALYSIS_TOOL } from '../../../../electron/shared/dramaAnalysisTool'

const old = { id: 'doc1', fileName: '旧稿.docx', kind: 'file', status: 'ready', sizeBytes: 1200,
  url: 'oxlyc-local://asset/one/assets/original.docx', contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' } as const
const next = { ...old, id: 'doc2', fileName: '新稿.docx', url: 'oxlyc-local://asset/one/assets/new.docx' }
const upload: WorkbenchAiMessage = { role: 'user', id: 'u', content: '拆资产', attachments: [old] }
const answer: WorkbenchAiMessage = { role: 'assistant', id: 'a', content: '已读', canvasActivity: [
  { id: 'read', label: '读文档', toolName: 'oxlyc_read_chat_attachment', status: 'done' },
] }
const history = [upload, answer]

it('keeps only a just-confirmed script through chained breakdown choices with a matching task receipt', () => {
  const choose = (id: string, value: string): WorkbenchAiMessage => ({
    role: 'assistant', id, content: '', canvasActivity: [{ id, label: '选择', status: 'done',
      question: { id, originCanvasId: 'board', prompt: '下一步', options: [{ id, label: value, value }] } }],
  })
  const first = '继续新建《示例》全剧拆解（新稿.docx）'
  const second = '重新新建一套资产清单并写新卡提示词'
  const choice = (id: string) => ({ messageId: id, questionId: id, optionId: id })
  const turns: WorkbenchAiMessage[] = [
    { ...upload, attachments: [next, old] }, answer,
    { ...upload, attachments: undefined, content: '人物用正脸' }, choose('q1', first),
    { ...upload, attachments: undefined, content: '关于“下一步”：' + first, canvasChoice: choice('q1') },
    choose('q2', second),
  ]
  const reply = (id = 'q2') => canvasDocumentContext(turns, second, [], 'one', 'board', choice(id)).documents
  expect(reply()).toEqual([])
  const receipt = { id: 'ok', label: '查询', toolName: DRAMA_ANALYSIS_TOOL, status: 'done' as const, dramaTaskId: 'a'.repeat(64) }
  turns.at(-1)!.canvasActivity!.unshift(receipt)
  expect(reply()).toEqual([next])
  expect(reply('q1')).toEqual([])
  expect(canvasDocumentContext(turns, second, [], 'one', 'other', choice('q2')).documents).toEqual([])
  expect(canvasDocumentContext(turns, second, [old], 'one', 'board', choice('q2')).documents).toEqual([])
  turns.at(-1)!.canvasActivity!.unshift({ ...receipt, dramaTaskId: 'b'.repeat(64) })
  expect(reply()).toEqual([])
})

it.each([true, false])('continues an upload through several text-only replies in its original scope (independent=%s)', independent => {
  const file = { ...old, fileName: '台词.srt', contentType: 'application/octet-stream' }
  const canvasRequest = { canvasId: 'board', ...(independent && { independent: true as const }) }
  const turns: WorkbenchAiMessage[] = [{ ...upload, canvasRequest, attachments: [file], content: '校对字幕' }, answer]
  for (const text of ['你直接给我文件呗', '确定没有时间码？', '给我一份台词文件', '直接发文件']) {
    const scope = !!independentTask({ text, history: turns, canvasId: 'board' })
    expect(scope).toBe(independent)
    expect(canvasDocumentContext(turns, text, [], 'one', 'board', undefined, scope).documents).toEqual([file])
    turns.push({ role: 'user', id: text, canvasRequest, content: text }, { ...answer, canvasActivity: undefined })
  }
})

it('reissues only the latest independent document for short file requests without crossing a conversation boundary', () => {
  const file = { ...old, fileName: '稿件.srt', contentType: 'application/octet-stream' }
  const target = { canvasId: 'board', independent: true } as const
  const sent = { ...upload, content: '帮我翻译台词文件', canvasRequest: target, attachments: [file] }
  const turns = [sent, answer]
  const documents = (messages: WorkbenchAiMessage[], text: string) =>
    canvasDocumentContext(messages, text, [], 'one', 'board', undefined, true).documents
  for (const prompt of ['发文件', '直接发文件', '你直接给我文件呗', '给我一份台词文件', '请导出为 SRT', 'send me the file']) {
    expect(documents(turns, prompt)).toEqual([file])
    expect(documents(history, prompt)).toEqual([])
  }
  expect(canvasDocumentContext(turns, '发文件', [], 'one', 'board').documents).toEqual([])
  for (const status of ['error', 'cancelled'] as const)
    expect(documents([sent, { ...answer, status }], '给我一份台词文件')).toEqual([])
  const chase = { ...upload, attachments: undefined, canvasRequest: target, content: '发文件' }
  const plain = { ...answer, canvasActivity: undefined }
  expect(documents([...turns, chase, plain], '确定有时间码吗？')).toEqual([file])
  for (const barrier of [upload, { ...sent, canvasRequest: { canvasId: 'other', independent: true as const } }]) {
    const after = [...turns, barrier, answer, chase, plain]
    expect(documents(after, '发文件')).toEqual([])
    expect(documents(after, '把稿件.srt导出')).toEqual([])
  }
  expect(documents(turns, '写一个无关故事，帮我导出文件')).toEqual([])
  expect(documents(turns, '发文件夹')).toEqual([])
  expect(documents(turns, '正文：台词\n发文件')).toEqual([])
})

it('keeps the latest subtitle available through file delivery and timing follow-ups, including text-only replies', () => {
  const srt = { ...old, id: 'caption', fileName: '台词(1).srt', url: 'oxlyc-local://asset/one/assets/dialog.srt', contentType: 'application/octet-stream' }
  const turns: WorkbenchAiMessage[] = [...history, { ...upload, id: 'captions', canvasRequest: { canvasId: 'board' }, attachments: [srt] }, answer]
  const ask = (content: string) => ({ role: 'user' as const, id: content, content, canvasRequest: { canvasId: 'board' } })
  const textReply = { ...answer, canvasActivity: undefined }
  for (const prompt of [
    '按照原剧本，原剧本里没有的全部去掉，原剧本里有的按原剧本完全对齐。然后把这个文件给我一份新的、优化后的',
    '你直接给我文件呗', '不是有时间码吗', '导出字幕',
  ]) {
    expect(canvasDocumentContext(turns, prompt, [], 'one', 'board')).toEqual({ documents: [srt], fresh: false, implicit: true })
    turns.push(ask(prompt), textReply)
  }
  for (const prompt of ['你直接给我文件呗', '不是有时间码吗', srt.fileName]) {
    expect(canvasDocumentContext(turns, prompt, [], 'one', 'other-board').documents).toEqual([])
    expect(canvasDocumentContext([], prompt, [], 'one', 'board').documents).toEqual([])
  }
  expect(canvasDocumentContext(turns, '没有时间码吗', [next], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext(history, '不是有时间码吗', [], 'one', 'board').documents).toEqual([])
  for (const subject of ['给我生成一张图', '原剧本：新台词\n再来一段', '正文：这个文件是证据。', '这个文件夹在哪里']) {
    const other = [...turns, ask(subject), textReply]
    expect(canvasDocumentContext(other, '你直接给我文件呗', [], 'one', 'board').documents).toEqual([])
  }
})

it('identifies a previous upload inferred from continuation words separately from an explicit file request', () => {
  for (const text of ['请读取创作稿1-1原文', '继续给我写1-1的提示词']) {
    expect(canvasDocumentContext(history, text, [], 'one', 'board')).toMatchObject({ documents: [old], implicit: true })
  }
  for (const text of ['按旧稿.docx写1-1的提示词', '读取上次的剧本1-1原文']) {
    expect(canvasDocumentContext(history, text, [], 'one', 'board')).toEqual({ documents: [old], fresh: false })
  }
})

it('keeps a disconnected DOCX in the transcript without restoring its tool handle from history', () => {
  const wired = { ...old, fromWire: true as const, source: { projectId: 'one', canvasId: 'board', nodeId: 'doc' } }
  const turns = [...history, { ...upload, attachments: [wired] }, answer]
  for (const prompt of ['继续读这份文档', '上一个附件', old.fileName])
    expect(canvasDocumentContext(turns, prompt, [], 'one', 'board').documents).toEqual([])
  expect(canvasDocumentContext([...turns, upload, answer], '继续读这份文档', [], 'one', 'board').documents).toEqual([old])
})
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
