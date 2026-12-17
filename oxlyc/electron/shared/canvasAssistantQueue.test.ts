import { describe, expect, it } from 'vitest'
import { sanitizeCanvasQueue } from './canvasAssistantQueue'
import { normalizeToV3 } from '../conversations/conversationsStore'
import { getActiveThread, hydrateArea, serializeArea, startNewThread } from '../../src/workbench/ai/conversationThreads'

const row = { id: 'queued-one', canvasId: 'canvas-one', text: '不要改对白\n保留原话', createdAt: 1, state: 'queued' as const,
  model: 'chosen-model', reasoningEffort: 'low', contextWindow: 600_000, selectedNodeIds: ['node-one'] }
const switched = { ...row, state: 'held' as const, error: '会话已切换，点击立刻发送继续。' }
const completed = { id: 'reply', role: 'assistant', content: '完成', createdAt: 1, status: 'done' as const }
describe('canvas queued message persistence', () => {
  it('stores only known attachment actions with their original queue row and user message', () => {
    const shortcut = { ...row, text: '拆分镜', attachmentAction: 'storyboard' }
    expect(sanitizeCanvasQueue([shortcut], true)[0]?.attachmentAction).toBe('storyboard')
    expect(sanitizeCanvasQueue([{ ...shortcut, attachmentAction: 'execute' }])[0]?.attachmentAction).toBeUndefined()
    const request = { id: 'prompt', role: 'user', content: '反推提示词', attachmentAction: 'reverse' }
    const messages = [request, { ...completed, attachmentAction: 'assets' }]
    const area = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 't',
      threads: [{ id: 't', messages }] } } } }, 1).roles['canvas-assistant'].generation
    hydrateArea('shortcuts', 'generation', area, 2, 'canvas-assistant')
    const saved = serializeArea('shortcuts', 'generation', 3, 'canvas-assistant').threads[0].messages
    expect(saved[0]).toEqual(request)
    expect(saved[1].attachmentAction).toBeUndefined()
  })
  it('keeps a handed-over node for queued delivery, without accepting malformed identifiers', () => {
    const wire = { pinnedNodeId: 'node-one', pinnedWireSide: 'left' }
    expect(sanitizeCanvasQueue([{ ...row, ...wire }], true)[0]).toMatchObject(wire)
    expect(sanitizeCanvasQueue([{ ...row, pinnedWireSide: 'right' }])[0]?.pinnedWireSide).toBeUndefined()
    expect(sanitizeCanvasQueue([{ ...row, ...wire, pinnedWireSide: 'other' }])[0]?.pinnedWireSide).toBeUndefined()
    expect(sanitizeCanvasQueue([{ ...row, pinnedNodeId: 'node-one' }], true)[0]?.pinnedNodeId).toBe('node-one')
    for (const pinnedNodeId of [42, '  ', 'bad\0id', 'x'.repeat(201)]) {
      expect(sanitizeCanvasQueue([{ ...row, pinnedNodeId }])[0]?.pinnedNodeId).toBeUndefined()
    }
  })
  it('keeps only valid single-shot targets on the original user turn when reopening a project', () => {
    const blockingShotTarget = { canvasId: 'canvas-one', nodeId: 'shot-one' }
    const request = { id: 'request', role: 'user', content: '请画本镜站位图。' }
    const messages = [{ ...request, blockingShotTarget }, { ...completed, blockingShotTarget },
      { ...request, id: 'invalid', blockingShotTarget: { ...blockingShotTarget, nodeId: '' } }]
    const area = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 't',
      threads: [{ id: 't', messages }] } } } }, 1).roles['canvas-assistant'].generation
    hydrateArea('shot-target', 'generation', area, 2, 'canvas-assistant')
    expect(serializeArea('shot-target', 'generation', 3, 'canvas-assistant').threads[0].messages).toEqual([
      { ...request, blockingShotTarget }, { id: 'reply', role: 'assistant', content: '完成', createdAt: 1 }, { ...request, id: 'invalid' },
    ])
  })
  it('round-trips nonempty retry selections only on failed assistant replies', () => {
    const selection = { retrySelectedNodeIds: ['node-one', 1, '', 'bad\0node'] }
    const messages = [{ id: 'u', role: 'user', content: '原文', ...selection },
      { ...completed, ...selection }, { ...completed, id: 'failure', status: 'error', ...selection }]
    const area = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 't',
      threads: [{ id: 't', messages, canvasQueue: [row] }] } } } }, 1).roles['canvas-assistant'].generation
    hydrateArea('retry-selection', 'generation', area, 2, 'canvas-assistant')
    expect(serializeArea('retry-selection', 'generation', 3, 'canvas-assistant').threads[0].messages).toEqual([
      { id: 'u', role: 'user', content: '原文' }, completed,
      { ...completed, id: 'failure', status: 'error', retrySelectedNodeIds: ['node-one'] },
    ])
  })
  it('resumes only legacy navigation holds in their original thread after a confirmed success', () => {
    const sameText = { id: 'earlier-user', role: 'user', content: row.text, createdAt: 0 }
    const cold = { ...row, canvasId: 'another-canvas', id: 'cold' }
    const switchedAgain = { ...switched, id: 'second-intent' }
    const area = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 't', threads: [{
      id: 't', messages: [sameText, completed], canvasQueue: [cold, switched, switchedAgain],
    }, { id: 'other', messages: [], canvasQueue: [switched] }] } } } }, 2).roles['canvas-assistant'].generation
    hydrateArea('legacy-switch', 'generation', area, 3, 'canvas-assistant')
    const saved = serializeArea('legacy-switch', 'generation', 4, 'canvas-assistant')
    const thread = saved.threads.find(item => item.id === 't')!
    expect(thread.messages).toEqual([sameText, completed])
    expect(thread.canvasQueue).toEqual([{ ...cold, state: 'held', error: '已恢复排队消息，点击立刻发送继续。' }, row, { ...row, id: 'second-intent' }])
    expect(saved.threads.find(item => item.id === 'other')?.canvasQueue).toEqual([switched])
  })
  it.each(['pending', 'streaming', 'error', 'cancelled', undefined])('requires a successful owner turn and a settled thread (%s)', status => {
    const interrupted = { ...completed, status }
    expect(sanitizeCanvasQueue([switched], true, [interrupted])).toEqual([switched])
    const later = { ...completed, id: 'later', createdAt: 2 }
    expect(sanitizeCanvasQueue([switched], true, [interrupted, later])).toEqual([switched])
    expect(sanitizeCanvasQueue([switched], true, [completed, { ...later, status }])).toEqual([switched])
  })
  it('keeps uncertain sends, editing, failures, explicit pauses and invalid attachments held', () => {
    const sameId = { id: row.id, role: 'user', content: '此前发过', createdAt: 0 }
    const [alreadySent] = sanitizeCanvasQueue([switched], true, [sameId, completed])
    expect(alreadySent).toMatchObject({ id: row.id, state: 'held', error: expect.stringContaining('未确认') })
    expect(sanitizeCanvasQueue([alreadySent], true, [completed])).toEqual([alreadySent])
    for (const error of ['当前回复已停止，点击立刻发送继续。', '发送失败', '已恢复排队消息，点击立刻发送继续。', '用户暂停']) {
      const held = { ...switched, error }
      expect(sanitizeCanvasQueue([held], true, [completed])).toEqual([held])
    }
    expect(sanitizeCanvasQueue([{ ...row, state: 'editing' }], true, [completed])[0]).toMatchObject({ state: 'held', error: expect.stringContaining('修改') })
    expect(sanitizeCanvasQueue([{ ...switched, attachments: [{ id: 'broken' }] }], true, [completed])[0]).toMatchObject({ state: 'held', error: expect.stringContaining('附件') })
  })
  it('restores button provenance on queued and delivered answers, leaving authored text intact', () => {
    const canvasChoice = { messageId: 'ask', questionId: 'split', optionId: 'scene' }
    const answer = { id: 'answer', role: 'user', content: '关于“如何划分”：详细的分场执行说明' }
    const tagged = { ...canvasChoice, unusedText: 'omit' }
    const area = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 't', threads: [{
      id: 't', canvasQueue: [{ ...row, canvasChoice: tagged }], messages: [{ ...answer, canvasChoice: tagged },
        { ...answer, id: 'typed' }, { ...answer, id: 'bad', canvasChoice: { ...tagged, optionId: '' } },
        { ...answer, id: 'assistant', role: 'assistant', canvasChoice: tagged }],
    }] } } } }, 1).roles['canvas-assistant'].generation
    hydrateArea('choices-restored', 'generation', area, 2, 'canvas-assistant')
    const restored = serializeArea('choices-restored', 'generation', 3, 'canvas-assistant').threads[0]
    expect(restored.canvasQueue?.[0]).toMatchObject({ text: row.text, canvasChoice, state: 'held' })
    expect(restored.messages).toEqual([{ ...answer, canvasChoice }, { ...answer, id: 'typed' },
      { ...answer, id: 'bad' }, { ...answer, id: 'assistant', role: 'assistant' }])
  })
  it('holds an invalid context setting instead of submitting it as automatic', () => {
    expect(sanitizeCanvasQueue([{ ...row, contextWindow: -1 }])[0]).toMatchObject({ state: 'held', attachmentError: expect.stringContaining('上下文') })
  })
  it('persists pending files and their stable source identity independently of the next draft', () => {
    const attachments = [{ id: 'file', url: 'oxlyc-local://asset/p/upload.sql', fileName: 'data.sql', contentType: 'text/plain', kind: 'file', sizeBytes: 10,
      source: { projectId: 'p', canvasId: 'canvas-one', nodeId: 'n' } }]
    const nativeSkill = { id: 'my-skill', name: '我的工作规则' }
    const restored = sanitizeCanvasQueue([{ ...row, attachments, nativeSkill }], true)[0]
    expect(restored).toMatchObject({ attachments, nativeSkill, state: 'held' })
    attachments[0].fileName = 'changed'; attachments[0].source.nodeId = 'changed'
    expect(restored.attachments?.[0]).toMatchObject({ fileName: 'data.sql', source: { nodeId: 'n' } })
  })
  it('holds malformed attachment records without destroying other chats or silently sending only their text', () => {
    const result = sanitizeCanvasQueue([{ ...row, attachments: [{ id: 'bad', url: 'file:///secret' }] }, { ...row, id: 'healthy' }])
    expect(result[0]).toMatchObject({ text: row.text, state: 'held', attachmentError: expect.stringContaining('重新添加') })
    expect(result[1]).toEqual({ ...row, id: 'healthy' })
    expect(sanitizeCanvasQueue(result)[0].attachmentError).toBeTruthy()
  })
  it('keeps the exact author text and chosen model/effort without placing unsent messages in history', () => {
    const data = normalizeToV3({ v: 3, roles: { 'canvas-assistant': { generation: { activeId: 'thread', threads: [
      { id: 'thread', createdAt: 1, updatedAt: 1, messages: [], canvasQueue: [row] },
    ] } } } }, 1)
    const area = data.roles['canvas-assistant'].generation
    expect(area.threads[0].messages).toEqual([])
    expect(area.threads[0].canvasQueue).toEqual([row])
    hydrateArea('queue-restored', 'generation', area, 2, 'canvas-assistant')
    const restored = getActiveThread('queue-restored', 'generation', 2, 'canvas-assistant')
    expect(restored.canvasQueue?.[0]).toMatchObject({ ...row, state: 'held' })
    expect(serializeArea('queue-restored', 'generation', 3, 'canvas-assistant').threads[0].canvasQueue).toEqual(restored.canvasQueue)
    expect(getActiveThread('other-project', 'generation', 3, 'canvas-assistant').canvasQueue).toBeUndefined()
    expect(getActiveThread('queue-restored', 'generation', 3, 'other-role').canvasQueue).toBeUndefined()
    expect(startNewThread('queue-restored', 'generation', 4, 'canvas-assistant').id).not.toBe(restored.id)
    expect(serializeArea('queue-restored', 'generation', 4, 'canvas-assistant').threads.find(thread => thread.id === restored.id)?.canvasQueue).toEqual(restored.canvasQueue)
  })
  it('never automatically retries an unconfirmed send after restart', () => {
    expect(sanitizeCanvasQueue([{ ...row, state: 'sending' }], true)[0]).toMatchObject({ state: 'held', error: expect.stringContaining('未确认') })
  })
  it('rejects malformed records, duplicates, unsafe extra fields and unbounded queues', () => {
    expect(sanitizeCanvasQueue([null, { ...row, id: '' }, { ...row, text: 'bad\0' }, row, row, { ...row, id: 'two', credentials: 'never retained' }]))
      .toEqual([row, { ...row, id: 'two' }])
    expect(sanitizeCanvasQueue(Array.from({ length: 25 }, (_, n) => ({ ...row, id: String(n) })))).toHaveLength(20)
  })
})
