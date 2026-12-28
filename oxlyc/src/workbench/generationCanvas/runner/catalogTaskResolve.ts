import { isDesktopRuntime } from '../../../desktop/bridge'
import {
  type BillingModelKind,
  type ModelCatalogModelDto,
  type ModelCatalogVendorDto,
  listWorkbenchModelCatalogModels,
  listWorkbenchModelCatalogVendors,
} from '../../api/modelCatalogApi'
import {
  type TaskKind,
  type TaskRequestDto,
  type TaskResultDto,
} from '../../api/taskApi'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { GenerationProgressPhase } from '../../observability/narrate'
import {
  getGenerationNodeCatalogKind,
  getGenerationNodeExecutionKind,
  isGenerationNodeKind,
  isVideoLikeGenerationNodeKind,
} from '../model/generationNodeKinds'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { resolveArchetypeForModel } from '../../../config/modelArchetypes'
import { currentArchetypeMode } from '../nodes/controls/archetypeMeta'
import { loadUsableVendorKeys, remapArchetypeMode, resolveUsableModelForNode } from './usableVendorModel'
import { isBoundShotBlockingImage } from '../../../../electron/shared/shotBlockingLinks'
import { isDoubaoMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'

export type CatalogTaskActionOptions = {
  blockingCanvasNodes?: readonly GenerationCanvasNode[]
  canvasEdges?: import('../../../../electron/shared/drama/canvasCardImage').CanvasCardScope['edges']
  otherCanvases?: import('../../../../electron/shared/drama/canvasCardImage').CanvasCardScope['otherCanvases']
  videoCards?: readonly import('../../../../electron/shared/drama/videoAssetDirectory').DramaVideoAsset[]
  blockingDiagramUrls?: readonly string[]
  /** The asset library has already prepared the model-facing text and shown it to the user. */
  preservePrompt?: boolean
  origin?: import('./generationOwner').GenerationOrigin
  references?: Partial<ResolvedGenerationReferences>
  /** 用户指定了确切的连接与模型。每次提交前核对该组合，断开时交回用户选择。 */
  requireSelectedVendor?: boolean
  /** 付费守卫令牌：真人确认后铸的 grantId，随 request.extras 下到主进程 runTask 核验消费。 */
  grantId?: string
  /** 提交幂等键（= node run.id）：随 request.extras 下到主进程，让同一次意图提交 at-most-once（不二次下单）。 */
  idempotencyKey?: string
  runTask?: (vendor: string, request: TaskRequestDto) => Promise<TaskResultDto>
  listCatalogModels?: (params: { kind: BillingModelKind; enabled: true; vendorKey?: string; includeImageTaskKinds?: boolean; includeCanvasText?: boolean }) => Promise<ModelCatalogModelDto[]>
  listCatalogVendors?: () => Promise<ModelCatalogVendorDto[]>
  fetchTaskResult?: (payload: {
    shotBlocking4kDelivery?: true
    taskId: string
    projectId?: string
    sceneName?: string
    nodeId?: string
    nodeTitle?: string
    vendor?: string
    taskKind?: TaskKind
    prompt?: string | null
    modelKey?: string | null
  }) => Promise<{ vendor: string; result: TaskResultDto }>
  pollIntervalMs?: number
  pollTimeoutMs?: number
  /** 轮询抖动的随机源（默认 Math.random）。只为让抖动可直测，产品代码不传。 */
  pollRandom?: () => number
  /** S2 进度报告:catalog 任务各阶段回报(phase 经 narrate 翻成人话,治 bug② 卡 30 秒像死了)。 */
  onProgress?: (progress: { phase: GenerationProgressPhase; message: string; taskId?: string; query?: import('./recoverableTimeout').RecoverableTimeoutDetail }) => void
  /** 文本任务逐 token 回调(流式)。仅文本 kind 生效;提供时走流式通道,否则一次性返回。 */
  onTextDelta?: (delta: string) => void
  /** Observe a regular catalog request without replacing its configured provider or mapping. */
  onTextProgress?: (characters: number) => void
  /** 测试注入:替换流式文本执行(默认 runWorkbenchTextTaskStream),避免触网/desktop runtime。 */
  runTextStream?: (
    vendor: string,
    request: TaskRequestDto,
    opts: { onDelta?: (delta: string) => void },
  ) => Promise<TaskResultDto>
}

export function asTrimmedString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function asFiniteNumber(value: unknown): number | undefined {
  const parsed = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN
  return Number.isFinite(parsed) ? parsed : undefined
}

export function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value.map((item) => asTrimmedString(item)).filter(Boolean)
}

