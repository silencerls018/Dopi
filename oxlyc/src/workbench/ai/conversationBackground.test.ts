import { afterEach, describe, expect, it, vi } from 'vitest'
import { getActiveThreadId, getActiveThread, syncActiveMessages } from './conversationThreads'
import { flushConversationsNow, flushPendingConversationWrite, initConversationPersistence, loadProjectConversations, persistActiveProjectConversations, updateRoleConversationMessages } from './conversationPersistence'
import { startCanvasAssistantTurn } from '../generationCanvas/agent/canvasAssistantTurn'
import { createCanvasReplyPublisher } from '../generationCanvas/agent/canvasReplyPublisher'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

const api = vi.hoisted(() => ({ read: vi.fn(async () => ({ ok: true, conversations: null })), write: vi.fn(async () => ({ ok: true })) }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ conversations: api }) }))

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.clearAllMocks() })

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
            messages: [{ id: 'partial', role: 'assistant', content: '开头和末尾' }],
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
          messages: [{ id: 'reply', role: 'assistant', content: '已更新' }],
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
