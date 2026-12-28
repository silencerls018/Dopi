import { describe, expect, it } from 'vitest'
import type { CanvasChatActivity } from '../../../../../electron/shared/canvasChat'
import { ensureArea, getActiveThread, peekCanvasThreads, type ConversationThread } from '../../../ai/conversationThreads'
import type { WorkbenchAiMessage } from '../../../ai/workbenchAiTypes'
import { startCanvasAssistantTurn } from '../../agent/canvasAssistantTurn'
import { petAgentRole, petAgentStatuses } from './petAgentStatus'
import { petResultSummary, petThreadStatus } from './petAgentTask'

const canvasId = 'station'
const projectId = 'agent-picker'
const request = { role: 'user' as const, id: 'u', content: '整理画布', canvasRequest: { canvasId } }
const reply: WorkbenchAiMessage = { role: 'assistant', id: 'r', status: 'done', content: '画布已整理。' }
const layout: CanvasChatActivity = { id: 'move', toolName: 'oxlyc_organize_canvas', label: '整理', status: 'done' }
const ask: CanvasChatActivity = { id: 'ask', toolName: 'canvas.ask', label: '选择', status: 'done', kind: 'question',
  question: { id: 'q', prompt: '如何排列？', options: [{ id: 'a', label: '按类别', value: '按类别' }] } }
function summary(...canvasActivity: CanvasChatActivity[]) {
  return petResultSummary({ ...reply, canvasActivity }, false)
}
function threadWith(message: WorkbenchAiMessage): ConversationThread {
  return { id: 'thread', title: '', createdAt: 1, updatedAt: 1, messages: [request, message], canvasUnread: [message.id] }
}
const status = (thread: ConversationThread, liveCanvasId?: string) =>
  petThreadStatus({ thread, projectId, canvasId, en: false, shared: true, liveCanvasId })

