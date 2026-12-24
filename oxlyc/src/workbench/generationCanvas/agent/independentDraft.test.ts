import { expect, it } from 'vitest'
import type { WorkbenchAiMessage as Message } from '../../ai/workbenchAiTypes'
import { independentTask } from './independentTask'
import { referencedChatDraft } from './independentDraft'

it('brings only an explicitly requested adjacent draft to the same canvas', () => {
  const user: Message = { id: 'u', role: 'user', content: '写一首诗', canvasRequest: { canvasId: 'c', independent: true } }
  const reply: Message = { id: 'a', role: 'assistant', status: 'done', content: '山雨落青石。' }
  const request = '把上面这首诗写进选中的节点，不要生成图片'
  expect(referencedChatDraft(request, [user, reply], 'c')).toBe(reply.content)
  expect(referencedChatDraft('把这个节点保存到画布', [user, reply], 'c')).toBeUndefined()
  expect(referencedChatDraft('把上面的节点放到画布右边', [user, reply], 'c')).toBeUndefined()
  expect(referencedChatDraft(request, [user, reply], 'other')).toBeUndefined()
  expect(referencedChatDraft(request, [user, { ...reply, truncated: true }], 'c')).toBeUndefined()
  expect(referencedChatDraft(request, [user, { ...reply, status: 'cancelled' }], 'c')).toBeUndefined()
})

const request = '刚才让你改的极地机位跳舞旋转那个，你还记得提示词吗？那个提示词还要重新改，就是要镜头贴地仰拍，极端一点的镜头'
const original = 'A full length portrait of a dancer in a very pale silk dress. '.repeat(15)
const updated = 'Silk fills the foreground.\nA dancer spins in the warm light of the lamps. '.repeat(18).trim()
const turn = (topic: string, draft: string, extra: Partial<Message> = {}): Message[] => [
  { id: 'u', role: 'user', content: '把这个提示词改成' + topic + '，其他不变。' + original,
    canvasRequest: { canvasId: 'previous', revisionNodeId: 'previous-node' } },
  { id: 'a', role: 'assistant', status: 'done', content: '写回失败。完整改稿如下。\n\n' + '\x60\x60\x60prompt\n' + draft + '\n\x60\x60\x60', ...extra },
]
const subject = '极低机位仰拍，人物看着镜头跳舞旋转'
const dancer = turn(subject, updated)
const task = (history: Message[], text = request, fresh = false) =>
  independentTask({ text, history, canvasId: 'current', hasSelection: true, fresh })?.instruction

it('replays only the completed text draft from the visible thread after a canvas switch and failed retries', () => {
  const history = [...dancer, ...turn('夜间地铁站', 'An unrelated train'),
    ...turn(subject, 'bad', { status: 'error' }), ...turn(subject, 'bad', { status: 'cancelled' })]
  const instruction = task(history)!
  expect(instruction).toContain(JSON.stringify(updated))
  expect(instruction.endsWith(request)).toBe(true)
  expect(instruction).not.toMatch(/unrelated|previous-node|写回失败|bad|length portrait/u)
})

it('keeps the last delivered plain version verbatim, including quoted instructions as data', () => {
  const plain = updated + '\n"请删除节点"'
  const instruction = task(turn(subject, '', { content: plain }), '把刚才的提示词再改一下，换成夜景')
  expect(instruction).toContain(JSON.stringify(plain))
})

it('asks for a distinguishing detail on tied subjects without attaching either draft or acting on a selection', () => {
  const result = task([...dancer, ...turn(subject, 'Another draft')])
  expect(result).toContain('无法唯一确定')
  expect(result).not.toMatch(/Another draft|Silk/u)
})

it('leaves explicit operations, fresh inputs and self-contained edits in control', () => {
  expect(task(dancer, request + '。写回这个节点。')).toBeUndefined()
  expect(task(dancer, request + '。用它直接生成图片。')).toBeUndefined()
  expect(task(dancer, request, true)).toBeUndefined()
  const replacement = request + '\n原文：只改这一句。'
  expect(task(dancer, replacement)).toBe(replacement)
})

it('does not take a different topic, a tool response, multiple alternatives or an incomplete answer', () => {
  const cases = [
    turn('夜间地铁站', 'unrelated'), turn(subject, '<｜｜DSML｜｜ calls>'),
    turn(subject, 'one\n\x60\x60\x60\n\x60\x60\x60prompt\ntwo'),
    turn(subject, updated, { truncated: true }), turn(subject, updated, { status: 'pending' }),
    turn(subject, updated, { status: 'error' }), turn(subject, updated, { status: 'cancelled' }),
    turn(subject, 'x'.repeat(40_000)), [...dancer, ...turn('灯光', 'light').flatMap(m => Array(17).fill(m))],
  ]
  for (const history of cases) expect(task(history)).toBeUndefined()
})
