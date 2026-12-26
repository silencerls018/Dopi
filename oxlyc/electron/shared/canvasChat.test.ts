import { expect, it } from 'vitest'
import { sanitizeCanvasChatActivities, sanitizeCanvasChatReferences, sanitizeCanvasChatQuestion, writingSkillReply } from './canvasChat'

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
  const reference = { ...question, referenceNodeId: 'image' }
  expect(sanitizeCanvasChatQuestion(reference)?.referenceNodeId).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...reference, originCanvasId: 'c' })?.referenceNodeId).toBe('image')
  expect(sanitizeCanvasChatQuestion({ ...reference, originCanvasId: 'c', directionCanvasId: 'c' })?.referenceNodeId).toBeUndefined()
})

it('reserves long catalogs for intact host writing choices and keeps legacy cards readable', () => {
  const options = Array.from({ length: 12 }, (_, index) => ({
    id: 'writer-' + index, label: '写词规则 ' + index, value: writingSkillReply('user:' + index),
  }))
  const question = { id: 'q', originCanvasId: 'scene-a', prompt: '选哪套写词规则？', options, answer: 'writer-11' }
  expect(sanitizeCanvasChatQuestion(question)).toBeUndefined()
  const catalog = { ...question, writingSkillPicker: true }
  expect(sanitizeCanvasChatQuestion(catalog)).toEqual(catalog)
  expect(sanitizeCanvasChatQuestion({ ...catalog, originCanvasId: undefined })).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...catalog, options: [{ ...options[0], value: '任意指令' }] })).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...catalog, options: [{ ...options[0], value: writingSkillReply('a'.repeat(510)) }] })).toBeUndefined()
  const legacy = [{ ...options[0], value: '本次全剧资产写词使用 promptSkill="dir:a"（写实）。' }, options[1]]
  expect(sanitizeCanvasChatQuestion({ ...question, options: legacy })?.options).toEqual(legacy)
})

it('persists only writing display metadata on a completed host receipt', () => {
  const question = { id: 'q', originCanvasId: 'scene-a', prompt: '选哪套写词规则？', writingSkillPicker: true,
    sourceTitle: 'D:\\私有目录\\剧本.docx', options: [{
      id: 'writer-0', label: '写实', value: writingSkillReply('dir:skill'), source: '写词目录', description: '  写实\n示例  ',
      fileName: '/private/电影.md', projectDefault: true, raw: 'private',
    }] }
  const event = { id: 'tool', toolName: 'oxlyc_drama_analysis', status: 'done', label: '选择', kind: 'question', question }
  const normalized = sanitizeCanvasChatActivities([event])
  expect(normalized[0].question).toMatchObject({ sourceTitle: '剧本.docx', options: [{
    fileName: '电影.md', description: '写实 示例', source: '写词目录', projectDefault: true,
  }] })
  expect(JSON.stringify(normalized)).not.toMatch(/私有目录|private/)
  expect(sanitizeCanvasChatActivities(normalized)).toEqual(normalized)
  expect(sanitizeCanvasChatActivities([{ ...event, toolName: 'oxlyc_ask_user' }])[0].question).toBeUndefined()
  expect(sanitizeCanvasChatActivities([{ ...event, status: 'error' }])[0].question).toBeUndefined()
  expect(sanitizeCanvasChatQuestion({ ...question, directionCanvasId: 'c' })).toBeUndefined()
})
