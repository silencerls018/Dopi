import { getDesktopActiveProjectId } from '../../desktop/activeProject'
import { getDesktopBridge } from '../../desktop/bridge'
import { readLocalProjectAsync, saveLocalProject } from '../library/localProjectStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { persistActiveWorkbenchProjectNow } from '../project/workbenchProjectSession'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AssetRef } from './assetTypes'
import { applyAssetResultDeletion, buildAssetResultDeletionPlan, hasAssetFileReference } from './assetResultDeletion'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import type { NodeResultLifecyclePatch } from '../generationCanvas/model/nodeResultLifecycle'

export type DeleteAssetResultOutcome = {
  removedResultCount: number
  deletedFileCount: number
  failedFileCount: number
  failedAssetIds?: string[]
}

const deletionQueues = new Map<string, Promise<void>>()

export class AssetStillReferencedError extends Error {
  constructor() { super('The file is still referenced by another canvas result or input') }
}

function otherCanvasNodes(projectId: string): GenerationCanvasNode[] {
  const state = useProjectCanvasStore.getState()
  return state.projectId === projectId
    ? state.canvases.filter(entry => entry.id !== state.activeCanvasId).flatMap(entry => entry.snapshot.nodes)
    : []
}

function serializeProjectDeletion<T>(projectId: string, operation: () => Promise<T>): Promise<T> {
  const previous = deletionQueues.get(projectId) ?? Promise.resolve()
  const result = previous.catch(() => undefined).then(operation)
  const tail = result.then(() => undefined, () => undefined)
  deletionQueues.set(projectId, tail)
  void tail.finally(() => {
    if (deletionQueues.get(projectId) === tail) deletionQueues.delete(projectId)
  })
  return result
}

function lifecycleFingerprint(value: Pick<GenerationCanvasNode, 'result' | 'history' | 'status' | 'error'>): string {
  return JSON.stringify({
    result: value.result,
    history: value.history ?? [],
    status: value.status,
    error: value.error,
  })
}

function rollbackAppliedPatches(
  rollbacks: Array<{ nodeId: string; before: NodeResultLifecyclePatch; applied: NodeResultLifecyclePatch }>,
): void {
  const store = useGenerationCanvasStore.getState()
  for (const rollback of rollbacks) {
    const current = store.nodes.find((node) => node.id === rollback.nodeId)
    if (!current || lifecycleFingerprint(current) !== lifecycleFingerprint(rollback.applied)) continue
    store.updateNode(rollback.nodeId, rollback.before)
  }
}

/**
 * 删除的是「一个生成结果」，不是整个节点。当前项目走画布 store，关闭的项目原样保留完整 payload
 * 同步活动画布的两份快照；最后再删落盘文件，元数据与磁盘不会出现“文件先没了、项目仍引用”的窗口。
 */
