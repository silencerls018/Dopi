import { expect, it, vi } from 'vitest'
import type { CanvasChatActivity } from '../shared/canvasChat'
import { CANVAS_INTENT_METHOD, type CanvasEffect } from '../shared/canvasRequestIntent'
import { DRAMA_ANALYSIS_METHOD } from '../shared/dramaAnalysisTool'
import { requestsBreakdownDraft } from './canvasBreakdownRequest'
import {
  assertCanvasAssistantAction, beginCanvasAssistantTurn, captureCanvasBreakdown,
  observeCanvasAssistantCall, resolveCanvasRequest, scopedCanvasParams,
} from './canvasAssistantScope'

vi.mock('./security', () => ({ readToken: () => 'test-only-secret' }))

function conversation(message: string, agent = 'dopi') {
  const scope = { projectId: 'p', canvasId: 'c', threadId: crypto.randomUUID(), agent }
  const activities: CanvasChatActivity[] = []
  const close = beginCanvasAssistantTurn({ ...scope, message }, activity => activities.push(activity))
  const params = (method: string, input: Record<string, unknown>) =>
    scopedCanvasParams(scope, method, { ...input, canvasIntentCheck: true })
  const review = (effects: CanvasEffect[], nodeIds?: string[]) =>
    resolveCanvasRequest(params(CANVAS_INTENT_METHOD, { userQuote: message, target: '当前剧本资产', effects, nodeIds }))
  const check = (method: string, input: Record<string, unknown>) => assertCanvasAssistantAction(params(method, input), method)
  return { scope, params, close, review, check, questions: () => activities.filter(a => a.question) }
}

it.each(['hermes', 'workbuddy', 'dopi'])('keeps repeated missing checks and scope corrections inside the tool loop for %s', agent => {
  const turn = conversation('把选中的节点移到右边', agent)
  try {
    const move = () => turn.check('canvas.edit', { operations: [{ type: 'update', nodeId: 'n', position: { x: 20, y: 40 } }] })
    for (let i = 0; i < 3; i++) expect(move).toThrow(expect.objectContaining({ reason: 'review_required' }))
    turn.review(['layout'], ['n'])
    expect(() => turn.review(['layout', 'delete'])).toThrow(expect.objectContaining({ reason: 'action_not_requested' }))
    expect(() => turn.review(['layout'], ['n', 'other'])).toThrow(expect.objectContaining({ reason: 'target_out_of_scope' }))
    expect(turn.review(['layout'])).toMatchObject({ nodeIds: ['n'], effects: ['layout'] })
    expect(move).not.toThrow()
    expect(turn.questions()).toEqual([])
    expect(() => turn.check('canvas.deleteNodes', { nodeIds: ['n'] })).toThrow(expect.objectContaining({ reason: 'awaiting_user' }))
    expect(turn.questions()).toHaveLength(1)
  } finally { turn.close() }
})

const start = { action: 'start', mode: 'full' }
it.each(['来给我这个拆资产，重新拆，之前的都不要', '重新拆资产，之前的不要了'])(
  'allows a fresh analysis draft without asking create versus edit or replacing the old list for %s', async message => {
    const turn = conversation(message)
    const taskId = 'a'.repeat(64)
    try {
      turn.review(['create'])
      expect(turn.review(['edit'])).toMatchObject({ effects: ['create'] })
      const params = turn.params(DRAMA_ANALYSIS_METHOD, start)
      expect(captureCanvasBreakdown(params).publication.request).toBeUndefined()
      await observeCanvasAssistantCall(turn.scope, DRAMA_ANALYSIS_METHOD, params, async () => {
        turn.check(DRAMA_ANALYSIS_METHOD, start)
        return { taskId, mode: 'full', status: 'collecting', completed: 0, total: 57 }
      })
      expect(() => turn.check(DRAMA_ANALYSIS_METHOD, { action: 'submit', taskId })).not.toThrow()
      expect(() => turn.check(DRAMA_ANALYSIS_METHOD, { action: 'submit', taskId: 'b'.repeat(64) })).toThrow()
      expect(turn.questions()).toEqual([])
      expect(() => turn.check(DRAMA_ANALYSIS_METHOD, { action: 'publish', taskId, revision: 1 })).toThrow()
      expect(() => turn.check('drama.rewritePrompts', { action: 'submit' })).toThrow()
      expect(turn.questions()).toEqual([])
    } finally { turn.close() }
  })

it.each(['新建内容，然后那个人物都要正脸啊然后场景都要45度俯拍', '不要重新拆资产，之前的都不要',
  '重新拆资产，取消，之前的都不要', '重新拆资产，之前的都不要拆', '如果重新拆资产，之前的都不要', '翻译剧本重新拆资产，之前的都不要'])(
  'does not infer a new breakdown or fabricate a question from %s', message => {
    expect(requestsBreakdownDraft(message)).toBe(false)
    const turn = conversation(message)
    try {
      turn.review(['create'])
      for (let i = 0; i < 2; i++) expect(() => turn.check(DRAMA_ANALYSIS_METHOD, start)).toThrow()
      expect(turn.questions()).toEqual([])
    } finally { turn.close() }
  })
