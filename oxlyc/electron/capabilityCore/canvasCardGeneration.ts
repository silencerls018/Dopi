import fs from 'node:fs/promises'
import { isCardImageGeneration, requestsDoubaoImage } from '../shared/canvasAssetFeedback'
import { CANVAS_ATTACHMENT_FILE_MAX_BYTES, canvasAttachmentInScope, type CanvasAssistantAttachment } from '../shared/canvasAttachments'
import type { CanvasRequestIntent } from '../shared/canvasRequestIntent'
import { CanvasOperationRejected } from '../shared/canvasOperationRejected'
import { generationModelControls } from '../shared/shotBlockingDraft'
import { canvasResultId } from '../shared/canvasGenerationDelivery'
import type { GenerationNodeResult } from '../shared/generationResult'
import { listAvailableModels } from './availableModels'
import type { GenerateInput, generateOnProject } from './core'
import type { ProjectGateway } from './gateway'

type Params = Record<string, unknown>
type CardTask = {
  projectId: string
  canvasId: string
  attachmentList: readonly CanvasAssistantAttachment[]
  request: string
  assetId?: string
}
type Generation = ReturnType<typeof generateOnProject>

function reject(message: string, reason = 'target_out_of_scope'): never {
  throw new CanvasOperationRejected(message, reason)
}

// Keep the raw file private. The generation provider receives the authenticated project URL.
async function checkImage(file: CanvasAssistantAttachment, projectId: string, vendor: string) {
  const { resolveCanvasAttachmentFile } = await import('./canvasAttachmentReader')
  const path = await resolveCanvasAttachmentFile(file, projectId)
  if (vendor === 'doubao-native-image') {
    const { readDoubaoReferenceImages } = await import('../ai/nativeMedia/doubaoReferences')
    await readDoubaoReferenceImages([file.url], projectId, true)
  } else {
    if ((await fs.stat(path)).size > CANVAS_ATTACHMENT_FILE_MAX_BYTES) reject('底图超过附件读取上限，请缩小后重新添加。')
    const { resizeAttachmentImage } = await import('./canvasAttachmentMedia')
    await resizeAttachmentImage(await fs.readFile(path))
  }
}

/** One approved card and one attached base image. No asset writes, extra nodes or media substitutions. */
export class CanvasCardGeneration {
  private card?: { name: string; version: string }
  private claimed = false

  constructor(private readonly task: CardTask) {}

  // Only the authenticated read_card result can arm the turn. A blank prompt is a valid card.
  observeCard(result?: unknown) {
    this.card = undefined
    if (!result || typeof result !== 'object') return
    const row = result as Params
    if (row.status === 'card_ready' && this.task.assetId && row.assetId === this.task.assetId &&
        typeof row.name === 'string' && row.name.trim() && typeof row.version === 'string' && row.version)
      this.card = { name: row.name, version: row.version }
  }

  assertRequest(params: Params, intent: CanvasRequestIntent | undefined, steer?: string) {
    const { request, attachmentList, projectId, canvasId } = this.task
    if (steer !== undefined || !isCardImageGeneration(request))
      reject('请明确要求用本轮图片为指定资产卡出图。', 'action_not_requested')
    if (!this.card) reject('请先用 read_card 核对已指定的正式资产卡。')
    if (intent && (intent.effects.length !== 1 || intent.effects[0] !== 'generate' || intent.nodeIds))
      reject('本轮仅生成一张新候选图。核对操作时仅填 generate，不传节点 ID。', 'action_not_requested')
    const file = attachmentList[0]
    if (attachmentList.length !== 1 || file.kind !== 'image' || !canvasAttachmentInScope(file, projectId, canvasId))
      reject('请在本轮只附加一张当前项目的图片作为底图。')
    if (params.intent !== 'image' || params.nodeId !== undefined || params.replaceExisting || params.assetReference !== undefined ||
        params.kind !== undefined || params.blockingForVideoNodeId !== undefined || params.retryAuthorizationId !== undefined ||
        params.targetCanvasId !== undefined && params.targetCanvasId !== canvasId)
      reject('本轮只在当前画布新建一张候选图，不能覆盖、关联其他节点或跨画布生成。')
    if (params.references !== undefined && (!Array.isArray(params.references) || params.references.length))
      reject('底图由程序自动绑定，请省略 references，不要另传图片。')
    if (requestsDoubaoImage(request) && params.vendor !== 'doubao-native-image')
      reject('用户指定了豆包，请使用当前已连接的豆包图生图模型。')
    if (typeof params.prompt !== 'string' || !params.prompt.trim()) reject('请填写完整的图生图提示词。')
  }

  async generate(params: Params, gateway: ProjectGateway, run: (input: GenerateInput) => Generation) {
    const { attachmentList: [file], projectId, canvasId } = this.task
    const { vendor, modelKey, prompt } = params
    const card = this.card
    if (!card || typeof prompt !== 'string' || typeof vendor !== 'string' || typeof modelKey !== 'string')
      reject('请确认资产卡、图生图模型和提示词。')
    const controls = generationModelControls(params.params ?? {})
    if (controls.count !== undefined && controls.count !== 1 && controls.count !== '1') reject('本次仅允许生成一张候选图。')
    const supported = listAvailableModels().some(item => item.vendor === vendor && item.modelKey === modelKey &&
      item.kind === 'image' && item.imageTaskKinds?.includes('image_edit'))
    if (!supported) reject('该图生图模型尚不可用，请在模型与服务中检查连接。')
    if (this.claimed) reject('本轮已经发起生成，请核对原任务，避免重复消耗额度。', 'already_submitted')
    this.claimed = true
    try {
      await checkImage(file, projectId, vendor)
    } catch (error) {
      this.claimed = false
      reject(error instanceof Error && !('code' in error) ? error.message : '底图无法读取，请重新添加。', 'attachment_unavailable')
    }
    if (this.card?.version !== card.version) reject('资产卡已变化，请重新核对后再生成。')
    const result = await run({ projectId, vendor, modelKey, intent: 'image', prompt, title: card.name,
      references: [file.url], params: { ...controls, count: 1 } })
    if (result.status !== 'succeeded') return result
    // Only expose a success reference if the new node really owns this delivery and the attached image.
    const snapshot = await gateway.readDoc(canvasId)
    const node = snapshot.nodes.find(item => item.id === result.nodeId)
    const image = node?.result as GenerationNodeResult | undefined
    if (result.targetCanvasId !== canvasId || result.nodeIds?.length !== 1 || result.nodeIds[0] !== result.nodeId ||
        result.delivery?.status !== 'delivered' || node?.kind !== 'image' || node.references?.length !== 1 ||
        node.references[0] !== file.url || image?.type !== 'image' || !image.url || image.id !== canvasResultId(result.assets?.[0]) ||
        image.url !== result.assets?.[0]?.url || image.provenance?.provider !== vendor || image.provenance.modelKey !== modelKey)
      throw new Error('本轮生成已提交，未能核对画布交付结果，请检查原任务，勿重复生成。')
    return result
  }
}
