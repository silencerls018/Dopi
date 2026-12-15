import { getDesktopBridge } from '../../../desktop/bridge'
import { applyBlockingReference, canvasShotUsage, hasReadyShotDiagramReference } from '../../../../electron/shared/blockingShot'
import type { ShotDiagramEdge } from '../../../../electron/shared/shotBlockingAssetEdges'
import { hasAssignedShotBlockingReferences, isBoundShotBlockingImage } from '../../../../electron/shared/shotBlockingLinks'
import type { SceneBlockingSnapshot } from '../../../../electron/shared/sceneBlocking'
import { blockingDiagramUrls, isSceneShotImage } from '../../../../electron/shared/blockingVideoReferences'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationOrigin } from './generationOwner'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'

export function isProductionShot(node: GenerationCanvasNode) {
  const kind = getGenerationNodeExecutionKind(node.kind)
  return kind === 'video' || (kind === 'image' && isSceneShotImage(node))
}

export function promptWithShotReferences(node: GenerationCanvasNode, nodes: readonly GenerationCanvasNode[], snapshot: SceneBlockingSnapshot, edges: readonly ShotDiagramEdge[] = []) {
  const prompt = node.prompt ?? ''
  const cue = canvasShotUsage(node, nodes, snapshot).cue
  if (node.kind !== 'video') return cue ? [prompt, cue].filter(Boolean).join('\n\n') : prompt
  return applyBlockingReference(prompt, hasReadyShotDiagramReference(node, nodes, edges) ? '' : cue)
}

export async function readShotDiagramUrls(projectId: string, nodes: readonly GenerationCanvasNode[]) {
  const saved = projectId ? await getDesktopBridge()?.sceneBlocking?.diagramUrls?.({ projectId }) : undefined
  return blockingDiagramUrls(saved ?? [], nodes)
}

/** Capture the approved spatial cue and diagram identities once per submission, including its provider retries. */
export async function prepareCanvasShot(node: GenerationCanvasNode, origin: GenerationOrigin, nodes: readonly GenerationCanvasNode[], edges: readonly ShotDiagramEdge[] = []) {
  const { projectId, canvasId } = origin
  const bridge = getDesktopBridge()?.sceneBlocking
  const [plan, files] = await Promise.allSettled([
    projectId && canvasId && bridge ? (bridge.inspectForShot ?? bridge.inspect)({ projectId, canvasId }) : undefined,
    readShotDiagramUrls(projectId, nodes),
  ])
  for (const lookup of [plan, files]) {
    if (lookup.status === 'rejected' && (lookup.reason?.name === 'AbortError' || isBoundShotBlockingImage(node) || node.meta?.sceneBlockingSlot ||
      hasAssignedShotBlockingReferences(node) || hasReadyShotDiagramReference(node, nodes, edges))) throw lookup.reason
  }
  const snapshot = plan.status === 'fulfilled' ? plan.value : undefined
  const diagrams = files.status === 'fulfilled' ? files.value : blockingDiagramUrls([], nodes)
  const prompt = snapshot ? promptWithShotReferences(node, nodes, snapshot, edges)
    : node.kind === 'video' && node.prompt ? applyBlockingReference(node.prompt, '') : node.prompt
  return { node: prompt === node.prompt ? node : { ...node, prompt }, blockingDiagramUrls: diagrams }
}