export function uniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)))
}

export function resolveTaskArchetype(meta: Record<string, unknown>) {
  const vendor = asTrimmedString(meta.modelVendor) || asTrimmedString(meta.vendor)
  const modelKey = asTrimmedString(meta.modelKey) || asTrimmedString(meta.modelAlias)
  // 本地 ComfyUI workflow 是用户导入的通用图，不是内置档案模型。旧节点可能残留上一模型的
  // meta.archetype，若继续信它，参考图会被投到 archetypeInput 而不是 workflow 的 flat 参数。
  if (vendor === 'comfyui-local') return null
  return resolveArchetypeForModel({
    modelKey,
    modelAlias: asTrimmedString(meta.modelAlias),
    vendorKey: vendor || null,
    meta,
  })
}

export function selectedVendor(node: GenerationCanvasNode): string {
  const meta = node.meta || {}
  return (
    asTrimmedString(meta.modelVendor) ||
    asTrimmedString(meta.vendor) ||
    asTrimmedString(meta.imageModelVendor) ||
    asTrimmedString(meta.videoModelVendor)
  )
}

export function selectedModelKey(node: GenerationCanvasNode): string {
  const meta = node.meta || {}
  return (
    asTrimmedString(meta.modelKey) ||
    asTrimmedString(meta.modelAlias) ||
    asTrimmedString(meta.imageModel) ||
    asTrimmedString(meta.videoModel)
  )
}

function catalogKindForNode(node: GenerationCanvasNode): BillingModelKind {
  return getGenerationNodeCatalogKind(node.kind)
}

