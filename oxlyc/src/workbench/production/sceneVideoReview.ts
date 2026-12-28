import { create } from 'zustand'
import i18n from '../../i18n'
import type { ProductionRun } from '../../../electron/productionRun/productionRunTypes'
import { sceneTakeKey } from '../../../electron/shared/sceneVideoExport'
import type { GenerationNodeResult, GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { isVideoLikeGenerationNodeKind } from '../generationCanvas/model/generationNodeKinds'
import { orderedSceneProductionNodes } from '../dramaAssets/sceneProductionShotModel'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../project/projectCanvasStore'

export type SceneVideoReviewRequest = { projectId: string; canvasId: string; mode: 'review' | 'export' }
type SceneChoice = { projectId: string; canvasIds: string[]; mode: SceneVideoReviewRequest['mode'] }
type ReviewState = { request: SceneVideoReviewRequest | null; choice: SceneChoice | null }
export const useSceneVideoReview = create<ReviewState>(() => ({ request: null, choice: null }))
export const closeSceneVideoReview = () => useSceneVideoReview.setState({ request: null, choice: null })
export function openSceneVideoReview(request: SceneVideoReviewRequest): void {
  const state = useProjectCanvasStore.getState()
  if (state.projectId !== request.projectId || !state.canvases.some(scene => scene.id === request.canvasId)) {
    throw new Error(i18n.t('runtime.sceneProduction.missingScene'))
  }
  useSceneVideoReview.setState({ request, choice: null })
}

export function openProductionSceneReview(run: ProductionRun, mode: SceneVideoReviewRequest['mode']) {
  const state = useProjectCanvasStore.getState()
  if (run.projectId !== state.projectId) throw new Error(i18n.t('runtime.sceneProduction.openProject'))
  const scenes = state.canvases.map(scene => ({ id: scene.id,
    nodes: scene.id === state.activeCanvasId ? useGenerationCanvasStore.getState().nodes : scene.snapshot.nodes }))
  const owners = productionSceneOwners(run, scenes)
  if (owners.length === 1) return openSceneVideoReview({ projectId: run.projectId, canvasId: owners[0], mode })
  // Legacy jobs may have no nodeId. Require an explicit scene choice in that case.
  const canvasIds = owners.length ? owners : scenes.map(scene => scene.id)
  useSceneVideoReview.setState({ request: null, choice: { projectId: run.projectId, canvasIds, mode } })
}

export function revealProductionNode(projectId: string, nodeId: string): boolean {
  const project = useProjectCanvasStore.getState()
  if (project.projectId !== projectId) return false
  const owners = project.canvases.filter(scene => {
    const nodes = scene.id === project.activeCanvasId ? useGenerationCanvasStore.getState().nodes : scene.snapshot.nodes
    return nodes.some(node => node.id === nodeId)
  })
  if (owners.length !== 1) return false
  if (project.activeCanvasId !== owners[0].id && !switchProjectCanvas(owners[0].id)) return false
  useGenerationCanvasStore.getState().selectNode(nodeId)
  return true
}

export function productionSceneOwners(run: Pick<ProductionRun, 'jobs' | 'artifacts'>,
  scenes: { id: string; nodes: GenerationCanvasNode[] }[]): string[] {
  const ids = new Set(run.jobs.map(job => job.nodeId).filter(Boolean))
  const tasks = new Set(run.jobs.map(job => job.providerTaskId).filter(Boolean))
  const artifacts = new Set(run.artifacts.filter(asset => asset.kind === 'video').map(asset => asset.artifactId))
  return scenes.filter(scene => scene.nodes.some(node => ids.has(node.id) ||
    [node.result, ...(node.history || [])].some(result => result && (
      (result.taskId && tasks.has(result.taskId)) || artifacts.has(result.id) || (result.assetId && artifacts.has(result.assetId)))))).map(scene => scene.id)
}

export type SceneReviewTake = GenerationNodeResult & { url: string }
export function sceneReviewShots(nodes: GenerationCanvasNode[]) {
  return orderedSceneProductionNodes(nodes).filter(node => isVideoLikeGenerationNodeKind(node.kind) ||
    [node.result, ...(node.history || [])].some(result => result?.type === 'video')).map(node => {
    const seen = new Set<string>()
    const takes: SceneReviewTake[] = []
    for (const result of [node.result, ...(node.history || [])]) {
      if (!result || result.type !== 'video' || !result.url || !/^(?:https?:\/\/|oxlyc-local:\/\/asset\/)/i.test(result.url)) continue
      const id = sceneTakeKey(result)
      if (seen.has(id)) continue
      seen.add(id)
      takes.push({ ...result, id, url: result.url })
    }
    return { id: node.id, title: node.title, shotIndex: node.shotIndex, takes }
  })
}
