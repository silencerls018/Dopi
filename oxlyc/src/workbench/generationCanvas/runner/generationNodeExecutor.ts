import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { selectedVendor, selectedModelKey, type CatalogTaskActionOptions } from './catalogTaskResolve'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { generateAudio } from './audioActions'
import { generateImage } from './imageActions'
import { generate3D } from './model3dActions'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { applyRelayFirstFrame } from './relayFrameResolver'
import { withConnectedTextPrompts, withMusicTextPrompts } from './connectedTextPrompt'
import { generateText } from './textActions'
import { generateVideo } from './videoActions'
import { isProductionShot, readShotDiagramUrls } from './sceneBlocking'
import { captureGenerationOrigin } from './generationOwner'

export type GenerationNodeExecutorContext = {
  preservePrompt?: boolean
  blockingDiagramUrls?: readonly string[]
  otherCanvases?: CatalogTaskActionOptions['otherCanvases']
  origin?: CatalogTaskActionOptions['origin']
  nodes?: GenerationCanvasNode[]
  edges?: GenerationCanvasEdge[]
  /** S2 进度透传:catalog 任务各阶段 → 控制器 → setNodeProgress。 */
  onProgress?: CatalogTaskActionOptions['onProgress']
  /** 付费守卫令牌：透传到 build request 的 extras.grantId。 */
  grantId?: string
  /** 提交幂等键（= node run.id）：透传到 extras.idempotencyKey，让同一次意图提交在 electron 侧 at-most-once。 */
  idempotencyKey?: string
}

export type GenerationNodeExecutor = (
  node: GenerationCanvasNode,
  context?: GenerationNodeExecutorContext,
) => Promise<GenerationNodeResult>

export const generationNodeExecutor: GenerationNodeExecutor = async (node, context) => {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  const onProgress = context?.onProgress
  const grantId = context?.grantId
  // gate = 付费相关透传(令牌 + 幂等键)，随各付费 action 一路进 buildCatalogTaskRequest 的 extras。
  const gate = {
    ...(context?.origin ? { origin: context.origin } : {}),
    ...(grantId ? { grantId } : {}),
    ...(context?.idempotencyKey ? { idempotencyKey: context.idempotencyKey } : {}),
  }
  const origin = context?.origin ?? captureGenerationOrigin(node.title)
  const diagrams = context?.blockingDiagramUrls ?? (isProductionShot(node) ? await readShotDiagramUrls(origin.projectId, context?.nodes ?? []) : [])
  if (executionKind === 'image') {
    if (node.meta?.shotBlockingReuse && node.result?.type === 'image' && node.result.url) return node.result
    const references = resolveGenerationReferences(node, context)
    const promptNode = withConnectedTextPrompts(node, context)
    return generateImage(promptNode, { references, ...gate, origin, blockingDiagramUrls: diagrams, blockingCanvasNodes: context?.nodes,
      ...(context?.preservePrompt && { preservePrompt: true }), ...(onProgress ? { onProgress } : {}) })
  }
  if (executionKind === 'video') {
    const references = resolveGenerationReferences(node, context)
    // 接力帧：源是视频时，抽其尾帧填本镜首帧（唯一消费 relayFromVideoUrl 的地方）。
    // 抽帧失败会抛错 → 节点标人话错误、不裸跑（不冒充不变量）。
    await applyRelayFirstFrame(references, context?.origin?.projectId)
    const promptNode = withConnectedTextPrompts(node, context)
    return generateVideo(promptNode, { references, ...gate, origin, blockingDiagramUrls: diagrams, blockingCanvasNodes: context?.nodes,
      canvasEdges: context?.edges, otherCanvases: context?.otherCanvases,
      ...(onProgress ? { onProgress } : {}) })
  }
  if (executionKind === 'text') {
    // Asynchronous canvas text is a paid project task, including the same one-shot grant as media.
    if (selectedVendor(node) === 'updream' && selectedModelKey(node).startsWith('updream-text-')) {
      return generateText(node, { ...gate, origin, onProgress })
    }
    return generateText(node, onProgress ? { onProgress } : undefined)
  }
  if (executionKind === 'audio') {
    const references = resolveGenerationReferences(node, context)
    return generateAudio(withMusicTextPrompts(node, context), { references, ...gate, ...(onProgress ? { onProgress } : {}) })
  }
  if (executionKind === 'model3d') {
    const references = resolveGenerationReferences(node, context)
    return generate3D(node, { references, ...gate, ...(onProgress ? { onProgress } : {}) })
  }
  throw new Error(`${node.kind} generation is not implemented yet`)
}
