import { describe, expect, it } from 'vitest'
import { sanitizeCanvasQueue } from './canvasAssistantQueue'
import { normalizeToV3 } from '../conversations/conversationsStore'
import { getActiveThread, hydrateArea, serializeArea, startNewThread } from '../../src/workbench/ai/conversationThreads'

const row = { id: 'queued-one', canvasId: 'canvas-one', text: '不要改对白\n保留原话', createdAt: 1, state: 'queued' as const,
  model: 'chosen-model', reasoningEffort: 'low', contextWindow: 600_000, selectedNodeIds: ['node-one'] }
describe('canvas queued message persistence', () => {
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
