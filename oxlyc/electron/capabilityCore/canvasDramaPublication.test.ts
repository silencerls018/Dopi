import { expect, it } from 'vitest'
import { dramaAnalysisTool, DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { canvasActionEffects } from '../shared/canvasRequestIntent'
import { CanvasDramaPublication, checkPublicationChoice } from './canvasDramaPublication'
import { canvasChatReceipt } from './canvasChatReceipts'

const taskId = 'a'.repeat(64), other = 'b'.repeat(64)
const status = { taskId, revision: 4, status: 'analysis', completed: 1, total: 1 }
const publish = { action: 'publish', taskId, revision: status.revision }
const request = '我让你加入资产库里'
const complete = { ...status, mode: 'analysis' }
const collecting = { ...complete, completed: 0, status: 'collecting' }

it('only binds a real start and never publishes another list in the same turn', () => {
  const turn = CanvasDramaPublication.begin('请拆资产，直接加入全剧资产库')
  expect(turn.delivery('status', complete)).toBe(false)
  expect(turn.delivery('submit', complete)).toBe(false)
  expect(turn.delivery('start', collecting)).toBe(false)
  const unrelated = { ...complete, taskId: other }
  expect(() => turn.assertSubmission(other)).toThrow('本轮已确定')
  expect(() => turn.assertSubmission(taskId)).not.toThrow()
  turn.recordStatus(other, unrelated)
  expect(() => turn.authorize(request, { ...publish, taskId: other })).toThrow('另一份')
  expect(turn.delivery('start', unrelated)).toBe(false)
  expect(turn.delivery('submit', unrelated)).toBe(false)
  expect(turn.delivery('submit', { ...complete, revision: 0 })).toBe(false)
  expect(turn.delivery('submit', { ...complete, total: 0, completed: 0 })).toBe(false)
  expect(turn.delivery('submit', complete)).toBe(true)
  turn.delivered()
  expect(turn.delivery('start', unrelated)).toBe(false)
  expect(turn.followup('拆资产')).toBeUndefined()
  const existing = CanvasDramaPublication.begin('拆资产')
  expect(existing.delivery('start', { ...complete, status: 'published' })).toBe(false)
  expect(existing.delivery('start', unrelated)).toBe(false)
})

it('allows a short instruction about the just-checked library only with a fresh matching receipt', () => {
  const check = CanvasDramaPublication.begin('你建立资产库了吗？')
  check.recordStatus(taskId, complete)
  expect(() => check.authorize('你建立资产库了吗？', publish)).toThrow()
  const pending = check.followup('你建立资产库了吗？')
  const message = '建立呀，我问你的原因不就是让你建立吗？'
  expect(CanvasDramaPublication.begin(message).request).toBeUndefined()
  for (const answer of ['建立了吗？', '别建立', '继续', '建立呀，先不要', '建吧，等我确认']) {
    expect(CanvasDramaPublication.begin(answer, pending).request).toBeUndefined()
  }
  const reply = CanvasDramaPublication.begin(message, pending)
  expect(() => reply.authorize(message, publish)).toThrow('status')
  reply.recordStatus(other, { ...complete, taskId: other })
  expect(() => reply.authorize(message, { ...publish, taskId: other })).toThrow('另一份')
  reply.recordStatus(taskId, complete)
  expect(() => reply.authorize(message, publish)).not.toThrow()
  check.recordStatus(other, { ...complete, taskId: other })
  expect(check.followup('你建立资产库了吗？')).toBeUndefined()
})

it('preserves the user-selected source and asks only about unresolved inputs', () => {
  const prompt = '拆资产\nSC01 车站 夜 内\n一辆列车进站。'
  const turn = CanvasDramaPublication.begin(prompt)
  const sources = [{ title: '列车.docx', attachmentId: 'file' }, { title: '聊天剧本', attachmentId: 'chat-script' }]
  turn.rememberSources(sources)
  const pending = turn.followup(prompt)
  expect(CanvasDramaPublication.begin('第二份', pending).request).toMatchObject({ sources, script: expect.stringContaining('列车进站') })
  expect(CanvasDramaPublication.begin('暂时别拆', pending).request).toBeUndefined()
  const options = sources.map((s, index) => ({ id: String(index), label: s.title, value: s.title }))
  expect(() => checkPublicationChoice(prompt, { id: 'q', prompt: '用哪份剧本？', options })).not.toThrow()
  expect(() => checkPublicationChoice(prompt, { id: 'q', prompt: '你要把清单放在哪里？', options: [
    { id: 'lib', label: '全剧资产库', value: '加入全剧资产库' }, { id: 'node', label: '画布节点', value: '建节点' },
  ] })).toThrow('无需再问')
})
const choice = '把拆解的角色/场景/道具在全剧资产库里正式发布为入库资产卡片（当前仅是 analysis 分析草稿）'

it.each([
  request, '正式入库', '把刚才的拆解清单铺在资产库里', '我已经有图了，不用写词直接加入全剧资产库',
  '只加入全剧资产库，不要再铺到画布', '只入库，不生成', '不用写提示词直接加入全剧资产库',
  '提示词留空直接加入资产库',
  '把拆解清单保存到全剧资产库，提示词留空', '保存清单到资产库', '把这13个角色保存到资产库',
  '关于“「加入资产库」你指哪一个？”：' + choice,
])('allows a direct request or an explicit publication choice: %s', message => {
  const turn = new CanvasDramaPublication()
  turn.recordStatus(taskId, status)
  expect(() => turn.authorize(message, publish)).not.toThrow()
})

it.each([
  '拆资产', '只拆清单，不写提示词', '不用写词！我有图', '采纳了，铺上吧', '把分组铺在画布上', '确认',
  '先别加入全剧资产库，等我核对', '暂时不要正式入库', '为什么加入资产库还没有', '看看全剧资产库入库进度',
  '可以加入全剧资产库吗', '已经加入资产库了', '加入资产库还是铺画布', '把入库资产卡铺在画布上', '把加入资产库的内容铺到画布上',
  '帮我把资产加入资产库，先不要执行', '把清单保存到全剧资产库，暂时不要操作', '直接加入资产库，先暂停',
  '把清单放入资产库，算了', '把选中资产卡的提示词保存到资产库', '不要只加入资产库',
  '只要加入资产库，就可以直接用',
  '关于“要把草稿加入全剧资产库吗？”：先只建画布占位节点',
  '关于“你说的『加入资产库』具体指哪个？”：我想先看看',
])('a generic edit grant and correct version cannot authorize publication: %s', message => {
  const turn = new CanvasDramaPublication()
  turn.recordStatus(taskId, status)
  expect(() => turn.authorize(message, publish)).toThrow('本轮未明确')
})

it('requires a specific current receipt, protects explicitly named tasks, and permits only one destination per turn', () => {
  const turn = new CanvasDramaPublication()
  for (const row of [{ tasks: [status] }, { ...status, taskId: other }, { ...status, completed: 0 }, { ...status, status: 'ready' }]) {
    turn.recordStatus(taskId, row)
    expect(() => turn.authorize(request, publish)).toThrow('status')
  }
  turn.recordStatus(taskId, status)
  expect(() => turn.authorize('请将 ' + other + ' 加入资产库', publish)).toThrow('指定')
  turn.authorize(request, publish)
  turn.recordStatus(other, { ...status, taskId: other })
  expect(() => turn.authorize(request, { ...publish, taskId: other })).toThrow('另一份')
})

it('blocks a repeated destination question and requires the visible choice to disclose publication', () => {
  const q = { id: 'where', prompt: '你说的加入资产库具体指哪个？', options: [
    { id: 'library', label: '全剧资产库正式入库', value: choice },
    { id: 'canvas', label: '画布分组节点', value: '只建占位分组' },
  ] }
  expect(() => checkPublicationChoice('铺上吧', q)).not.toThrow()
  expect(() => checkPublicationChoice(request, q)).toThrow('无需再问')
  q.options[0].label = '只看清单'
  expect(() => checkPublicationChoice('铺上吧', q)).toThrow('可见按钮')
})

it('requires a valid revision outside the payload and a verified publish receipt', () => {
  expect(canvasActionEffects(DRAMA_ANALYSIS_METHOD, publish)).toEqual(['edit'])
  expect(canvasActionEffects(DRAMA_ANALYSIS_METHOD, { ...publish, request: { action: 'status' } })).toEqual(['edit'])
  for (const revision of [undefined, 0, -1, 1.2, '4', Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => dramaAnalysisTool.build({ ...publish, revision })).toThrow('revision')
  }
  expect(() => dramaAnalysisTool.build({ ...publish, taskId: 'other' })).toThrow('taskId')
  expect(() => dramaAnalysisTool.build({ ...publish, payload: {} })).toThrow('已保存')
  const scope = { projectId: 'project', canvasId: 'canvas' }
  const result = { ...status, status: 'published', openAction: { type: 'openDramaAssets', projectId: scope.projectId, taskId } }
  expect(canvasChatReceipt(scope, DRAMA_ANALYSIS_METHOD, publish, result).status).toBe('error')
  expect(canvasChatReceipt(scope, DRAMA_ANALYSIS_METHOD, publish, { ...result, taskId: other, added: 1, totalAssets: 1, alreadyPublished: false }).status).toBe('error')
})
