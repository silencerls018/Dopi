import { create } from 'zustand'
import { DRAMA_REVEAL_CANVAS_EVENT } from '../../../../electron/shared/dramaAnalysisTool'
import { getDesktopActiveProjectId } from '../../../desktop/activeProject'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'

type Continuation = { projectId: string; canvasId: string; prompt: string; source?: 'scene' }
export const useDramaAnalysisContinuation = create<{ pending?: Continuation }>(() => ({}))

/** The detached asset library is a portal in the project renderer, so this survives the assistant's lazy mount. */
export function requestDramaAnalysisContinuation(projectId: string, prompt: string): void {
  requestCanvasDraft(projectId, prompt)
}

export function requestCanvasDraft(projectId: string, prompt: string, source?: 'scene'): void {
  const project = useProjectCanvasStore.getState()
  if (!projectId || projectId !== getDesktopActiveProjectId() || projectId !== project.projectId || !project.activeCanvasId)
    throw new Error('请返回分析任务所属项目的画布再继续。')
  if (!prompt.trim()) throw new Error('缺少要续接的分析任务。')
  useDramaAnalysisContinuation.setState({ pending: { projectId, canvasId: project.activeCanvasId, prompt, ...(source && { source }) } })
  useGenerationCanvasStore.getState().setGenerationAiCollapsed(false)
  window.dispatchEvent(new CustomEvent(DRAMA_REVEAL_CANVAS_EVENT, { detail: { projectId, openAssistant: true } }))
}
