import { afterEach, expect, it, vi } from 'vitest'
import { DRAMA_REVEAL_CANVAS_EVENT } from '../../../../electron/shared/dramaAnalysisTool'
import { requestDramaAnalysisContinuation, useDramaAnalysisContinuation } from './dramaAnalysisContinuation'

const collapsed = vi.hoisted(() => vi.fn())
vi.mock('../../../desktop/activeProject', () => ({ getDesktopActiveProjectId: () => 'project' }))
vi.mock('../../project/projectCanvasStore', () => ({ useProjectCanvasStore: { getState: () => ({ projectId: 'project', activeCanvasId: 'canvas' }) } }))
vi.mock('../store/generationCanvasStore', () => ({ useGenerationCanvasStore: { getState: () => ({ setGenerationAiCollapsed: collapsed }) } }))
afterEach(() => {
  useDramaAnalysisContinuation.setState({ pending: undefined })
  collapsed.mockClear()
  vi.unstubAllGlobals()
})

it('keeps the draft until the assistant mounts and requests a visible canvas without sending', () => {
  const dispatchEvent = vi.fn()
  vi.stubGlobal('window', { dispatchEvent })
  requestDramaAnalysisContinuation('project', '继续第 2 段')
  expect(useDramaAnalysisContinuation.getState().pending).toEqual({ projectId: 'project', canvasId: 'canvas', prompt: '继续第 2 段' })
  expect(collapsed).toHaveBeenCalledWith(false)
  expect(dispatchEvent.mock.calls[0][0]).toMatchObject({ type: DRAMA_REVEAL_CANVAS_EVENT, detail: { projectId: 'project', openAssistant: true } })
})
it('rejects a request for a different open project or an empty draft', () => {
  expect(() => requestDramaAnalysisContinuation('another', '继续')).toThrow('所属项目')
  expect(() => requestDramaAnalysisContinuation('project', ' ')).toThrow('缺少')
  expect(useDramaAnalysisContinuation.getState().pending).toBeUndefined()
  expect(collapsed).not.toHaveBeenCalled()
})
