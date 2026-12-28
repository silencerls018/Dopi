import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { FOCUS_CANVAS_CHAT_REFERENCE_EVENT } from '../../agent/canvasChatReferences'
import { focusPetNode } from './petLocate'

const state = vi.hoisted(() => ({
  projectId: 'p', activeCanvasId: 'c', desktop: 'p', reading: false, isReady: true, nodes: [{ id: 'one' }],
}))
vi.mock('../../../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => state.desktop }))
vi.mock('../../../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => state } }))
vi.mock('../../loading/canvasOpeningStore', () => ({ useCanvasOpeningStore: { getState: () => state } }))
vi.mock('../../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => state } }))
const reference = { projectId: 'p', canvasId: 'c', nodeId: 'one' }
const dispatchEvent = vi.fn()

beforeEach(() => {
  dispatchEvent.mockClear()
  vi.stubGlobal('window', { dispatchEvent })
})
afterEach(() => { vi.unstubAllGlobals() })

it('uses the normal canvas focus event with the original reference and no message', () => {
  expect(focusPetNode(reference)).toBe(true)
  expect(dispatchEvent).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    type: FOCUS_CANVAS_CHAT_REFERENCE_EVENT, detail: { projectId: 'p', canvasId: 'c', id: 'one', kind: 'node' },
  }))
})

it.each([{ projectId: 'elsewhere' }, { desktop: 'elsewhere' }, { activeCanvasId: 'other' },
  { isReady: false }, { reading: true }, { nodes: [] }])('rejects a stale click during %j', change => {
  const previous = { ...state }
  try {
    Object.assign(state, change)
    expect(focusPetNode(reference)).toBe(false)
    expect(dispatchEvent).not.toHaveBeenCalled()
  } finally {
    Object.assign(state, previous)
  }
})