async function deleteAssetResultUnlocked(
  asset: AssetRef,
  currentProjectId: string | null,
): Promise<DeleteAssetResultOutcome> {
  const metadataProjectId = asset.origin.source === 'project' ? asset.origin.projectId : currentProjectId
  let removedResultCount = 0
  const target = buildAssetResultDeletionPlan(asset, []).fileTarget
  if (target && target.projectId !== metadataProjectId) throw new AssetStillReferencedError()
  if (target?.relativePath.startsWith('.oxlyc/drama-media/') && !getDesktopBridge()?.dramaAssets?.read)
    throw new AssetStillReferencedError()
  // The history stack only approves removing one result. It must never remove an image from an asset card.
  if (target && asset.kind === 'image' && getDesktopBridge()?.dramaAssets?.read) {
    const { usedInDramaLibrary } = await import('./confirmedAssetDeletion')
    if (await usedInDramaLibrary(target.projectId, asset.renderUrl)) throw new AssetStillReferencedError()
    if (metadataProjectId === currentProjectId && useProjectCanvasStore.getState().projectId !== currentProjectId)
      throw new Error('Project changed while checking asset references')
  }

  if (metadataProjectId && metadataProjectId === currentProjectId) {
    const store = useGenerationCanvasStore.getState()
    const plan = buildAssetResultDeletionPlan(asset, store.nodes)
    if (plan.fileTarget && hasAssetFileReference([...applyAssetResultDeletion(store.nodes, plan), ...otherCanvasNodes(metadataProjectId)], plan.fileTarget)) {
      throw new AssetStillReferencedError()
    }
    const rollbacks = plan.matches.flatMap((match) => {
      const existing = store.nodes.find((node) => node.id === match.nodeId)
      if (!existing) return []
      return [{
        nodeId: match.nodeId,
        before: {
          result: existing.result,
          history: existing.history,
          status: existing.status,
          error: existing.error,
        },
        applied: match.patch,
      }]
    })
    for (const match of plan.matches) store.updateNode(match.nodeId, match.patch)
    removedResultCount += plan.matches.length
    if (plan.matches.length > 0 || plan.fileTarget) {
      try {
        const persisted = await persistActiveWorkbenchProjectNow()
        if (!persisted || persisted.id !== metadataProjectId) {
          throw new Error(`Active project result deletion could not be persisted: ${metadataProjectId}`)
        }
      } catch (error) {
        rollbackAppliedPatches(rollbacks)
        throw error
      }
    }
  } else if (metadataProjectId) {
    const project = await readLocalProjectAsync(metadataProjectId)
    if (project) {
      const plan = buildAssetResultDeletionPlan(asset, project.payload.generationCanvas.nodes)
      const otherNodes = (project.payload.generationCanvases ?? [])
        .filter(entry => entry.id !== project.payload.activeGenerationCanvasId).flatMap(entry => entry.snapshot.nodes)
      if (plan.fileTarget && hasAssetFileReference([...applyAssetResultDeletion(project.payload.generationCanvas.nodes, plan), ...otherNodes], plan.fileTarget)) {
        throw new AssetStillReferencedError()
      }
      if (plan.matches.length > 0) {
        const nodes = applyAssetResultDeletion(project.payload.generationCanvas.nodes, plan)
        saveLocalProject(metadataProjectId, {
          ...project.payload,
          generationCanvas: {
            ...project.payload.generationCanvas,
            nodes,
          },
          ...(project.payload.generationCanvases ? {
            generationCanvases: project.payload.generationCanvases.map(entry => entry.id !== project.payload.activeGenerationCanvasId
              ? entry : { ...entry, snapshot: { ...entry.snapshot, nodes } }),
          } : {}),
        })
        removedResultCount += plan.matches.length
      }
    }
  }

  const currentNodes = metadataProjectId === currentProjectId
    ? useGenerationCanvasStore.getState().nodes
    : []
  const fileTarget = buildAssetResultDeletionPlan(asset, currentNodes).fileTarget
  if (!fileTarget) return { removedResultCount, deletedFileCount: 0, failedFileCount: 0 }
  // A copy or reference may have been created while the project save was pending.
  if (metadataProjectId === currentProjectId && metadataProjectId
    && hasAssetFileReference([...currentNodes, ...otherCanvasNodes(metadataProjectId)], fileTarget)) {
    throw new AssetStillReferencedError()
  }
  const deleteFiles = getDesktopBridge()?.workspace?.deleteFiles
  if (!deleteFiles) return { removedResultCount, deletedFileCount: 0, failedFileCount: 1 }
  const result = await deleteFiles({ projectId: fileTarget.projectId, relativePaths: [fileTarget.relativePath] })
  return {
    removedResultCount,
    deletedFileCount: result.deletedCount,
    failedFileCount: result.failedCount,
  }
}


export function deleteAssetResult(
  asset: AssetRef,
  currentProjectId = getDesktopActiveProjectId(),
): Promise<DeleteAssetResultOutcome> {
  const projectId = asset.origin.source === 'project' ? asset.origin.projectId : currentProjectId
  if (!projectId) return deleteAssetResultUnlocked(asset, currentProjectId)
  return serializeProjectDeletion(projectId, () => deleteAssetResultUnlocked(asset, currentProjectId))
}

/** The asset browser is the only entry point whose dialog explicitly authorizes project-wide cleanup. */
export function deleteConfirmedLibraryAsset(asset: AssetRef, projectId: string): Promise<DeleteAssetResultOutcome> {
  return serializeProjectDeletion(projectId, async () => {
    const { deleteLibraryFiles } = await import('./confirmedAssetDeletion')
    return deleteLibraryFiles([asset], projectId)
  })
}

export function deleteConfirmedAudioBatch(assets: AssetRef[], projectId: string, canvasId: string) {
  return serializeProjectDeletion(projectId, async () => {
    const { deleteLibraryFiles } = await import('./confirmedAssetDeletion')
    if (useProjectCanvasStore.getState().activeCanvasId !== canvasId) throw new Error('Canvas changed during deletion')
    return deleteLibraryFiles(assets, projectId)
  })
}
