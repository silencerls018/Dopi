import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { connectCanvasNodeToChat, dropCanvasConnectionOnChat, queueCanvasNodeForChat } from './canvasChatConnectionTarget'

const f = vi.hoisted(() => ({ projectId: 'p', canvasId: 'c', role: 'canvas-native-codex:c', ready: true, closed: false,
  nodes: [] as GenerationCanvasNode[], wire: vi.fn(), queued: vi.fn(), collapsed: vi.fn(), present: vi.fn() }))
vi.mock('../../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => f.projectId }))
vi.mock('../../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ activeCanvasId: f.canvasId }) } }))
vi.mock('../../ai/conversationPersistence', () => ({ getCanvasAssistantRole: () => f.role, isProjectConversationReady: () => f.ready,
  setCanvasConversationWire: f.wire }))
vi.mock('../../ai/conversationThreads', () => ({ getActiveThreadId: (_p: string, _area: string, _now: number, role: string) => 'active-' + role }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { setState: f.present, getState: () => ({ nodes: f.nodes,
  generationAiCollapsed: f.closed, setGenerationAiQueuedAttachment: f.queued, setGenerationAiCollapsed: f.collapsed }) } }))
beforeEach(() => {
  f.role = 'canvas-native-codex:c'
  f.ready = true
  f.closed = false
  f.wire.mockReset().mockReturnValue(true)
  f.queued.mockClear()
  f.collapsed.mockClear()
  f.present.mockClear()
  f.nodes = [
    { id: 'unfinished', kind: 'image', title: '老人', prompt: '雨中肖像', position: { x: 0, y: 0 } },
    { id: 'shot', kind: 'video', title: '车站', prompt: '拉远', position: { x: 0, y: 0 },
      result: { id: 'version', type: 'video', url: 'oxlyc-local://asset/p/movie.mp4', createdAt: 2 } },
  ]
})
afterEach(() => vi.unstubAllGlobals())
describe('connection line to the selected assistant input', () => {
  it.each([true, false])('routes menu clicks to the selected pet in a single reference (collapsed %s)', closed => {
    f.closed = closed
    f.role = 'canvas-assistant'
    vi.stubGlobal('window', { localStorage: { getItem: (key: string) => key === 'oxlyc.canvas-pet.v1' ? 'true' : null } })
    expect(connectCanvasNodeToChat('shot', 'right')).toBe(true)
    expect(f.wire).toHaveBeenCalledTimes(1)
    const pin = f.wire.mock.calls[0][4]
    expect(pin).toEqual({ nodeId: 'shot', wireSide: 'right', petMenu: true, referenceId: expect.any(String) })
    expect(f.present).toHaveBeenCalledWith({ generationAiCollapsed: true, generationAiPetRequest: {
      projectId: 'p', canvasId: 'c', roleId: f.role, threadId: 'active-' + f.role, referenceId: pin.referenceId,
    } })
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.collapsed).not.toHaveBeenCalled()
  })
  it('leaves the intended conversation surface open on direct drops and skips a failed menu request', () => {
    vi.stubGlobal('window', { localStorage: { getItem: () => 'true' } })
    const target = { projectId: 'p', canvasId: 'c' }
    expect(connectCanvasNodeToChat('shot', 'right', { ...target, floating: true })).toBe(true)
    expect(f.collapsed).not.toHaveBeenCalled()
    expect(connectCanvasNodeToChat('shot', 'right', target)).toBe(true)
    expect(f.collapsed).toHaveBeenCalledExactlyOnceWith(false)
    expect(f.wire.mock.calls.every(call => !call[4].petMenu)).toBe(true)
    f.wire.mockReturnValue(false)
    expect(connectCanvasNodeToChat('shot', 'right')).toBe(false)
    expect(f.present).not.toHaveBeenCalled()
  })
  it.each(['canvas-native-workbuddy:c', 'canvas-native-dopi:c', 'canvas-assistant'])('binds the live node in %s, without exporting its result', role => {
    f.role = role
    expect(connectCanvasNodeToChat('shot', 'right')).toBe(true)
    expect(f.wire).toHaveBeenCalledWith('p', role, 'active-' + role, 'c', { nodeId: 'shot', wireSide: 'right', referenceId: expect.any(String) })
    const first = f.wire.mock.calls[0][4].referenceId
    const closest = vi.fn(() => ({ dataset: { projectId: 'p', canvasId: 'c' } }))
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest }, { closest: () => ({ dataset: { nodeId: 'behind' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'shot', 'left')).toBe(true)
    expect(closest).toHaveBeenCalledWith('[data-canvas-chat-drop="assistant"]')
    expect(f.wire.mock.calls[1][4]).toEqual({ nodeId: 'shot', wireSide: 'left', referenceId: expect.not.stringMatching(first) })
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.collapsed).toHaveBeenLastCalledWith(false)
  })
  it('uses the saved client for a closed panel before the active role has been projected', () => {
    f.closed = true
    f.role = 'canvas-assistant'
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify({ mode: 'native', agent: 'workbuddy' }) })
    expect(connectCanvasNodeToChat('unfinished', 'left')).toBe(true)
    expect(f.wire).toHaveBeenCalledWith('p', 'canvas-native-workbuddy:c', 'active-canvas-native-workbuddy:c', 'c',
      expect.objectContaining({ nodeId: 'unfinished' }))
    expect(f.queued).not.toHaveBeenCalled()
  })
  it('consumes stale chat drops without connecting through them or crossing scopes', () => {
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest: () => ({ dataset: { projectId: 'other', canvasId: 'c' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'unfinished', 'right')).toBe(true)
    expect(connectCanvasNodeToChat('missing', 'right')).toBe(false)
    expect(connectCanvasNodeToChat('unfinished', 'right', { projectId: 'p', canvasId: 'other' })).toBe(false)
    f.role = 'canvas-native-dopi:other'
    expect(connectCanvasNodeToChat('shot', 'left')).toBe(false)
    f.role = 'canvas-assistant'
    f.ready = false
    expect(connectCanvasNodeToChat('shot', 'left')).toBe(false)
    expect(f.wire).not.toHaveBeenCalled()
    f.ready = true
    f.wire.mockReturnValue(false)
    expect(connectCanvasNodeToChat('shot', 'left')).toBe(false)
    expect(f.queued).not.toHaveBeenCalled()
    expect(f.collapsed).not.toHaveBeenCalled()
  })
  it('keeps file handoffs separate from node wires', () => {
    expect(queueCanvasNodeForChat('unfinished')).toBe(true)
    expect(f.queued).toHaveBeenCalledWith(expect.objectContaining({ content: expect.stringContaining('雨中肖像'),
      source: { projectId: 'p', canvasId: 'c', nodeId: 'unfinished' } }))
    expect(JSON.parse(f.queued.mock.calls[0][0].draftScope)[1]).toBe('active-' + f.role)
    expect(f.wire).not.toHaveBeenCalled()
  })
  it('does not target the chat behind another surface', () => {
    vi.stubGlobal('document', { elementsFromPoint: () => [{ closest: () => null }, { closest: () => ({ dataset: { projectId: 'p', canvasId: 'c' } }) }] })
    expect(dropCanvasConnectionOnChat(10, 20, 'unfinished', 'left')).toBe(false)
    expect(f.wire).not.toHaveBeenCalled()
  })
})