describe('agent picker summaries', () => {
  it('uses operation receipts, never a claim in the reply, and does not count a preview or repeated edit twice', () => {
    expect(summary()).toEqual({ phase: 'reply', label: '有新回复' })
    expect(summary({ ...layout, mutation: { state: 'preview' } })?.phase).toBe('reply')
    expect(summary({ ...layout, mutation: { state: 'unchanged' } })?.phase).toBe('reply')
    expect(summary(layout, { ...layout, status: 'running' })).toEqual({ phase: 'done', label: '画布已整理' })
    const edit: CanvasChatActivity = { ...layout, toolName: 'oxlyc_set_node_prompt',
      mutation: { state: 'applied', canvasId, edited: ['a', 'b'] } }
    expect(summary(edit, { ...edit, id: 'repeat' })?.label).toBe('2 条提示词已写入')
    expect(summary(edit, { ...layout, id: 'bad', status: 'error' })?.phase).toBe('error')
    expect(petResultSummary({ ...reply, truncated: true }, false)?.phase).toBe('error')
    expect(petResultSummary({ ...reply, status: 'cancelled' }, false)).toBeUndefined()
    expect(petResultSummary({ ...reply, status: 'error' }, true)?.phase).toBe('error')
  })

  it('separates submission, recovery and missing output even when node ids are reused on another canvas', () => {
    const submit: CanvasChatActivity = { ...layout, toolName: 'oxlyc_generate',
      pendingGeneration: { projectId, canvasId, nodeId: 'n', taskId: 'job' } }
    const ref = { projectId, canvasId, kind: 'node' as const, id: 'n', delivery: { type: 'image' as const, resultId: 'image' } }
    const result = { ...layout, toolName: 'oxlyc_generation_task', id: 'deliver', references: [ref] }
    expect(summary(submit)?.label).toBe('已提交生成')
    expect(summary(submit, { ...result, references: [{ ...ref, canvasId: 'other' }] })?.phase).toBe('queued')
    expect(summary(result, submit)?.phase).toBe('queued')
    expect(summary(submit, { ...result, references: [{ ...ref, delivery: { type: 'unavailable' } }] })?.phase).toBe('error')
    expect(summary(submit, result)?.label).toBe('素材已生成')
  })

  it('distinguishes running, unseen, queued and legacy messages using conversation and canvas scope', () => {
    const thread = threadWith({ ...reply, canvasActivity: [layout] })
    expect(status(thread)?.phase).toBe('done')
    expect(status({ ...thread, canvasUnread: undefined })).toBeUndefined()
    const running = threadWith({ ...reply, status: 'streaming', canvasActivity: [{ ...layout, status: 'running' }] })
    expect(status(running, canvasId)).toMatchObject({ phase: 'working', label: '整理画布', running: true })
    expect(status(running, 'other')).toBeUndefined()
    const queue = { id: 'queue', canvasId, text: '新的任务', createdAt: 1, state: 'queued' as const }
    expect(status({ ...thread, canvasQueue: [queue] })?.phase).toBe('queued')
    expect(status({ ...thread, canvasQueue: [{ ...queue, state: 'held' }] })?.label).toBe('队列已暂停')
    expect(status({ ...thread, canvasQueue: [{ ...queue, canvasId: 'other' }] })?.phase).toBe('done')
  })

  it('keeps a genuine choice after reading, without repeating answered or cross-canvas choices', () => {
    const thread = { ...threadWith({ ...reply, canvasActivity: [ask] }), canvasUnread: undefined }
    expect(status(thread, canvasId)).toMatchObject({ phase: 'waiting', running: false, messageId: 'r' })
    expect(status(thread)?.phase).toBe('waiting')
    const other = { ...request, canvasRequest: { canvasId: 'other' } }
    expect(status({ ...thread, messages: [other, thread.messages[1]] })).toBeUndefined()
    const answered = { ...ask, question: { ...ask.question!, answer: '按类别' } }
    expect(status({ ...thread, messages: [request, { ...reply, canvasActivity: [answered] }] })).toBeUndefined()
  })

  it('chooses the right conversation, counts one busy agent once, and isolates projects and accounts', () => {
    const roleId = petAgentRole(canvasId, 'hermes')
    const area = ensureArea(projectId, 'generation', 1, roleId)
    const saved = threadWith({ ...reply, canvasActivity: [layout] })
    area.threads.set(saved.id, saved)
    const waiting = { ...threadWith({ ...reply, canvasActivity: [ask] }), id: 'wait' }
    area.threads.set(waiting.id, waiting)
    const db = getActiveThread(projectId, 'generation', 1, petAgentRole(canvasId, 'doubao'))
    Object.assign(db, { messages: saved.messages, canvasUnread: saved.canvasUnread, doubaoAccountKey: 'owner' })
    const choices = (owner?: string) => petAgentStatuses(projectId, canvasId, false, owner)
    expect(choices('owner').get('doubao')?.phase).toBe('done')
    expect(choices('other').has('doubao')).toBe(false)
    expect(choices().has('doubao')).toBe(false)
    expect(choices().get('hermes')).toMatchObject({ threadId: 'wait', running: false })
    expect(petAgentStatuses(projectId, 'elsewhere', false).size).toBe(0)
    expect(petAgentStatuses('elsewhere', canvasId, false).size).toBe(0)
    expect(peekCanvasThreads(projectId, petAgentRole(canvasId, 'codex'))).toBeUndefined()
    const finish = startCanvasAssistantTurn({ projectId, canvasId, roleId, threadId: area.activeId, scope: 'test',
      cancel() {}, prepareFollowup: () => () => {} }, 'working')
    if (!finish) throw new Error('Unexpected duplicate turn')
    try {
      expect(choices().get('hermes')).toMatchObject({ threadId: 'wait', running: true })
      area.threads.delete(waiting.id)
      expect(choices().get('hermes')).toMatchObject({ threadId: area.activeId, phase: 'working' })
    } finally { finish() }
    expect(choices().get('hermes')).toMatchObject({ threadId: saved.id, phase: 'done' })
  })
})
