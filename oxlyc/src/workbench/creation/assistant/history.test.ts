import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  normalizeToV3, preserveLegacyCanvasChats, type PersistedConversations,
} from '../../../../electron/conversations/conversationsStore'
import { CREATION_HISTORY_ID as role } from '../../../../electron/shared/creationHistory'
import { clearProjectConversationHistory, loadProjectConversations } from '../../ai/conversationPersistence'
import { getActiveThread } from '../../ai/conversationThreads'
import { beginProjectTaskReset, finishProjectTaskReset } from '../../project/projectTaskHistoryState'
import { creationHistoryForProject, type CreationMessage } from './history'

const bridge = vi.hoisted(() => ({
  enabled: true,
  read: vi.fn(),
  write: vi.fn(),
}))
vi.mock('../../../desktop/bridge', () => ({
  getDesktopBridge: () => bridge.enabled ? { conversations: bridge } : {},
}))

const disk = new Map<string, PersistedConversations>()
bridge.read.mockImplementation(async (id: string) => ({ ok: true, conversations: disk.get(id) ?? null }))
bridge.write.mockImplementation(async (id: string, data: { roles: unknown; preserveLegacyCanvas: boolean }) => {
  const next = normalizeToV3({ v: 3, roles: data.roles }, Date.now())
  disk.set(id, data.preserveLegacyCanvas ? preserveLegacyCanvasChats(disk.get(id), next) : next)
  return { ok: true }
})

afterEach(() => {
  bridge.enabled = true
  vi.clearAllMocks()
  disk.clear()
})

const ask: CreationMessage = { id: 'u', role: 'user', content: '润色这一场', label: '1-1', kind: 'polish', createdAt: 50 }
const reply: CreationMessage = { id: 'a', role: 'assistant', content: '雨停了。', kind: 'polish', status: 'done', action: 'proposed' }

