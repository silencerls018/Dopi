import { afterEach, describe, expect, it, vi } from 'vitest'
import { getActiveThreadId, getActiveThread, syncActiveMessages } from './conversationThreads'
import { initConversationPersistence, loadProjectConversations, prepareConversationsForTaskReset, updateRoleConversationMessages } from './conversationPersistence'
import { useWorkbenchStore } from '../workbenchStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'

const api = vi.hoisted(() => ({ read: vi.fn(async () => ({ ok: true, conversations: null })), write: vi.fn(async () => ({ ok: true })) }))
vi.mock('../../desktop/bridge', () => ({ getDesktopBridge: () => ({ conversations: api }) }))

let dispose: (() => void) | undefined
afterEach(() => { dispose?.(); dispose = undefined; vi.useRealTimers(); vi.clearAllMocks() })

describe('background creation conversation persistence', () => {
  it('backs up live ordinary conversations without replacing them with an older disk snapshot', async () => {
    dispose = initConversationPersistence(() => 'reset-live')
    await loadProjectConversations('reset-live')
    const creation = [{ id: 'creation-live', role: 'user' as const, content: '尚未落盘的创作对话' }]
    const generation = [{ id: 'generation-live', role: 'user' as const, content: '尚未落盘的生成对话' }]
    useWorkbenchStore.getState().setCreationAiMessages(creation)
    useGenerationCanvasStore.getState().setGenerationAiMessages(generation)
    api.read.mockClear()
    await prepareConversationsForTaskReset('reset-live')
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
