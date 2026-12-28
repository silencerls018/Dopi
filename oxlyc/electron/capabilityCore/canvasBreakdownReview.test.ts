import { expect, it, vi } from 'vitest'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { CANVAS_INTENT_METHOD, type CanvasEffect } from '../shared/canvasRequestIntent'
import type { CanvasChatActivity } from '../shared/canvasChat'
import {
  assertCanvasAssistantAction, beginCanvasAssistantTurn, captureCanvasBreakdown, observeCanvasAssistantCall,
  resolveCanvasRequest, scopedCanvasParams,
} from './canvasAssistantScope'

vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))

const request = '废弃旧任务，重新开一份全剧拆解并写新卡提示词'
const target = '《回家》全剧剧本，新建一份全剧资产拆解任务（旧清单作废不采用），按人物正脸、场景45度俯拍的画面要求写新卡提示词'
const first = 'a'.repeat(64)
const other = 'b'.repeat(64)
const start = { action: 'start', mode: 'full' }
const submit = { action: 'submit', taskId: first }
const collecting = { taskId: first, mode: 'full', status: 'collecting', completed: 0, total: 57 }

function turn(message: string, threadId: string) {
  const scope = { projectId: 'p', canvasId: 'c', threadId, agent: 'dopi' }
  const events: CanvasChatActivity[] = []
  const close = beginCanvasAssistantTurn({ ...scope, message }, activity => events.push(activity))
  const params = (method: string, input: Record<string, unknown>) =>
    scopedCanvasParams(scope, method, { ...input, canvasIntentCheck: true })
  const check = (input: Record<string, unknown>, method = DRAMA_ANALYSIS_METHOD) =>
    assertCanvasAssistantAction(params(method, input), method)
  const invoke = (input: Record<string, unknown>, reply: Record<string, unknown>) =>
    observeCanvasAssistantCall(scope, DRAMA_ANALYSIS_METHOD, params(DRAMA_ANALYSIS_METHOD, input), async () => {
      check(input)
      return reply
    })
  const review = (effects: CanvasEffect[] = ['create'], nodeIds?: string[]) =>
    resolveCanvasRequest(params(CANVAS_INTENT_METHOD, { userQuote: message, target, effects, nodeIds }))
  return { check, invoke, review, close, events, publication: captureCanvasBreakdown(params(DRAMA_ANALYSIS_METHOD, {})).publication }
}

it('uses a reviewed new breakdown for the host-started draft and only that draft across turns', async () => {
  const a = turn(request, 'start')
  try {
    a.review()
    expect(() => a.check({ ...start, rememberPromptSkill: true })).toThrow('不改项目默认')
    await a.invoke({ action: 'status', taskId: other }, { ...collecting, taskId: other })
    expect(() => a.check({ ...submit, taskId: other })).toThrow('只可提交')
    await a.invoke(start, collecting)
    expect(() => a.check(start)).toThrow('不要再次启动')
    expect(() => a.check({ ...submit, taskId: other })).toThrow('只能提交')
    await a.invoke(submit, { ...collecting, completed: 1 })
    expect(a.publication.request).toBeUndefined()
    expect(a.events.some(event => event.question)).toBe(false)
  } finally { a.close() }
  const b = turn('继续', 'start')
  try {
    b.review()
    expect(() => b.check({ ...submit, taskId: other })).toThrow('只能提交')
    await b.invoke(submit, { ...collecting, completed: 57, status: 'ready' })
    expect(b.publication.request).toBeUndefined()
    expect(b.publication.followup('继续')).toBeUndefined()
  } finally { b.close() }
})

it('resumes the exact original creation choice even if the model rechecks as edit, without widening it', async () => {
  const before = turn(request, 'original')
  let reply: string
  try {
    before.review()
    expect(() => before.check({}, 'canvas.setPrompt')).toThrow(expect.objectContaining({
      reason: 'awaiting_user', message: expect.stringMatching(/《回家》.*继续新建内容，还是要另外修改内容？\n.*继续新建内容 \/ 另外修改内容/u),
    }))
    const question = before.events.find(e => e.question)?.question
    if (!question) throw new Error('Expected an app-owned continuation choice')
    const original = question.options.find(option => option.id === 'original')!
    expect(original.label).toBe('继续新建内容')
    reply = '关于“' + question.prompt + '”：' + original.value
  } finally { before.close() }
  const after = turn(reply, 'original')
  try {
    expect(after.review(['edit'])).toMatchObject({ effects: ['create'] })
    await after.invoke(start, collecting)
    expect(() => after.check(submit)).not.toThrow()
    for (const method of ['canvas.setPrompt', 'canvas.deleteNodes', 'generate', 'drama.rewritePrompts'])
      expect(() => after.check(submit, method)).toThrow()
    expect(() => after.check({ action: 'publish', taskId: first, revision: 1 })).toThrow()
    expect(after.events.some(e => e.question)).toBe(false)
  } finally { after.close() }
})

it.each(['请新建一张图片节点', '关于“要新建全剧资产拆解吗？”：新建图像节点', '不要新建全剧资产拆解，我只想看进度',
  '举例说新建全剧资产拆解', '请新建全剧资产清单说明文档', '请新建一段关于新建全剧资产拆解的宣传文案'])(
  'does not take the assistant-supplied target as permission for %s', message => {
    const lease = turn(message, message)
    try {
      lease.review()
      expect(() => lease.check(start)).toThrow()
    } finally { lease.close() }
  },
)

it('can re-review a previously clicked new-list answer without inferring permissions from the question', async () => {
  const name = '《回家》全剧剧本（《回家》-Title.docx）全剧资产拆解：新建一套全剧资产清单及新卡提示词，人物卡正脸、场景卡45度'
  const lease = turn('关于“接下来继续哪项？”：继续原任务：只对「' + name + '」新建内容。', 'resend')
  try {
    lease.review()
    await lease.invoke(start, collecting)
    expect(() => lease.check(submit)).not.toThrow()
    expect(lease.events.some(e => e.question)).toBe(false)
  } finally { lease.close() }
})

it('honors a fresh full breakdown after a failed list-only choice without authorizing deletion', async () => {
  const lease = turn('关于“上一轮只完成到0/57场，下一步怎么处理？”：废弃那份未完成的拆解任务，为《回家》全剧重新新建一套资产清单并写新卡提示词（人物卡正脸、场景卡45度俯拍），允许新建和写入新卡。', 'restart')
  try {
    lease.review()
    await lease.invoke(start, collecting)
    expect(() => lease.check(submit)).not.toThrow()
    expect(() => lease.check(submit, 'canvas.deleteNodes')).toThrow()
  } finally { lease.close() }
})

it('keeps node scopes restrictive and does not create a task on the strength of a status read', () => {
  const lease = turn(request, 'nodes')
  try {
    lease.review(['create'], ['restricted'])
    expect(() => lease.check(start)).toThrow()
  } finally { lease.close() }
})
