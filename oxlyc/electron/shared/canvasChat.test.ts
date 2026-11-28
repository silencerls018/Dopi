import { expect, it } from 'vitest'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, sanitizeCanvasChatQuestion } from './canvasChat'

it('retains only bounded identity-backed display references, including same IDs in separate canvases', () => {
  const ref = { kind: 'node', id: 'n', projectId: 'p', canvasId: 'c', label: '角色.png' }
  expect(sanitizeCanvasChatReferences([ref, ref, { ...ref, canvasId: 'other', path: 'secret' }, { ...ref, id: '' }, { ...ref, kind: 'url' }]))
    .toEqual([ref, { ...ref, canvasId: 'other' }])
  expect(sanitizeCanvasChatReferences(null)).toEqual([])
})

it('upserts lifecycle records and removes raw payloads without silently completing running work', () => {
  const activity = { id: 'a', toolName: 'oxlyc_generate', label: '生成素材', status: 'running', startedAt: 10 }
  expect(sanitizeCanvasChatActivities([{ ...activity, raw: { token: 'secret' } }])).toEqual([activity])
  expect(sanitizeCanvasChatActivities([activity, { ...activity, status: 'done', finishedAt: 20, references: [{ id: 'invalid' }] },
    { ...activity, id: 'bad', status: 'success-from-model' }])).toEqual([{ ...activity, status: 'done', finishedAt: 20 }])
})

it('preserves host notices for chat persistence while legacy operations retain their shape', () => {
  const notice = { id: 'cost', kind: 'notice', toolName: 'oxlyc_generate', label: '生成费用提醒', status: 'done',
    message: '可能消耗额度或产生费用，将按本次任务授权继续执行。' }
  expect(sanitizeCanvasChatActivities([notice])).toEqual([notice])
  const { kind: _kind, ...legacy } = notice
  expect(sanitizeCanvasChatActivities([legacy, { ...legacy, id: 'other', kind: 'unsafe' }]))
    .toEqual([legacy, { ...legacy, id: 'other' }])
})

it('persists choice buttons and their selected answer without accepting malformed or unbounded questions', () => {
  const question = { id: 'q', prompt: '你指的是哪个模型？', options: [{ id: 'one', label: 'V8.2', value: 'libtv-live / mj-v8.2' }, { id: 'no', label: '都不是', value: '都不是，我会补充' }], answer: 'one' }
  const event = { id: 'ask', kind: 'question', toolName: 'oxlyc_ask_user', label: '等待你的选择', status: 'done', question }
  expect(sanitizeCanvasChatActivities([event])).toEqual([event])
  expect(sanitizeCanvasChatQuestion({ ...question, options: [question.options[0], question.options[0]] })).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...question, options: Array(7).fill(question.options[0]) })).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...question, answer: 'invented' })?.answer).toBeUndefined()
})
