import { readLocalProjectAsync, saveLocalProject, saveLocalProjectAsync, type LocalProjectSummary } from '../library/localProjectStore'
import { readWindowUrlParam } from '../windowUrlParam'
import {
  clearActiveWorkbenchProjectSaveTarget,
  replayCanvasEventTailAndSealGenesis,
  restoreWorkbenchProjectPayload,
  subscribeWorkbenchProjectPersistence,
} from './workbenchProjectSession'
import type { WorkbenchProjectRecordV1 } from './projectRecordSchema'
import { runProjectAssetHealthCheck } from '../generationCanvas/runner/projectAssetHealthCheck'
import { initializeProjectSaveStatus } from './projectSaveStatus'

const LAST_ACTIVE_PROJECT_KEY = 'oxlyc-workbench-last-active-project-v1'

type Dependencies = {
  setActiveProject: (project: LocalProjectSummary | null) => void
  setView: (view: 'library' | 'studio') => void
  onSaveError: (error: unknown) => void
}


function writeLastActiveProjectId(projectId: string): void {
  if (typeof window === 'undefined') return
  const id = projectId.trim()
  if (!id) return
  window.localStorage.setItem(LAST_ACTIVE_PROJECT_KEY, id)
}

export type WorkbenchProjectPersistenceService = {
  hydrateProject: (projectId: string) => Promise<WorkbenchProjectRecordV1 | null>
  hydrateInitialProject: () => Promise<WorkbenchProjectRecordV1 | null>
  bindProjectPersistence: (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }) => () => void
}

export function createWorkbenchProjectPersistenceService(deps: Dependencies): WorkbenchProjectPersistenceService {
  const bindProjectPersistence = (input: {
    project: LocalProjectSummary
    isHydrating: () => boolean
    canPersist: () => boolean
    onSaved: (record: WorkbenchProjectRecordV1) => void
    onSaveError: (error: unknown) => void
  }): (() => void) => {
    return subscribeWorkbenchProjectPersistence({
      projectId: input.project.id,
      projectName: input.project.name,
      savedAt: input.project.savedAt,
      isHydrating: input.isHydrating,
      canPersist: input.canPersist,
      saveProjectSync: (id, payload) => saveLocalProject(id, payload),
      saveProject: async (_projectId, payload) => {
        const localSaved = await saveLocalProjectAsync(input.project.id, payload)
        writeLastActiveProjectId(localSaved.id)
        return localSaved
      },
      onSaved: input.onSaved,
      onSaveError: input.onSaveError,
    })
  }

  const hydrateProject = async (projectId: string): Promise<WorkbenchProjectRecordV1 | null> => {
    const project = await readLocalProjectAsync(projectId)
    if (!project) return null
    clearActiveWorkbenchProjectSaveTarget()
    initializeProjectSaveStatus(project.id, project.savedAt, true)
    restoreWorkbenchProjectPayload(project.payload, project.id)
    await replayCanvasEventTailAndSealGenesis(project.id, project.payload)
    // 开项目体检:后台抢救此前漏落进节点的厂商临时 URL(会过期)→ 本地资产。fire-and-forget,
    // 不阻塞打开;绝大多数项目节点本就 oxlyc-local,体检立即空跑返回。
    void runProjectAssetHealthCheck(project.id).catch(() => {})
    writeLastActiveProjectId(project.id)
    deps.setActiveProject(project)
    deps.setView('studio')
    return project
  }

  const hydrateInitialProject = async (): Promise<WorkbenchProjectRecordV1 | null> => {
    const explicitProjectId = readWindowUrlParam('projectId')
    if (!explicitProjectId) return null
    return hydrateProject(explicitProjectId)
  }

  return {
    hydrateProject,
    hydrateInitialProject,
    bindProjectPersistence,
  }
}
