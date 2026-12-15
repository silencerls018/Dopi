import { ipcMain } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import { hasUnsettledProjectAgentWork } from '../ai/hermes/agentChatIpc'
import { relocateProjectBoardDirectory } from '../ai/hermes/projectBoardBinding'
import { hermesRuntimeManager } from '../ai/hermes/runtimeManager'
import { closeNativeCanvasResources, hasNativeCanvasWork } from '../ai/nativeCanvas/activity'
import { broadcastAssetsUpdated } from '../assets/assetEvents'
import { hasNativeProjectBotWork, hasProjectDesktopBotWork } from '../bots/desktopBotWorkState'
import { projectBotHome } from '../bots/projectBotHome'
import { hasActiveAnalysisWrite } from '../dramaAssets/analysisStore'
import { hasPendingNamedImage } from '../dramaAssets/namedImage'
import { relocateProjectEventLog } from '../events/eventLogRepository'
import { relocateProjectPreviews } from '../media/previewCachePaths'
import { getWorkspaceRepositoryDeps } from '../runtimePaths'
import { hasActiveBlockingGeneration } from '../sceneBlocking/generationIpc'
import { renameProject } from './projectRename'
import { assertProjectNotResetting, ProjectFolderBusy } from './projectResetGuard'

function checkActivity(id: string, root: string) {
  assertProjectNotResetting(id)
  if (hasNativeCanvasWork(id) || hasProjectDesktopBotWork(id)
    || hasActiveBlockingGeneration(root) || hasActiveAnalysisWrite(root) || hasPendingNamedImage(root)
    || hasUnsettledProjectAgentWork(id) || hasNativeProjectBotWork(root)) throw new ProjectFolderBusy()
}

async function applyLatestName(id: string, latest: () => string) {
  let waitMs = 100, lockRetries = 0
  for (;;) {
    const name = latest()
    function check(projectId: string, root: string) {
      if (name !== latest()) throw new ProjectFolderBusy()
      checkActivity(projectId, root)
    }
    try {
      const result = await renameProject(id, name, getWorkspaceRepositoryDeps(), {
        checkActivity: check,
        async beforeMove(projectId, root) {
          await closeNativeCanvasResources(projectId)
          check(projectId, root)
          await hermesRuntimeManager.stopHomeDesktop(projectBotHome({ dir: root }))
          if (hasNativeProjectBotWork(root, true)) throw new ProjectFolderBusy()
        },
        relocateBoard: relocateProjectBoardDirectory,
        afterMove(result) {
          relocateProjectEventLog(result.id, result.rootPath)
          relocateProjectPreviews(result.previousRootPath, result.rootPath)
          broadcastAssetsUpdated(result.id)
        },
      })
      if (name === latest()) return result
    } catch (error) {
      if (name === latest()) {
        if (!(error instanceof ProjectFolderBusy)) {
          const code = ((error as Error).cause as NodeJS.ErrnoException | undefined)?.code
          if (!code || !['EBUSY', 'EPERM', 'EACCES'].includes(code) || lockRetries++ >= 4) throw error
        }
        await delay(waitMs)
        waitMs = Math.min(waitMs * 2, 1500)
        continue
      }
    }
    waitMs = 100
    lockRetries = 0
  }
}

export function registerProjectRenameIpc() {
  const pending = new Map<string, { name: string; job: ReturnType<typeof renameProject> }>()
  ipcMain.handle('oxlyc:projects:rename', (_event, id: string, name: string) => {
    const current = pending.get(id)
    if (current) {
      current.name = name
      return current.job
    }
    const job = Promise.resolve().then(() => applyLatestName(id, () => pending.get(id)!.name))
      .finally(() => pending.delete(id))
    pending.set(id, { name, job })
    return job
  })
}
