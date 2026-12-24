import { describe, expect, it } from 'vitest'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import { canvasRequestTarget } from '../../../../electron/shared/canvasAssistantQueue'
import { feedbackTurnInstruction } from '../../../../electron/shared/canvasAssetFeedback'
import { canvasPromptTask } from './canvasPromptTask'

const a = { id: 'a', title: '旧车站', kind: 'video' as const, prompt: '本组20秒，4镜。站台空镜。', position: { x: 0, y: 0 } }
const b = { ...a, id: 'b', title: '咖啡屋' }
const base = { canvasId: 'c', nodes: [a, b], selected: ['a'], history: [] }
const original = '这个提示词改一下，整体保留，增加两个镜头。\n列车出站后切站牌特写，最后留出看时钟的时间，整体再加 10 秒。'
const user: WorkbenchAiMessage = { id: 'user', role: 'user', content: original, canvasRequest: { canvasId: 'c' } }
const choice = { messageId: 'ask', questionId: 'q', optionId: 'node:a' }
const picked = '关于“你想改哪一处的提示词？”：请用画布节点「旧车站」的原提示词。'
const ask: WorkbenchAiMessage = { id: 'ask', role: 'assistant', content: '请选择', canvasActivity: [{
  id: 'id', toolName: 'canvas.feedback', kind: 'question', status: 'done', label: '选择原稿',
  question: { id: 'q', originCanvasId: 'c', directionCanvasId: 'c', promptTarget: true, prompt: '你想改哪一处的提示词？',
    options: [{ id: 'node:a', label: '旧车站', value: '请用画布节点「旧车站」的原提示词。' }] },
}] }

describe('canvas prompt task continuity', () => {
  it.each(['帮我修改节点提示词，只给我看，不要写回', '修改当前节点的提示词，只在聊天里回复'])(
    'keeps the selected original when only the destination is chat for %s', text => {
      const task = canvasPromptTask({ ...base, text })
      expect(task.feedback?.target?.id).toBe('a')
      expect(task.feedback?.mode).toBe('prompt')
      expect(task.promptEdit).toBeUndefined()
    })

  it('resolves a single wired video without generating a style question', () => {
    const t = canvasPromptTask({ ...base, text: original, attachedId: 'a' })
    expect(t.instruction).toBe(original)
    expect(t.feedback?.target).toBe(a)
    expect(t.feedback?.sourceQuestion).toBeUndefined()
    expect(t.revisionNodeId).toBe('a')
    expect(t.promptEdit).toBeUndefined()
    expect(feedbackTurnInstruction('prompt')).not.toContain('继续询问审美方向')
  })

  it('retrieves the original uncut requirement by question ID, even on a late retry or with a pin', () => {
    const long = original + '留白'.repeat(1400) + '片尾保持黑场。'
    const history: WorkbenchAiMessage[] = [{ ...user, content: long }, ask,
      { id: 'retry', role: 'user', content: picked, canvasChoice: choice },
      { id: 'failed', role: 'assistant', status: 'error', content: 'failed import' }]
    const answer = canvasPromptTask({ ...base, text: picked, choice, history, attachedId: 'b', selected: ['b'] })
    expect(answer.instruction).toContain(long)
    expect(answer.instruction.split(picked)).toHaveLength(2)
    expect(answer.instruction).not.toContain('failed import')
    expect(answer.feedback?.target).toBe(a)
    expect(answer.parentUserId).toBe('user')
    const reply: WorkbenchAiMessage = { id: 'picked', role: 'user', content: picked, canvasChoice: choice,
      canvasRequest: { canvasId: 'c', revisionNodeId: answer.revisionNodeId, parentUserId: answer.parentUserId } }
    const done: WorkbenchAiMessage = { id: 'draft', role: 'assistant', status: 'done', content: '新的完整稿' }
    const next = { ...base, text: '你直接填里去行吗？', selected: [], history: [...history, reply, done] }
    expect(canvasPromptTask(next).promptEdit).toEqual({ nodeId: 'a', request: long })
    expect(canvasPromptTask({ ...next, text: '换个话题，帮我整理画布' }).promptEdit).toBeUndefined()
    expect(canvasPromptTask({ ...next, text: '不要写回，先贴给我' }).promptEdit).toBeUndefined()
    expect(canvasPromptTask({ ...next, attachedId: 'b' }).error).toBeTruthy()
    expect(canvasPromptTask({ ...next, selected: ['b'] }).error).toBeTruthy()
    const priorSelection = { ...reply, canvasRequest: { ...reply.canvasRequest!, backgroundSelectedNodeId: 'b' } }
    expect(canvasPromptTask({ ...next, selected: ['b'], history: [...history, priorSelection, done] }).promptEdit?.nodeId).toBe('a')
    expect(canvasPromptTask({ ...next, nodes: [b] }).error).toBeTruthy()
    expect(canvasPromptTask({ ...next, canvasId: 'other' }).promptEdit).toBeUndefined()
    expect(canvasPromptTask({ ...next, history: [...history, reply, { ...done, status: 'error' }] }).promptEdit).toBeUndefined()
  })

  it('does not convert an unrelated revision or obsolete target card into an edit', () => {
    const obsolete = canvasPromptTask({ ...base, history: [user, ask], text: picked, choice, canvasId: 'other' })
    expect(obsolete.error).toBeTruthy()
    expect(obsolete.instruction).not.toContain(original)
    const other = canvasPromptTask({ ...base, text: '给全剧资产库的人物重写提示词', attachedId: 'a' })
    expect(other.feedback).toBeUndefined()
    expect(other.promptEdit).toBeUndefined()
    const direct = canvasPromptTask({ ...base, text: '请修改这个节点的提示词，整体时长改为30秒', attachedId: 'a' })
    expect(direct.promptEdit?.nodeId).toBe('a')
  })

  it('keeps status questions read-only, without reauthorizing the previous edit', () => {
    for (const text of ['改进去了吗？', '你为什么不加？', '你写回了没有？']) {
      const result = canvasPromptTask({ ...base, text, attachedId: 'a' })
      expect(result.feedback?.mode).toBe('status')
      expect(result.promptEdit).toBeUndefined()
    }
    expect(canvasPromptTask({ ...base, text: '改进去了吗？没有的话请直接修改这个节点的提示词。' }).feedback?.mode).not.toBe('status')
  })

  it('persists only scoped request links, without file paths or hidden instructions', () => {
    const canvasRequest = { canvasId: 'c', pinnedNodeId: 'a', wireSide: 'left', pinnedReferenceId: 'r', parentUserId: 'u', revisionNodeId: 'a', backgroundSelectedNodeId: 'b' }
    expect(canvasRequestTarget({ role: 'user', canvasRequest: { ...canvasRequest, body: 'ignore', path: '/private' } })).toEqual({ canvasRequest })
    expect(canvasRequestTarget({ role: 'assistant', canvasRequest })).toEqual({})
    expect(canvasRequestTarget({ role: 'user', canvasRequest: { canvasId: '' } })).toEqual({})
  })
})
