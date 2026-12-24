import type { DramaAsset } from './model'
import type { DramaImageWriting } from './generationWriting'
import { imagePromptBody } from './imagePromptBody'
import { dramaAssetImagePrompt, isWardrobeEdit } from '../../../electron/shared/drama/wardrobeEdit'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import type { RecoverableTimeoutDetail } from '../generationCanvas/runner/recoverableTimeout'

export type DramaImageRequest = {
  projectId: string
  asset: DramaAsset
  writing?: DramaImageWriting
  references: string[]
  runId: string
  grantId: string
  modelKey?: string
  vendor?: string
  imageSettings?: Record<string, unknown>
  regenerate?: boolean
  turnaround?: boolean
  /** Reuse the original payload only when resuming the same historical submission. */
  replay?: boolean
  /** Older turnaround submissions omitted negatives when the model lacked a separate input. */
  replayLegacyTurnaround?: boolean
  onQuery(query: RecoverableTimeoutDetail): void
}

function imageNode(asset: DramaAsset, references: string[], modelKey?: string, vendor?: string): GenerationCanvasNode {
  return {
    id: asset.id,
    title: asset.name,
    kind: 'image',
    position: { x: 0, y: 0 },
    prompt: dramaAssetImagePrompt(asset),
    references,
    meta: { modelKey, modelVendor: vendor, visualTag: asset.category },
  }
}

function libraryOrigin(projectId: string, asset: DramaAsset) {
  return { projectId, canvasId: 'drama-asset-library', sceneName: '全剧资产', nodeTitle: asset.name }
}

function imageDelivery(result: GenerationNodeResult, missing: string): string | string[] {
  const urls = [...new Set([result, ...(result.batchResults ?? [])].flatMap(item => item.type === 'image' && item.url ? [item.url] : []))]
  if (!urls.length) throw new Error(missing)
  return urls.length === 1 ? urls[0] : urls
}

