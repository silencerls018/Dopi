import { expect, it } from 'vitest'
import type { CanvasChatQuestion } from '../../../../electron/shared/canvasChat'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { pendingShotModelQuestion } from './pendingShotModelQuestion'

const old: CanvasChatQuestion = {
  id: 'old', prompt: '给站位图选哪个垫图改图模型？',
  options: [
    ...Array.from({ length: 5 }, (_, index) => ({ id: 'm' + index, label: 'LibTV ' + index,
      value: '站位改图模型：LibTV · M' + index + ' [libtv-live/m' + index + ']' })),
    { id: 'more', label: '更多可用模型', value: '请继续列出站位垫图改图模型，从第 6 项开始。' },
  ],
}
const user = (content: string): WorkbenchAiMessage => ({ id: content, role: 'user', content })
const reply = (content: string): WorkbenchAiMessage => ({ id: content, role: 'assistant', content })
const card = (question: CanvasChatQuestion): WorkbenchAiMessage => ({ id: 'card', role: 'assistant', content: '',
  canvasActivity: [{ id: 'ask', kind: 'question', question, label: '请你选择', toolName: 'canvas.ask_user', status: 'done' }] })

it('recovers the original edit card at the end of a native canvas chat after plain followups', () => {
  const followups = ['你最多显示5个按钮？？', '搞个下来菜单呢？', '我都说了不要显示libtv的你怎么还是先呢显示别的模型']
  const history = [user('请帮我生成人物站位图'), card(old),
    ...followups.flatMap((text, i) => [user(text), reply('助手对列表的解释 ' + i)])]
  expect(pendingShotModelQuestion(history, 'A', true)).toMatchObject({ messageId: 'card', spec: { phase: 'edit' },
    before: ['请帮我生成人物站位图'], after: followups })
  expect(pendingShotModelQuestion([...history, user('站位改图模型：6home · M [sixhome/m]')], 'A', true)).toBeUndefined()
  expect(pendingShotModelQuestion([...history, user('帮我整理画布节点')], 'A', true)).toBeUndefined()
})

it('supports the historic more button but closes a completed or unrelated question', () => {
  const more = user('关于“给站位图选哪个垫图改图模型？”：' + old.options[5].value)
  expect(pendingShotModelQuestion([card({ ...old, answer: 'more' }), more], 'A', true)?.after).toEqual([more.content])
  const plain = { id: 'q2', prompt: '要用什么模型？', options: [{ id: 'yes', label: 'A', value: 'A' }] }
  expect(pendingShotModelQuestion([card(old), card(plain)], 'A', true)).toBeUndefined()
  expect(pendingShotModelQuestion([card({ ...old, answer: 'm3' })], 'A', true)).toBeUndefined()
  const delivery: WorkbenchAiMessage = { ...reply('完成'), canvasActivity: [{ id: 'image', toolName: 'oxlyc_generate', status: 'done', label: '图片已生成' }] }
  expect(pendingShotModelQuestion([card(old), delivery], 'A', true)).toBeUndefined()
  expect(pendingShotModelQuestion([reply('请从这些模型里选'), user('搞个下拉菜单')], 'A', true)).toBeUndefined()
})

it('requires an authenticated canvas for shared Hermes history and respects the explicit canvas on new cards', () => {
  const question: CanvasChatQuestion = { ...old, shotModelPicker: { phase: 'edit', excludeVendors: ['libtv-live'] }, shotModelCanvasId: 'A' }
  expect(pendingShotModelQuestion([card(old)], 'A', false)).toBeUndefined()
  expect(pendingShotModelQuestion([card(question)], 'A', false)?.spec).toEqual(question.shotModelPicker)
  expect(pendingShotModelQuestion([card(question)], 'B', true)).toBeUndefined()
})

it('recovers a shared Hermes chat only on the single canvas in its preceding shot plan and generation receipts', () => {
  const ref = { projectId: 'drama', canvasId: 'canvas-1-1', kind: 'node' as const, id: 'image-1' }
  const shots: WorkbenchAiMessage = { ...reply('站位'), canvasReferences: [ref], canvasActivity: [
    { id: 'plan', kind: 'notice', toolName: 'oxlyc_generate', status: 'done', label: '准备站位图',
      shotBlockingPlan: { canvasId: ref.canvasId, rows: [{ imageId: ref.id, videoTitle: '镜1', mode: 'initial', state: 'available' }] } },
    { id: 'first', toolName: 'oxlyc_generate', status: 'done', label: '完成', targetCanvasId: ref.canvasId,
      blockingForVideoNodeId: 'video-1', references: [ref] },
  ] }
  const more = user('关于“这次站位的垫图改图用哪个模型？”：' + old.options[5].value)
  const choices = [user('没让我选模型？'), reply('请选'),
    user('改图我想用别的让我选一下'), card({ ...old, answer: 'more' }), more, card(old),
    user('不要libtv的'), card(old), user('不要libtv的'), reply('说明'), user('让我选'), card({ ...old, answer: 'more' }),
    more, card(old), user('直接列出来所有'), reply('说明'), user('按钮呢？'), card(old),
    user('你最多显示5个按钮？？'), reply('说明'), user('搞个下来菜单呢？'), reply('说明'),
    user('我都说了不要显示libtv的你怎么还是先呢显示别的模型'), reply('说明')]
  const history = [shots, ...choices]
  expect(pendingShotModelQuestion(history, ref.canvasId, false, 'drama')?.spec).toEqual({ phase: 'edit' })
  expect(pendingShotModelQuestion(history, 'canvas-1-2', false, 'drama')).toBeUndefined()
  expect(pendingShotModelQuestion(history, ref.canvasId, false, 'another-project')).toBeUndefined()
  expect(pendingShotModelQuestion([{ ...shots, canvasReferences: [{ ...ref, canvasId: 'another-canvas' }] }, ...choices], ref.canvasId, false, 'drama')).toBeUndefined()
  expect(pendingShotModelQuestion([shots, user('现在换到另一场生成视频'), ...choices], ref.canvasId, false, 'drama')).toBeUndefined()
  expect(pendingShotModelQuestion([{ ...shots, canvasActivity: undefined }, ...choices], ref.canvasId, false, 'drama')).toBeUndefined()
})
