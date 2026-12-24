import { create } from 'zustand'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { isCreationProjectReady } from './creationBackgroundTurn'
import type { ScriptScene } from './scriptOutline'

export const useSceneRequest = create<{ pending?: { projectId: string; scene: ScriptScene } }>(() => ({}))

export function openScriptScene(projectId: string, scene: ScriptScene): void {
  if (!projectId || !isCreationProjectReady(projectId) || useProjectCanvasStore.getState().projectId !== projectId) return
  useSceneRequest.setState({ pending: { projectId, scene } })
  useWorkbenchStore.getState().setWorkspaceMode('creation')
}