describe('creation agent project history', () => {
  it('supports an isolated in-memory chat without a desktop conversations API', () => {
    bridge.enabled = false
    const chat = creationHistoryForProject('memory')
    const { ready, threadId } = chat.snapshot()
    expect(ready).toBe(true)
    expect(chat.start()).toBe(threadId)
    expect(chat.update(threadId, () => [ask])).toBe(true)
    const next = chat.start()
    expect(next).not.toBe(threadId)
    expect(chat.snapshot()).toMatchObject({ threadId: next, messages: [] })
    expect(chat.update(threadId, rows => [...rows, reply])).toBe(true)
    expect(chat.snapshot().messages).toEqual([])
    expect(chat.switchTo(threadId)).toBe(true)
    expect(chat.snapshot().messages).toEqual([ask, reply])
    expect(chat.rename(threadId, '  第一场\n润色  ')).toBe(true)
    expect(chat.snapshot().threads).toContainEqual(expect.objectContaining({ id: threadId, title: '第一场 润色' }))
    expect(chat.rename(next, '   ')).toBe(false)
    expect(creationHistoryForProject('other-memory').snapshot().messages).toEqual([])
    expect(chat.remove(threadId)).toBe(true)
    expect(chat.update(threadId, () => [ask])).toBe(false)
    expect(chat.switchTo(threadId)).toBe(false)
    expect(chat.snapshot().threadId).toBe(next)
    expect(bridge.write).not.toHaveBeenCalled()
  })

  it('retains visible chat and accepted edits on reopen, with no unrequested context or live actions', async () => {
    await loadProjectConversations('one')
    const chat = creationHistoryForProject('one')
    const { threadId } = chat.snapshot()
    const extra = { source: 'private_script', apiKey: 'hidden_key', tools: ['tool_payload'], attachments: ['private_file'] }
    chat.update(threadId, () => [
      { ...ask, ...extra }, { ...reply, ...extra }, { ...reply, id: 'b', action: 'applied' },
      { ...reply, id: 'c', action: undefined, status: 'streaming' },
      { ...reply, id: 'd', action: undefined, status: 'pending', content: '' },
    ])
    expect(chat.snapshot().messages[1]).toEqual(reply)
    expect(chat.rename(threadId, '改稿')).toBe(true)
    const other = chat.start()
    chat.update(other, () => [{ ...ask, content: '新一轮' }])
    chat.switchTo(threadId)
    const saved = disk.get('one')!
    expect(JSON.stringify(saved)).not.toMatch(/private_script|hidden_key|tool_payload|private_file/)
    expect(saved.roles[role].generation.threads).toEqual([])
    expect(saved.roles.director.creation.threads[0].messages).toEqual([])
    expect(saved.roles['canvas-assistant'].generation.threads[0].messages).toEqual([])
    disk.set('reopened', saved)
    await loadProjectConversations('reopened')
    const reopened = creationHistoryForProject('reopened')
    expect(reopened.snapshot().threadId).toBe(threadId)
    expect(reopened.snapshot().threads).toContainEqual(expect.objectContaining({ id: threadId, title: '改稿' }))
    expect(reopened.snapshot().messages).toEqual([
      ask, { ...reply, action: 'expired' }, { ...reply, id: 'b', action: 'applied' },
      { id: 'c', role: 'assistant', content: reply.content, kind: 'polish', status: 'cancelled' },
    ])
    expect(reopened.switchTo(other)).toBe(true)
    expect(reopened.snapshot().messages[0].content).toBe('新一轮')
    expect(reopened.remove(other)).toBe(true)
    expect(reopened.remove(threadId)).toBe(true)
    expect(disk.get('reopened')?.roles[role]).toBeUndefined()
    expect(chat.snapshot().messages[1].action).toBe('proposed')
  })

  it('never writes an unread project and routes late replies to their originating thread only', async () => {
    const failed = creationHistoryForProject('read-error')
    bridge.read.mockResolvedValueOnce({ ok: false })
    await loadProjectConversations('read-error')
    expect(failed.snapshot().ready).toBe(false)
    expect(failed.update(failed.snapshot().threadId, () => [ask])).toBe(false)
    expect(failed.start()).toBe('')
    expect(bridge.write).not.toHaveBeenCalled()

    const a = creationHistoryForProject('late-A')
    const b = creationHistoryForProject('late-B')
    await loadProjectConversations('late-A')
    const owner = a.snapshot().threadId
    a.update(owner, () => [ask])
    await loadProjectConversations('late-B')
    const reread = loadProjectConversations('late-A')
    expect(a.snapshot().ready).toBe(false)
    expect(a.update(owner, rows => [...rows, reply])).toBe(true)
    await reread
    expect(a.snapshot().messages).toEqual([ask, reply])
    expect(b.update(owner, () => [ask])).toBe(false)
    expect(b.snapshot().messages).toEqual([])
    expect(disk.get('late-A')?.roles[role].creation.threads[0].messages).toHaveLength(2)
    expect(disk.has('late-B')).toBe(false)

    beginProjectTaskReset('late-A')
    try {
      expect(a.snapshot().ready).toBe(false)
      expect(a.update(owner, () => [ask])).toBe(false)
      await clearProjectConversationHistory('late-A', 42)
    } finally {
      finishProjectTaskReset('late-A', 42)
    }
    expect(a.update(owner, () => [ask])).toBe(false)
    expect(a.snapshot().messages).toEqual([])
    expect(disk.get('late-A')?.roles[role]).toBeUndefined()
  })

  it('keeps legacy director and canvas conversations out of creation agent chats', async () => {
    const area = { activeId: 'legacy', threads: [{ id: 'legacy', messages: [ask] }] }
    disk.set('legacy', normalizeToV3({ v: 2, creation: area, generation: area }, 100))
    await loadProjectConversations('legacy')
    const chat = creationHistoryForProject('legacy')
    expect(chat.snapshot().messages).toEqual([])
    expect(getActiveThread('legacy', 'creation', 101, 'director').messages[0].content).toBe(ask.content)
    chat.update(chat.snapshot().threadId, () => [{ ...ask, content: '独立问题' }])
    const saved = disk.get('legacy')!
    expect(saved.roles.director.creation.threads[0].messages[0].content).toBe(ask.content)
    expect(saved.roles.director.generation.threads[0].messages[0].content).toBe(ask.content)
    expect(saved.roles[role].creation.threads[0].messages[0].content).toBe('独立问题')
  })

  it('keeps the app identity outside the 32 crew-role limit and drops injected fields at the IPC boundary', () => {
    const extra = { rawScript: 'secret_source', canvasQueue: ['secret_queue'], apiKey: 'secret_key' }
    const area = { activeId: 't', threads: [{
      id: 't', ...extra, messages: [
        { ...ask, ...extra, content: 'apiKey=secret_key' },
        { role: 'tool', id: 'tool', content: 'secret_tool' },
        { ...reply, label: 'Bearer secret_token', content: 'sk-abcdefghijklmnopqr', creationAction: 'applied' },
      ],
    }] }
    const old = Object.fromEntries(Array.from({ length: 32 }, (_, i) => ['crew' + i, {}]))
    const saved = normalizeToV3({ v: 3, roles: { ...old, [role]: { creation: area, generation: area } } }, 0)
    expect(Object.keys(saved.roles)).toHaveLength(33)
    expect(saved.roles[role].generation.threads).toEqual([])
    expect(JSON.stringify(saved.roles[role])).not.toMatch(/secret_|abcdefghijklmnopqr/)
    expect(saved.roles[role].creation.threads[0].messages).toHaveLength(2)
    expect(saved.roles[role].creation.threads[0].messages[1]).toMatchObject({ creationAction: 'applied' })
  })
})
