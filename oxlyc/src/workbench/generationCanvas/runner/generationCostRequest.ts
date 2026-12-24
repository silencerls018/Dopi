import { captureBlockingImage } from '../../../../electron/shared/blockingImageDelivery'
import { getDesktopBridge } from '../../../desktop/bridge'
import type { TaskRequestDto } from '../../api/taskApi'
import { archetypeForNode, referenceAssetKindForNode, resolveSubmissionMode } from '../agent/referenceEdgeCapability'
import { needsElevenLabsClone } from '../model/elevenLabsVoiceSamples'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { applyArchetypeModeSwitch, currentArchetypeMode } from '../nodes/controls/archetypeMeta'
import { isDepthVideoNode } from '../nodes/depthVideoNode'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { resolveCatalogTaskRequest } from './catalogTaskActions'
import { selectedVendor } from './catalogTaskResolve'
import { withConnectedTextPrompts, withMusicTextPrompts } from './connectedTextPrompt'
import { captureGenerationOrigin, isOriginActive, originSiblingCanvases } from './generationOwner'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { collectUngeneratedReferenceAncestors } from './referenceAncestors'
import { isProductionShot, prepareCanvasShot } from './sceneBlocking'

/** Preview would require preparing a new asset, a dependency run, or a different execution path. */
export class ManualCostRequired extends Error {
  constructor() {
    super('此任务需要先准备素材，请在生成时核对消耗。')
    this.name = 'ManualCostRequired'
  }
}

function stale(): never {
  throw new DOMException('画布或生成参数已更新。', 'AbortError')
}

/** Build one actual submission, independent of the composer’s serial variant count.
 * Only local reads are allowed here. No edits, spend grants, voice cloning, uploads or frame extraction. */
export async function buildGenerationCostRequest(nodeId: string): Promise<{ vendor: string; request: TaskRequestDto }> {
  const { nodes, edges } = useGenerationCanvasStore.getState()
  const source = nodes.find(item => item.id === nodeId)
  if (!source) stale()
  const origin = captureGenerationOrigin(source.title)
  const kind = getGenerationNodeExecutionKind(source.kind)
  if (!kind || kind === 'text' || isDepthVideoNode(source) || source.meta?.shotBlockingPending ||
      (source.meta?.shotBlockingReuse && source.result?.url) || needsElevenLabsClone(source, nodes, edges) ||
      collectUngeneratedReferenceAncestors(nodeId, { nodes, edges }).length) throw new ManualCostRequired()

  // Same active-edge mode reconciliation as runGenerationNode, applied only to a copy.
  const mode = resolveSubmissionMode(source, nodes, edges)
  const archetype = archetypeForNode(source)
  let node = mode && archetype
    ? { ...source, meta: applyArchetypeModeSwitch(source.meta ?? {}, archetype, mode) }
    : source
  if (kind === 'video' && archetype && !currentArchetypeMode(archetype, node.meta ?? {}).slots.length &&
      edges.some(edge => edge.target === nodeId && nodes.some(n => n.id === edge.source && referenceAssetKindForNode(n)))) {
    throw new Error('当前视频模式不接收素材参考。请手动选择全能参考等模式，或断开素材连线后生成。')
  }
  const checkCurrent = () => {
    const current = useGenerationCanvasStore.getState()
    if (!isOriginActive(origin) || current.nodes !== nodes || current.edges !== edges) stale()
  }
  const bridge = getDesktopBridge()
  if (node.kind === 'image' && node.meta?.sceneBlockingSlot && bridge?.sceneBlocking) {
    const draft = await captureBlockingImage(node.meta, node.prompt || '', origin.projectId, origin.canvasId,
      bridge.sceneBlocking.inspect, bridge.blockingGeneration?.previewLocalDraft)
    checkCurrent()
    if (draft) node = { ...node, prompt: draft.prompt }
  }
  const otherCanvases = kind === 'video' ? originSiblingCanvases(origin) : undefined
  const shot = isProductionShot(node) ? await prepareCanvasShot(node, origin, nodes, edges) : { node, blockingDiagramUrls: undefined }
  checkCurrent()
  const references = resolveGenerationReferences(shot.node, { nodes, edges })
  if (kind === 'video' && references.relayFromVideoUrl && !references.firstFrameUrl) {
    if (!references.lastFrameUrl) throw new ManualCostRequired()
    references.firstFrameUrl = references.lastFrameUrl
    delete references.relayFromVideoUrl
  }
  const visual = kind === 'image' || kind === 'video'
  const promptNode = visual ? withConnectedTextPrompts(shot.node, { nodes, edges })
    : kind === 'audio' ? withMusicTextPrompts(shot.node, { nodes, edges }) : shot.node
  const { vendor, request } = await resolveCatalogTaskRequest(promptNode, {
    origin, references,
    ...(visual && { blockingCanvasNodes: nodes, blockingDiagramUrls: shot.blockingDiagramUrls }),
    ...(kind === 'video' && { canvasEdges: edges, otherCanvases }),
  })
  checkCurrent()
  // A disconnected vendor can migrate to another provider at run time. Never send it a preview implicitly.
  if (vendor !== selectedVendor(source)) throw new ManualCostRequired()
  return { vendor, request }
}
