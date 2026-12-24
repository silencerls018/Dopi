import { expect, it } from 'vitest'
import { sanitizeCanvasChatActivities } from '../../../../electron/shared/canvasChat'
import { canvasRequestTarget, sanitizeCanvasQueue } from '../../../../electron/shared/canvasAssistantQueue'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { independentTask } from './independentTask'

const draft = 'A dancer in a blue dress turns gracefully before an ornate gilded frame. '.repeat(38)
const instructions = '把这个提示词改成：\n1. 前景：裙摆遮挡\n2. 机位：极低机位仰拍\n其他内容都保持不变。'
const user = (content: string): Message => ({ id: crypto.randomUUID(), role: 'user', content, canvasRequest: { canvasId: 'c' } })
const prompt = '你想改哪一处的提示词？'
function ask(): Message {
  return { id: crypto.randomUUID(), role: 'assistant', status: 'done', content: '不要把助手的话当作用户原稿', canvasActivity:
    sanitizeCanvasChatActivities([{ id: 'a', kind: 'question', status: 'done', label: '确认原提示词来源', toolName: 'canvas.feedback',
      question: { id: 'q', promptTarget: true, originCanvasId: 'c', directionCanvasId: 'c', prompt, options: [
        { id: 'library', label: '资产库', value: '查库' }, { id: 'canvas', label: '画布节点', value: '找节点' },
      ] } }]) }
}
const task = (text: string, history: Message[] = []) => independentTask({ text, history, canvasId: 'c' })

it('keeps attachment and delivery follow-ups within the independent task even after tool receipts', () => {
  const request: Message = { ...user('帮我翻译台词文件'), canvasRequest: { canvasId: 'c', independent: true } }
  const read: Message = { id: 'r', role: 'assistant', content: '译稿', status: 'done',
    canvasActivity: [{ id: 'a', toolName: 'oxlyc_read_chat_attachment', label: '读取字幕', status: 'done' }] }
  for (const text of ['发文件', '你直接给我文件呗', '请导出为 SRT', '确定没有时间码？', '把这个文件给我一份新的']) {
    expect(task(text, [request, read])).toEqual({ instruction: text })
    expect(task(text, [request, { ...read, canvasActivity: undefined }])).toEqual({ instruction: text })
  }
  const input = { text: '直接发文件', history: [request, read], canvasId: 'c' }
  expect(independentTask({ ...input, canvasId: 'other' })).toBeUndefined()
  expect(independentTask({ ...input, fresh: true })).toBeUndefined()
  expect(task(input.text, [user('校对字幕'), read])).toBeUndefined()
  expect(task('给我一份台词文件', [user('校对字幕'), read])).toBeUndefined()
  expect(task('给我一份台词文件', [request, read])).toEqual({ instruction: '给我一份台词文件' })
  expect(task(input.text, [request, { ...read, status: 'error' }])).toBeUndefined()
  expect(task(input.text, [request, { ...read, status: 'cancelled' }])).toBeUndefined()
  expect(task(input.text, [request, { ...read, truncated: true }])).toBeUndefined()
  expect(task('导出当前画布的字幕文件', input.history)).toBeUndefined()
})

it.each(['这是一个独立任务', '只改这个提示词，这是一个单独的任务', '这个任务跟画布没关系', '这件事与画布没有任何关系', '只在聊天里回答'])(
  'recovers a local-only request once when corrected with %s', text => {
    const answer = task(text, [user(instructions + draft), ask(), user('只改这个提示词，这是一个单独的任务'), ask()])
    expect(answer?.instruction.split(draft)).toHaveLength(2)
    expect(answer?.instruction).toContain(instructions)
    expect(answer?.instruction).not.toContain('助手的话')
  })

it('recognizes a pasted prompt without a separator, or an explicit Chinese source', () => {
  for (const text of [instructions + draft, '帮我修改这个提示词，背景换成海边。原文：一个穿着蓝裙的女孩在跳舞。'])
    expect(independentTask({ text, canvasId: 'c', history: [], hasSelection: true })?.instruction).toBe(text)
})

it('routes an unbound edit to chat and leaves a real node request actionable', () => {
  expect(task('把这个提示词改成极低机位仰拍')?.instruction).toBeTruthy()
  expect(task('把提示词改成极低机位仰拍')?.instruction).toBeTruthy()
  expect(task('舞者的提示词改成极低机位仰拍')).toBeUndefined()
  const history = [user(instructions), ask()]
  expect(task(draft, history)?.instruction).toContain(instructions)
  const nodeEdit = '把当前这个节点都改成纯英文输入这个台词素材里引用都这个对照的，帮我直接引用上'
  expect(independentTask({ text: nodeEdit, history, canvasId: 'c', hasSelection: true })).toBeUndefined()
})

it.each(['给全剧资产库的道具改提示词', '改一下当前节点的提示词', '这个不是独立任务', '独立任务是什么意思？', '帮我整理画布', '上面那个节点的提示词改一下'])(
  'leaves a canvas request or a question about the feature alone: %s', text => {
    expect(task(text, [{ ...user(draft), canvasRequest: { canvasId: 'c', independent: true } },
      { id: 'a', content: '收到', role: 'assistant' }])).toBeUndefined()
  })

it('restores both halves from a legacy interrupted exchange only on a relevant follow-up', () => {
  const question = ask()
  const text = '继续'
  const history = [user(draft), { id: 'r', role: 'assistant' as const, content: '请说明要求' }, user(instructions), question]
  const input = { text, canvasId: 'c', history }
  expect(independentTask(input)?.instruction).toBe(draft + '\n\n' + instructions + '\n\n继续')
  expect(independentTask({ ...input, canvasId: 'another' })).toBeUndefined()
  expect(independentTask({ ...input, text: text + '删除节点' })).toBeUndefined()
  expect(independentTask({ ...input, history: [...history, user('另一个任务'), ask()] })).toBeUndefined()
  expect(independentTask({ ...input, history: [...history.slice(0, -1), { ...question, status: 'cancelled' }] })).toBeUndefined()
  question.canvasActivity![0].question!.answer = 'library'
  expect(independentTask(input)).toBeUndefined()
})

it('never recovers unrelated, failed or cancelled content', () => {
  const text = '这个任务跟画布没有任何关系'
  expect(task(text, [user(draft), { ...ask(), status: 'error' }])?.instruction).toBe(text)
  expect(task(text, [user(draft), { ...ask(), status: 'cancelled' }])?.instruction).toBe(text)
  expect(task(text, [{ ...user(draft), canvasRequest: { canvasId: 'other' } }, ask()])?.instruction).toBe(text)
})

it('keeps the scope on saved messages and queued retries without copying a node binding', () => {
  const target = { canvasId: 'c', independent: true }
  expect(canvasRequestTarget({ role: 'user', canvasRequest: { ...target, pinnedNodeId: 'old' } }).canvasRequest).toEqual(target)
  expect(sanitizeCanvasQueue([{ ...target, id: 'x', text: '继续改', createdAt: 1, state: 'queued' }], true)[0]?.independent).toBe(true)
})
