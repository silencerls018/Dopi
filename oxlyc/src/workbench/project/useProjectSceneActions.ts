import React from 'react'
import type { TFunction } from 'i18next'
import { registerSceneRename } from '../capability/liveCanvasScenes'
import { getDesktopBridge } from '../../desktop/bridge'
import { toast } from '../../ui/toast'
import { readLocalProjectAsync, saveLocalProjectRecordAsync } from '../library/localProjectStore'
import { useWorkbenchStore } from '../workbenchStore'
import {
  deleteProjectCanvas,
  renameProjectCanvas,
  rewriteSceneAssetUrls,
  switchProjectCanvas,
  useProjectCanvasStore,
} from './projectCanvasStore'
import { persistActiveWorkbenchProjectNow } from './workbenchProjectSession'
import type { ProjectGenerationCanvasEntry } from './projectRecordSchema'

type SceneActionsOptions = {
  activeProjectIdRef: React.RefObject<string | null>
  hydrateProject: (projectId: string) => Promise<boolean>
  refreshProjects: () => void
  t: TFunction
}

function readRecordCanvases(record: Awaited<ReturnType<typeof readLocalProjectAsync>>): ProjectGenerationCanvasEntry[] {
  if (!record) return []
  if (record.payload.generationCanvases?.length) return record.payload.generationCanvases
  const now = record.updatedAt || Date.now()
  return [{ id: 'canvas-1-1', name: '1-1', createdAt: now, updatedAt: now, snapshot: record.payload.generationCanvas }]
}

// The active project is backed by live stores. Other projects must be edited on disk.
export function useProjectSceneActions({ activeProjectIdRef, hydrateProject, refreshProjects, t }: SceneActionsOptions) {
  const openProjectCanvas = React.useCallback(async (projectId: string, canvasId: string) => {
    useWorkbenchStore.getState().setWorkspaceMode('generation')
    if (activeProjectIdRef.current !== projectId) {
      const opened = await hydrateProject(projectId)
      if (!opened) return
    }
    switchProjectCanvas(canvasId)
  }, [activeProjectIdRef, hydrateProject])

  const renameProjectScene = React.useCallback(async (
    projectId: string,
    canvasId: string,
    oldName: string,
    requestedName: string,
  ): Promise<string | null> => {
    const bridge = getDesktopBridge()?.workspace
    if (!bridge?.renameSceneFolder) return null
    let rollbackFolder: { current: string; previous: string } | null = null
    let activeStateRenamed = false
    try {
      const record = activeProjectIdRef.current === projectId ? null : await readLocalProjectAsync(projectId)
      const canvases = record ? readRecordCanvases(record) : useProjectCanvasStore.getState().canvases
      if (canvases.some((canvas) => canvas.id !== canvasId && canvas.name === requestedName.trim())) {
        toast(t('library.sceneNameExists'), 'error')
        return null
      }
      const folder = await bridge.renameSceneFolder({ projectId, oldName, newName: requestedName })
      rollbackFolder = { current: folder.name, previous: folder.oldName }
      if (activeProjectIdRef.current === projectId) {
        if (!renameProjectCanvas(canvasId, folder.name)) {
          await bridge.renameSceneFolder({ projectId, oldName: folder.name, newName: folder.oldName }).catch(() => {})
          return null
        }
        activeStateRenamed = true
        await persistActiveWorkbenchProjectNow()
      } else if (record) {
        const nextCanvases = canvases.map((canvas) => ({
          ...canvas,
          ...(canvas.id === canvasId ? { name: folder.name, updatedAt: Date.now() } : {}),
          snapshot: rewriteSceneAssetUrls(canvas.snapshot, projectId, folder.oldName, folder.name),
        }))
        const activeId = record.payload.activeGenerationCanvasId || nextCanvases[0]?.id
        const activeCanvas = nextCanvases.find((canvas) => canvas.id === activeId) || nextCanvases[0]
        await saveLocalProjectRecordAsync({
          ...record,
          payload: {
            ...record.payload,
            generationCanvases: nextCanvases,
            activeGenerationCanvasId: activeCanvas?.id,
            generationCanvas: activeCanvas?.snapshot || record.payload.generationCanvas,
          },
        })
        refreshProjects()
      }
      return folder.name
    } catch {
      if (rollbackFolder && !activeStateRenamed) {
        await bridge.renameSceneFolder({
          projectId,
          oldName: rollbackFolder.current,
          newName: rollbackFolder.previous,
        }).catch(() => {})
      }
      toast(t('library.sceneRenameFailed'), 'error')
      return null
    }
  }, [activeProjectIdRef, refreshProjects, t])

  React.useLayoutEffect(() => registerSceneRename(renameProjectScene), [renameProjectScene])

  const deleteProjectScene = React.useCallback(async (
    projectId: string,
    canvasId: string,
    name: string,
  ): Promise<boolean> => {
    const bridge = getDesktopBridge()?.workspace
    if (!bridge?.deleteSceneFolder) return false
    try {
      if (activeProjectIdRef.current === projectId) {
        if (!deleteProjectCanvas(canvasId)) return false
        await persistActiveWorkbenchProjectNow()
      } else {
        const record = await readLocalProjectAsync(projectId)
        if (!record) return false
        const canvases = readRecordCanvases(record)
        if (canvases.length <= 1) return false
        const nextCanvases = canvases.filter((canvas) => canvas.id !== canvasId)
        const activeCanvas = nextCanvases.find((canvas) => canvas.id === record.payload.activeGenerationCanvasId) || nextCanvases[0]
        await saveLocalProjectRecordAsync({
          ...record,
          payload: {
            ...record.payload,
            generationCanvases: nextCanvases,
            activeGenerationCanvasId: activeCanvas.id,
            generationCanvas: activeCanvas.snapshot,
          },
        })
        refreshProjects()
      }
      await bridge.deleteSceneFolder({ projectId, name })
      return true
    } catch {
      toast(t('library.sceneDeleteFailed'), 'error')
      return false
    }
  }, [activeProjectIdRef, refreshProjects, t])

  const revealProjectSceneFolder = React.useCallback(async (projectId: string, name: string): Promise<void> => {
    try {
      await getDesktopBridge()?.workspace.revealSceneFolder?.({ projectId, name })
    } catch {
      toast(t('library.sceneFolderOpenFailed'), 'error')
    }
  }, [t])

  return { openProjectCanvas, renameProjectScene, deleteProjectScene, revealProjectSceneFolder }
}