export async function resolveExecutableNodeFromCatalog(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions,
): Promise<GenerationCanvasNode> {
  const vendor = selectedVendor(node)
  const modelKey = selectedModelKey(node)
  const nativeDoubao = isDoubaoMediaVendor(vendor)
  const canvasText = vendor === 'updream' && catalogKindForNode(node) === 'text' && modelKey.startsWith('updream-text-')
  if (canvasText) {
    const rows = await (options.listCatalogModels || listWorkbenchModelCatalogModels)({
      kind: 'text', vendorKey: vendor, enabled: true, includeCanvasText: true,
    })
    const selected = rows.find(row => row.enabled && row.modelKey === modelKey && row.vendorKey === vendor)
    const model = (selected?.meta as Record<string, unknown> | undefined)?.updreamModel
    if (!model) throw new Error('当前 Updream 文字模型不可用，请重新连接并同步模型。')
    return { ...node, meta: { ...node.meta, updreamModel: model } }
  }
  if (isBoundShotBlockingImage(node)) {
    const rows = await (options.listCatalogModels || listWorkbenchModelCatalogModels)({
      kind: 'image', vendorKey: vendor, enabled: true, includeImageTaskKinds: true,
    })
    const row = rows.find(model => model.vendorKey === vendor && model.modelKey === modelKey && model.enabled)
    const hasBase = node.meta?.blockingBaseImageNodeId || node.references?.length || readStringArray(node.meta?.referenceImageUrls).length ||
      options.references?.referenceImages?.length || options.references?.orderedReferenceImages?.length
    if (!row?.imageTaskKinds?.includes(hasBase ? 'image_edit' : 'text_to_image'))
      throw new Error('本镜所选生图模型已断开或不支持这一步，请重新选择。')
    // Assistant-created drafts may only store the model identity. Hydrate its current
    // provider profile so the same mode and input slots are used when running from the node.
    const meta = row.meta as Record<string, unknown> | undefined
    const schemaKey = nativeDoubao ? 'nativeMedia' : { 'libtv-live': 'libtvSchema', oiioii: 'oiioiiModel', updream: 'updreamModel', sixhome: 'sixhomeModel', tapnow: 'tapnowModel', xiaoyunque: 'mediaCliModel',
      nadou: 'mediaCliModel', flova: 'creativeModel', skywork: 'creativeModel', runninghub: 'runninghubSchema' }[vendor]
    return schemaKey ? { ...node, meta: { ...node.meta, [schemaKey]: meta?.[schemaKey] } } : node
  }
  if (options.requireSelectedVendor || nativeDoubao) {
    const [usable, models] = await Promise.all([
      loadUsableVendorKeys(options.listCatalogVendors || listWorkbenchModelCatalogVendors),
      (options.listCatalogModels || listWorkbenchModelCatalogModels)({ kind: catalogKindForNode(node), enabled: true }),
    ])
    const selected = models.find(model => model.vendorKey === vendor && model.modelKey === modelKey && model.enabled)
    if (!usable.has(vendor) || !selected) {
      if (nativeDoubao) throw new Error('当前豆包账号未启用此模型，请验证豆包连接并重新选择模型。')
      throw new Error('所选连接或模型已不可用，请重新选择拆解方式。')
    }
    // Headless and bulk tasks may skip the composer's catalog refresh. Use the
    // exact account model and its current controls even for old canvas nodes.
    if (nativeDoubao) return { ...node, meta: { ...node.meta, modelKey, modelVendor: vendor,
      nativeMedia: (selected.meta as Record<string, unknown> | undefined)?.nativeMedia } }
  }

  // Persisted nodes from older builds only have the dynamic archetype ID. Resolve
  // its schema before choosing a task kind, even when the pinned vendor is connected.
  const loadSixhome = vendor === 'sixhome' && (options.listCatalogModels || isDesktopRuntime())
  if ((loadSixhome || ['runninghub', 'oiioii', 'updream', 'tapnow', 'xiaoyunque', 'nadou', 'flova', 'seko', 'skywork'].includes(vendor)) && modelKey) {
    const models = await (options.listCatalogModels || listWorkbenchModelCatalogModels)({ kind: catalogKindForNode(node), enabled: true })
    const model = models.find(model => model.vendorKey === vendor && model.modelKey === modelKey)
    const schemaKey = vendor === 'sixhome' ? 'sixhomeModel'
      : vendor === 'updream' ? 'updreamModel'
      : vendor === 'tapnow' ? 'tapnowModel'
      : ['flova', 'seko', 'skywork'].includes(vendor) ? 'creativeModel' : ['xiaoyunque', 'nadou'].includes(vendor) ? 'mediaCliModel' : vendor === 'oiioii' ? 'oiioiiModel' : 'runninghubSchema'
    const schema = (model?.meta as Record<string, unknown> | undefined)?.[schemaKey]
    if (schema) node = { ...node, meta: { ...node.meta, [schemaKey]: schema } }
  }

  // 没钉供应商也没 modelKey → 交给下游报「请先选择模型」（保持原行为）。
  if (options.requireSelectedVendor || (!vendor && !modelKey)) return node

  // 「可用供应商」需要 catalog runtime；非 Electron 上下文（单测/Web）拿不到 → 退回旧行为：信任钉死的
  // 供应商（无法重解析，但也不该误抛）。能拿到时才进入「断开→自动迁移」新逻辑。
  const listVendors = options.listCatalogVendors || listWorkbenchModelCatalogVendors
  let usable: Set<string> | null
  try {
    usable = await loadUsableVendorKeys(listVendors)
  } catch {
    usable = null
  }
  if (!usable) return node

  // Happy path：钉死的供应商现在仍可用 → 原样执行（绝大多数情况）。
  if (vendor && usable.has(vendor)) return node
  // 钉了供应商但它现在不可用、却又没有 modelKey 可据以重解析 → 直接报清晰错误。
  if (!modelKey) {
    throw new Error(`供应商「${vendor}」已断开，且该节点未记录模型。请重新连接，或在该节点上改选已连接供应商的模型。`)
  }

  const listCatalogModels = options.listCatalogModels || listWorkbenchModelCatalogModels
  let models: ModelCatalogModelDto[]
  try {
    models = await listCatalogModels({ kind: catalogKindForNode(node), enabled: true })
  } catch (error: unknown) {
    const message = error instanceof Error && error.message ? error.message : String(error)
    throw new Error(`模型目录解析失败：${message}`, { cause: error })
  }

  const meta = node.meta || {}
  const modelAlias = asTrimmedString(meta.modelAlias)
  const match = resolveUsableModelForNode({ modelKey, modelAlias, vendor, meta, models, usable })
  if (!match) {
    const sourceArchetype = resolveArchetypeForModel({ modelKey, modelAlias, vendorKey: vendor, meta })
    const brand = sourceArchetype?.label || asTrimmedString(meta.modelLabel) || modelKey
    throw new Error(`当前没有已连接的供应商提供「${brand}」模型。请重新连接原供应商，或在该节点上改选一个已连接供应商的模型。`)
  }

  const resolvedVendor = asTrimmedString(match.vendorKey)
  if (!resolvedVendor) throw new Error(`模型目录缺少 vendorKey：${modelKey}`)
  // 跨档案迁移（family 兜底，如 Seedance kie↔apimart）时把 node.meta.archetype 重映射到目标档案；
  // 同档案（同 id）保持原样（参数槽会按新 vendorKey 自动特化，无需动用户填的值）。
  const sourceArchetype = resolveArchetypeForModel({ modelKey, modelAlias, vendorKey: vendor, meta })
  const targetArchetype = resolveArchetypeForModel({ modelKey: match.modelKey, modelAlias: match.modelAlias, vendorKey: resolvedVendor, meta: match.meta })
  const remappedArchetype = targetArchetype
    ? remapArchetypeMode(sourceArchetype, asTrimmedString((meta.archetype as { modeId?: unknown } | undefined)?.modeId) || undefined, targetArchetype)
    : null

  return {
    ...node,
    meta: {
      ...meta,
      modelKey: asTrimmedString(match.modelKey) || modelKey,
      modelAlias: asTrimmedString(match.modelAlias) || modelKey,
      modelVendor: resolvedVendor,
      vendor: resolvedVendor,
      modelLabel: asTrimmedString(match.labelZh) || modelKey,
      runninghubSchema: (match.meta as Record<string, unknown> | undefined)?.runninghubSchema,
      updreamModel: (match.meta as Record<string, unknown> | undefined)?.updreamModel,
      sixhomeModel: (match.meta as Record<string, unknown> | undefined)?.sixhomeModel,
      oiioiiModel: (match.meta as Record<string, unknown> | undefined)?.oiioiiModel,
      tapnowModel: (match.meta as Record<string, unknown> | undefined)?.tapnowModel,
      creativeModel: (match.meta as Record<string, unknown> | undefined)?.creativeModel,
      mediaCliModel: (match.meta as Record<string, unknown> | undefined)?.mediaCliModel,
      ...(remappedArchetype ? { archetype: remappedArchetype } : {}),
      ...(isVideoLikeGenerationNodeKind(node.kind)
        ? { videoModel: asTrimmedString(match.modelKey) || modelKey, videoModelVendor: resolvedVendor }
        : { imageModel: asTrimmedString(match.modelKey) || modelKey, imageModelVendor: resolvedVendor }),
    },
  }
}

