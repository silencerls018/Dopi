import { afterEach, describe, expect, it, vi } from 'vitest'
import { getActiveThreadId, getActiveThread, syncActiveMessages } from './conversationThreads'
import {
  flushConversationsNow, flushPendingConversationWrite, getConversationStorageIssue,
  initConversationPersistence, isProjectConversationReady, loadProjectConversations,
  persistActiveProjectConversations, retryConversationStorage, startNewConversation,
  subscribeConversations, updateRoleConversationMessages,
} from './conversationPersistence'
import { startCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'
import { createCanvasReplyPublisher } from '../generationCanvas/agent/canvasReplyPublisher'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

const api = vi.hoisted(() => ({ read: vi.fn(async () => ({ ok: true, conversations: null })), write: vi.fn(async () => ({ ok: true })) }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ conversations: api, agents: {} }) }))

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.clearAllMocks() })

describe('project conversation recovery', () => {
  it('blocks writes and thread changes after a failed reread and retains late replies until recovery', async () => {
    vi.useFakeTimers()
    const id = 'failed-reread', role = 'canvas-assistant'
    dispose = initConversationPersistence(() => id)
    await loadProjectConversations(id)
    const thread = getActiveThreadId(id, 'generation', 1, role)
    const reply = { id: 'a', role: 'assistant' as const, content: '第一段', status: 'streaming' as const }
    updateRoleConversationMessages('generation', role, thread, () => [reply], id)
    await persistActiveProjectConversations(id)
    api.write.mockClear()
    api.read.mockResolvedValueOnce({ ok: false, conversations: null })
    await loadProjectConversations(id)
    expect(getConversationStorageIssue(id)).toBe('read')
    expect(isProjectConversationReady(id)).toBe(false)
    // Project navigation clears the visible panel. It must never erase the owning model.
    useGenerationCanvasStore.getState().setGenerationAiMessages([])
    startNewConversation('generation')
    expect(getActiveThread(id, 'generation', 1, role).messages).toEqual([reply])
    await expect(persistActiveProjectConversations(id)).rejects.toThrow()
    updateRoleConversationMessages('generation', role, thread, messages =>
      messages.map(m => ({ ...m, status: 'done', content: '全部完成' })), id)
    flushConversationsNow(id)
    expect(api.write).not.toHaveBeenCalled()
    api.read.mockRejectedValueOnce(new Error('unavailable'))
    await retryConversationStorage(id)
    expect(getConversationStorageIssue(id)).toBe('read')
    await retryConversationStorage(id)
    expect(isProjectConversationReady(id)).toBe(true)
    expect(getConversationStorageIssue(id)).toBeUndefined()
    expect(useGenerationCanvasStore.getState().generationAiMessages[0]).toMatchObject({ status: 'done', content: '全部完成' })
    await vi.advanceTimersByTimeAsync(1100)
    expect(api.write).toHaveBeenCalledTimes(1)
  })

  it('notifies on save failures and retries only the latest snapshot of the owning project', async () => {
    vi.useFakeTimers()
    const id = 'failed-write', role = 'canvas-assistant'
    let visible = id
    dispose = initConversationPersistence(() => visible)
    await loadProjectConversations(id)
    const notified = vi.fn()
    const unsubscribe = subscribeConversations(notified)
    try {
      api.write.mockResolvedValueOnce({ ok: false })
      const panel = useGenerationCanvasStore.getState()
      panel.setGenerationAiMessages([{ id: 'u', role: 'user', content: '第一条' }])
      await vi.advanceTimersByTimeAsync(1100)
      expect(notified).toHaveBeenCalled()
      expect(getConversationStorageIssue(id)).toBe('write')
      expect(isProjectConversationReady(id)).toBe(true)
      visible = 'other-project'
      await retryConversationStorage(id)
      expect(api.write).toHaveBeenCalledTimes(1)
      expect(getConversationStorageIssue(visible)).toBeUndefined()
      visible = id
      panel.setGenerationAiMessages([{ id: 'u', role: 'user', content: '最新的一条' }])
      api.write.mockRejectedValueOnce(new Error('disk full'))
      await retryConversationStorage(id)
      expect(getConversationStorageIssue(id)).toBe('write')
      notified.mockClear()
      await retryConversationStorage(id)
      expect(notified).toHaveBeenCalled()
      expect(getConversationStorageIssue(id)).toBeUndefined()
      expect(api.read).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1100)
      expect(api.write).toHaveBeenCalledTimes(3)
      expect(api.write).toHaveBeenLastCalledWith(id, expect.objectContaining({ roles: expect.objectContaining({
        [role]: expect.objectContaining({ generation: expect.objectContaining({ threads: [
          expect.objectContaining({ messages: [{ id: 'u', role: 'user', content: '最新的一条' }] }),
        ] }) }),
      }) }))
    } finally { unsubscribe() }
  })

  it('does not let older, late failures override successful reads or writes', async () => {
    const id = 'out-of-order'
    dispose = initConversationPersistence(() => id)
    let rejectOld!: (reason: Error) => void
    api.read.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject }))
    const oldRead = loadProjectConversations(id)
    await loadProjectConversations(id)
    rejectOld(new Error('stale read'))
    await oldRead
    expect(isProjectConversationReady(id)).toBe(true)
    api.write.mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject }))
    const oldWrite = persistActiveProjectConversations(id)
    await persistActiveProjectConversations(id)
    rejectOld(new Error('stale write'))
    await expect(oldWrite).rejects.toThrow()
    expect(getConversationStorageIssue(id)).toBeUndefined()
  })

  it('defers a late reply while rereading and never saves over a newer project reset', async () => {
    const id = 'reset-during-read', role = 'canvas-assistant'
    dispose = initConversationPersistence(() => id)
    await loadProjectConversations(id)
    const thread = getActiveThreadId(id, 'generation', 1, role)
    const reset = { ok: true, conversations: null, resetAt: 42 }
    api.read.mockResolvedValueOnce(reset)
    const reading = loadProjectConversations(id)
    updateRoleConversationMessages('generation', role, thread, () => [
      { id: 'late', role: 'assistant', content: '清空前的回复', status: 'done' },
    ], id)
    flushPendingConversationWrite(id)
    expect(api.write).not.toHaveBeenCalled()
    await reading
    expect(getActiveThreadId(id, 'generation', 1, role)).not.toBe(thread)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual([])
    expect(api.write).not.toHaveBeenCalled()
  })
})

