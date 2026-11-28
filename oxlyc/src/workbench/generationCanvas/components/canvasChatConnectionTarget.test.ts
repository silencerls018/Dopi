import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { currentCanvasChatScope, dropCanvasConnectionOnChat, queueCanvasNodeForChat } from './canvasChatConnectionTarget'

const f = vi.hoisted(() => ({ projectId: 'p', canvasId: 'c', mode: 'native', nodes: [] as GenerationCanvasNode[],
  queued: vi.fn(), collapsed: vi.fn() }))
vi.mock('../../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => f.projectId }))
vi.mock('../../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ activeCanvasId: f.canvasId }) } }))
vi.mock('../agent/canvasAssistantPreferences', () => ({ canvasAssistantPreferenceKey: (p: string, c: string) => `${p}:${c}` }))
vi.mock('../../ai/conversationPersistence', () => ({ getCanvasAssistantRole: () => f.mode === 'native' ? `canvas-native-codex:${f.canvasId}` : 'canvas-assistant', getActiveConversationId: () => 'thread' }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ nodes: f.nodes,
  setGenerationAiQueuedAttachment: f.queued, setGenerationAiCollapsed: f.collapsed }) } }))
beforeEach(() => {
  f.projectId = 'p'; f.canvasId = 'c'; f.mode = 'native'; f.queued.mockClear(); f.collapsed.mockClear()
  f.nodes = [{ id: 'unfinished', kind: 'image', title: '老人', prompt: '雨中肖像', position: { x: 0, y: 0 } }]
  vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ mode: f.mode }) })
})
afterEach(() => vi.unstubAllGlobals())
describe('connection line to the selected assistant input', () => {
  it('queues the source identity and prompt from both the menu and direct-drop path', () => {
    expect(queueCanvasNodeForChat('unfinished')).toBe(true)
    expect(f.queued).toHaveBeenLastCalledWith(expect.objectContaining({ content: expect.stringContaining('雨中肖像'), source: { projectId: 'p', canvasId: 'c', nodeId: 'unfinished' } }))
    expect(f.queued.mock.calls[0][0].draftScope).toBe(JSON.stringify(['p:c:canvas-native-codex:c', 'thread']))
    const closest = vi.fn(() => ({ dataset: { projectId: 'p', canvasId: 'c' } }))
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest }, { closest: () => ({ dataset: { nodeId: 'behind' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'unfinished')).toBe(true)
    expect(closest).toHaveBeenCalledWith('[data-canvas-chat-drop="assistant"]')
    expect(f.queued).toHaveBeenCalledTimes(2)
    expect(f.collapsed).toHaveBeenLastCalledWith(false)
  })
  it('consumes a stale chat drop without connecting to something behind it or crossing scopes', () => {
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest: () => ({ dataset: { projectId: 'other', canvasId: 'c' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'unfinished')).toBe(true)
    expect(f.queued).not.toHaveBeenCalled()
    expect(queueCanvasNodeForChat('missing')).toBe(false)
    expect(queueCanvasNodeForChat('unfinished', { projectId: 'p', canvasId: 'other' })).toBe(false)
  })
  it('keeps Hermes node references in the current Hermes thread without switching modes', () => {
    f.mode = 'hermes'
    expect(currentCanvasChatScope()).toEqual({ projectId: 'p', canvasId: 'c' })
    expect(queueCanvasNodeForChat('unfinished')).toBe(true)
    expect(f.queued.mock.calls[0][0].draftScope).toBe(JSON.stringify(['p:c:canvas-assistant', 'thread']))
    expect(f.mode).toBe('hermes')
  })
  it('does not target the chat behind another surface', () => {
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest: () => null }, { closest: () => ({ dataset: { projectId: 'p', canvasId: 'c' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'unfinished')).toBe(false)
    expect(f.queued).not.toHaveBeenCalled()
  })
})
