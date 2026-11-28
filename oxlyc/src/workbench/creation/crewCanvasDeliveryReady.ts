import { isWorkbenchProjectPersistenceReady } from '../project/workbenchProjectSession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { isCreationProjectReady } from './creationBackgroundTurn'
import { useProjectTaskHistoryState } from '../project/projectTaskHistoryState'

/** All three owners must agree before a background result can mutate global stores. */
export function isCrewCanvasDeliveryReady(projectId: string): boolean {
  return Boolean(projectId)
    && useProjectTaskHistoryState.getState().resettingProjectId !== projectId
    && isCreationProjectReady(projectId)
    && useProjectCanvasStore.getState().projectId === projectId
    && isWorkbenchProjectPersistenceReady(projectId)
}