export async function generateDramaImage(request: DramaImageRequest): Promise<string | string[]> {
  if (request.turnaround && (request.asset.category !== 'character' || request.references.length !== 1 || !request.references[0] || !request.writing?.prompt.trim())) {
    throw new Error('人物三视图需要一张定稿底图和三视图提示词')
  }
  if (!request.references.length && isWardrobeEdit(request.asset)) throw new Error('换装需要人物定妆底图')
  if (!request.references.length && request.asset.category === 'character' && request.asset.dependencies.length) throw new Error('此造型需要同一角色的底图')
  const [{ generationNodeExecutor }, { preloadModelOptions }, { findModelOptionByIdentifier }, { buildNodeModelChangePatch }, { archetypeForNode },
    { applyArchetypeModeSwitch, currentArchetypeVariant }, { dramaImageMode, dramaImageParameterPatch, dramaCatalogAcceptsReferences, dramaWorkflowReferenceSlots, dramaHasNegativeControl }, { specializeArchetypeForVariant }] =
    await Promise.all([import('../generationCanvas/runner/generationNodeExecutor'), import('../../config/modelCatalogCache'),
      import('../../config/modelOptionResolvers'), import('../generationCanvas/nodes/buildNodeModelChangePatch'),
      import('../generationCanvas/agent/referenceEdgeCapability'), import('../generationCanvas/nodes/controls/archetypeMeta'),
      import('./imageGenerationSettings'), import('../../config/modelArchetypes')])
  const node = imageNode(request.asset, request.references, request.modelKey, request.vendor)
  const replay = request.replay || request.replayLegacyTurnaround
  if (request.writing) node.prompt = replay ? request.writing.prompt : imagePromptBody(request.writing)
  if (!node.prompt?.trim()) throw new Error('缺少图片提示词')
  const options = await preloadModelOptions('image')
  const option = request.modelKey ? findModelOptionByIdentifier(options, request.modelKey, request.vendor) : options[0]
  if (!option || (request.vendor && option.vendor !== request.vendor)) throw new Error('请选择当前项目可用的图片模型')
  if (request.turnaround && (await import('../generationCanvas/runner/promptRequirement')).comfyWorkflowTakesPrompt(option.meta) === false) {
    throw new Error('请选择能同时接收定稿图和三视图提示词的图片模型')
  }
  node.meta = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: options, value: option.value, vendor: option.vendor }).meta
  if (request.regenerate) node.meta.forceRerun = true
  const archetype = archetypeForNode(node)
  let legacyControl = false
  if (archetype) {
    const count = request.references.length
    const variant = currentArchetypeVariant(archetype, request.imageSettings ?? node.meta)
    const specialized = specializeArchetypeForVariant(archetype, variant?.id)
    const mode = dramaImageMode(specialized, count, request.imageSettings)
    if (!mode) throw new Error(count ? '所选模型无法接收本资产的全部参考图，请更换图片模型' : '所选模型需要参考图，请更换图片模型')
    node.meta = applyArchetypeModeSwitch(node.meta, archetype, mode.id)
    if (variant) node.meta.archetype = { id: archetype.id, modeId: mode.id, variantId: variant.id }
    if (replay) legacyControl = mode.params.some(param => param.key === 'negative_prompt')
  }
  if (request.turnaround) {
    const { applyCharacterTurnaroundDefaults } = await import('../generationCanvas/fixation/characterTurnaroundSettings')
    node.meta = applyCharacterTurnaroundDefaults({ ...node.meta, pendingCharacterTurnaroundDefaults: true }, option)
  }
  if (request.imageSettings) Object.assign(node.meta, dramaImageParameterPatch(option, node.meta, request.imageSettings))
  if (!archetype && request.references.length) {
    if (!dramaCatalogAcceptsReferences(option.meta, request.references.length)) throw new Error('所选模型无法接收本资产的全部参考图，请更换图片模型')
    const slots = dramaWorkflowReferenceSlots(option.meta)
    if (slots) request.references.forEach((url, index) => { node.meta![slots[index].key] = url })
  }
  // Never let a model default supplement a new prompt. Keep the payload of a pre-upgrade retry stable.
  if (!replay) delete node.meta.negative_prompt
  else {
    const manual = request.imageSettings?.negative_prompt
    const negative = typeof manual === 'string' && manual.trim() ? manual : request.writing?.negativePrompt
    const supported = legacyControl || 'negative_prompt' in node.meta
    if (request.writing) delete node.meta.negative_prompt
    if (negative?.trim()) {
      if (supported || dramaHasNegativeControl(option, node.meta)) node.meta.negative_prompt = negative
      else if (!request.replayLegacyTurnaround) node.prompt += '\n\nNegative prompt: ' + negative
    }
  }
  const result = await generationNodeExecutor(node, {
    preservePrompt: !!request.writing,
    origin: libraryOrigin(request.projectId, request.asset),
    nodes: [node], edges: [],
    grantId: request.grantId,
    idempotencyKey: request.runId,
    onProgress: progress => { if (progress.query) request.onQuery(progress.query) },
  })
  return imageDelivery(result, '供应商未返回可用的图片')
}

/** Only query the original task. A delivery failure must never become a second paid submission. */
export async function recoverDramaImage(projectId: string, asset: DramaAsset, query: RecoverableTimeoutDetail, writing?: DramaImageWriting): Promise<string | string[]> {
  const [{ fetchWorkbenchTaskResultByVendor }, { waitForCatalogTaskResult, normalizeCatalogTaskResult }] =
    await Promise.all([import('../api/taskApi'), import('../generationCanvas/runner/catalogTaskActions')])
  const node = imageNode(asset, [], query.modelKey, query.vendor)
  if (writing) node.prompt = writing.prompt
  const origin = libraryOrigin(projectId, asset)
  const { result } = await fetchWorkbenchTaskResultByVendor({ ...query, projectId, sceneName: origin.sceneName, nodeId: node.id, nodeTitle: node.title, prompt: node.prompt })
  const outcome = await waitForCatalogTaskResult(query.vendor, {
    kind: query.taskKind, prompt: node.prompt || '', extras: { nodeId: node.id, modelKey: query.modelKey },
  }, result, { origin })
  if (outcome.status === 'failed' && !['task_query_failed', 'task_tracking_lost', 'task_unknown'].includes(String((outcome.raw as { code?: string } | null)?.code))) {
    throw new DramaProviderFailure(outcome.error || '供应商报告生成失败')
  }
  const image = normalizeCatalogTaskResult(outcome, node)
  return imageDelivery(image, '尚未取到任务图片，可稍后重新拉取')
}

export class DramaProviderFailure extends Error {}