describe('background creation conversation persistence', () => {
  it.each(['reload', 'export'])('includes buffered canvas text on %s without a delayed second write', async action => {
    vi.useFakeTimers()
    const projectId = 'streaming-' + action, roleId = 'canvas-assistant'
    dispose = initConversationPersistence(() => projectId)
    await loadProjectConversations(projectId)
    const threadId = getActiveThreadId(projectId, 'generation', Date.now(), roleId)
    let content = '开头'
    const publisher = createCanvasReplyPublisher(() => updateRoleConversationMessages('generation', roleId, threadId,
      () => [{ id: 'partial', role: 'assistant', content, status: 'pending' }], projectId))
    const turn = { projectId, canvasId: 'one', roleId, threadId, scope: 'test', cancel: vi.fn(),
      prepareFollowup: () => () => {}, flushReply: publisher.flush }
    const otherFlush = vi.fn()
    const finish = startCanvasAssistantTurn(turn, '')
    const finishOther = startCanvasAssistantTurn({ ...turn, projectId: 'another', flushReply: otherFlush }, '')
    try {
      publisher.schedule()
      content += '和末尾'
      publisher.schedule()
      expect(useGenerationCanvasStore.getState().generationAiMessages[0].content).toBe('开头')
      if (action === 'reload') flushConversationsNow(projectId)
      else await persistActiveProjectConversations(projectId)
      expect(otherFlush).not.toHaveBeenCalled()
      expect(api.write).toHaveBeenCalledWith(projectId, expect.objectContaining({
        roles: expect.objectContaining({ [roleId]: expect.objectContaining({
          generation: expect.objectContaining({ threads: expect.arrayContaining([expect.objectContaining({
            messages: [{ id: 'partial', role: 'assistant', content: '开头和末尾', status: 'pending' }],
          })]) }),
        }) }),
      }))
      await vi.advanceTimersByTimeAsync(1100)
      expect(api.write).toHaveBeenCalledTimes(1)
    } finally {
      publisher.dispose()
      if (finish) finish()
      if (finishOther) finishOther()
    }
  })

  it('writes a finished canvas reply immediately to its owning project without a second delayed save', async () => {
    vi.useFakeTimers()
    const project = 'canvas-reply-before-reload'
    const role = 'canvas-assistant'
    await loadProjectConversations(project)
    syncActiveMessages(project, 'generation', [{ id: 'reply', role: 'assistant', content: '', status: 'pending' }], Date.now(), role)
    const thread = getActiveThreadId(project, 'generation', Date.now(), role)
    updateRoleConversationMessages('generation', role, thread, messages =>
      messages.map(message => ({ ...message, content: '已更新', status: 'done' })), project)
    expect(api.write).not.toHaveBeenCalled()
    flushPendingConversationWrite(project)
    expect(api.write).toHaveBeenCalledWith(project, expect.objectContaining({
      roles: expect.objectContaining({ [role]: expect.objectContaining({
        generation: expect.objectContaining({ threads: expect.arrayContaining([expect.objectContaining({
          messages: [{ id: 'reply', role: 'assistant', content: '已更新', status: 'done' }],
        })]) }),
      }) }),
    }))
    await vi.advanceTimersByTimeAsync(1100)
    expect(api.write).toHaveBeenCalledTimes(1)
  })
  it('backs up live ordinary conversations without replacing them with an older disk snapshot', async () => {
    dispose = initConversationPersistence(() => 'reset-live')
    await loadProjectConversations('reset-live')
    const creation = [{ id: 'creation-live', role: 'user' as const, content: '尚未落盘的创作对话' }]
    const generation = [{ id: 'generation-live', role: 'user' as const, content: '尚未落盘的生成对话' }]
    useWorkbenchStore.getState().setCreationAiMessages(creation)
    useGenerationCanvasStore.getState().setGenerationAiMessages(generation)
    api.read.mockClear()
    await persistActiveProjectConversations('reset-live')
    expect(api.read).not.toHaveBeenCalled()
    expect(useWorkbenchStore.getState().creationAiMessages).toEqual(creation)
    expect(useGenerationCanvasStore.getState().generationAiMessages).toEqual(generation)
    expect(api.write).toHaveBeenCalledWith('reset-live', expect.objectContaining({ roles: expect.objectContaining({ director: expect.objectContaining({
      creation: expect.objectContaining({ threads: expect.arrayContaining([expect.objectContaining({ messages: creation })]) }),
    }), 'canvas-assistant': expect.objectContaining({
      generation: expect.objectContaining({ threads: expect.arrayContaining([expect.objectContaining({ messages: generation })]) }),
    }) }) }))
  })
  it('writes two background replies to their own projects and does not reload stale disk content over them', async () => {
    vi.useFakeTimers()
    for (const project of ['background-A', 'background-B']) {
      await loadProjectConversations(project)
      syncActiveMessages(project, 'creation', [{ id: project, role: 'assistant', content: '', status: 'pending' }], Date.now(), 'director')
      const thread = getActiveThreadId(project, 'creation', Date.now(), 'director')
      updateRoleConversationMessages('creation', 'director', thread, (messages) => messages.map((message) => ({ ...message, content: `reply-${project}`, status: 'done' })), project)
    }
    await vi.advanceTimersByTimeAsync(1100)
    expect(api.write.mock.calls.map((args) => args[0])).toEqual(['background-A', 'background-B'])
    await loadProjectConversations('background-A')
    expect(getActiveThread('background-A', 'creation', Date.now(), 'director').messages[0].content).toBe('reply-background-A')
    expect(getActiveThread('background-B', 'creation', Date.now(), 'director').messages[0].content).toBe('reply-background-B')
  })
})