/** The audio composer also supports transcription, whose output is text. */
export function plannedGenerationMedium(node: GenerationCanvasNode) {
  if (!isGenerationNodeKind(node.kind)) return
  const kind = getGenerationNodeExecutionKind(node.kind)
  if (kind === 'image' || kind === 'video') return kind
  if (kind === 'audio' && resolveTaskKind(node, {}) !== 'transcribe') return kind
}

export function resolveTaskKind(node: GenerationCanvasNode, references: Partial<ResolvedGenerationReferences>): TaskKind {
  const executionKind = getGenerationNodeExecutionKind(node.kind)
  const meta = node.meta || {}
  // 认得档案的模型（视频**或图像**）：mapping 桶**显式**由档案声明（当前模式 transportTaskKind 覆盖 > 档案级），
  // 不靠参考启发式猜——否则 Seedance omni（无首帧）会被误判 text_to_video 撞到别的模型；图像档案的文生图/改图
  // taskKind 也得各走各的桶。modelKey 精确路由（findTaskMapping）再保证打到本模型的 mapping。
  if (executionKind === 'video' || executionKind === 'image' || executionKind === 'audio') {
    const archetype = resolveTaskArchetype(meta)
    if (archetype) return currentArchetypeMode(archetype, meta).transportTaskKind ?? archetype.transportTaskKind
  }
  if (executionKind === 'video') {
    const hasFrame = Boolean(
      asTrimmedString(references.firstFrameUrl) ||
      asTrimmedString(references.lastFrameUrl) ||
      (references.referenceImages?.length || 0) > 0,
    )
    return hasFrame ? 'image_to_video' : 'text_to_video'
  }
  if (executionKind === 'image') {
    const hasReference = (references.referenceImages?.length || 0) > 0
    return hasReference ? 'image_edit' : 'text_to_image'
  }
  // C5: 文本节点走 chat（runtime 的 wantedKind=text 分支 → /v1/chat/completions）。
  if (executionKind === 'text') return 'chat'
  // 音频节点档案缺失时的兜底（正常 AUDIO_MODELS 都带档案，走上面的 transportTaskKind）。
  if (executionKind === 'audio') return 'text_to_audio'
  throw new Error(`${node.kind} generation is not implemented yet`)
}
