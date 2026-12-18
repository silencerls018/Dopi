import { sixhomeShot4kDelivery } from '../../../../electron/shared/sixhomeShot4k'
import { videoPromptReferenceMedia } from '../../../../electron/shared/drama/videoCardSubmission'
import { videoPromptWithBlockingEndpoints } from '../../../../electron/shared/shotBlockingVideoPrompt'
import { explicitShotDiagramReferenceUrls, shotBlockingMentionRows, withShotDiagramSpatialInstruction } from '../../../../electron/shared/shotBlockingMentions'
import { shotVideoReferenceMode } from './shotVideoReferenceMode'
import {
  type TaskKind,
  type TaskRequestDto,
  type TaskResultDto,
  fetchWorkbenchTaskResultByVendor,
  runWorkbenchTaskByVendor,
  runWorkbenchTextTaskStream,
} from '../../api/taskApi'
import type {
  GenerationCanvasNode,
  GenerationNodeResult,
} from '../model/generationCanvasTypes'
import type { ResolvedGenerationReferences } from './generationReferenceResolver'
import { narrateDoubaoProgress, narrateProgress, type GenerationProgressPhase, type ProgressNarrationContext } from '../../observability/narrate'
import { specializeArchetypeForVariant } from '../../../config/modelArchetypes'
import { buildArchetypeInputParams, currentArchetypeMode, currentArchetypeVariant, orderedSentVideoReferenceUrls, orderedSentImageReferenceUrls, orderedSentAudioReferenceUrls, orderedSentMediaReferenceUrls } from '../nodes/controls/archetypeMeta'
import { clampVideoDuration } from '../nodes/controls/videoDurationPolicy'
import { checkCrewVideoReferences } from './crewVideoReferences'
import { encodeMention, projectPromptForSend, withoutMentionUrls } from '../../assets/promptMentions'
import { disconnectedMentionUrls } from '../../assets/disconnectedMentions'
import { appendSemanticReferenceDirectives } from './semanticReferencePrompt'
import {
  type CatalogTaskActionOptions,
  asFiniteNumber,
  asTrimmedString,
  readStringArray,
  resolveTaskArchetype,
  resolveExecutableNodeFromCatalog,
  resolveTaskKind,
  selectedModelKey,
  selectedVendor,
  uniqueStrings,
} from './catalogTaskResolve'
import { promptRequiredForNode } from './promptRequirement'
import { elevenLabsPurpose } from '../../../../electron/catalog/elevenLabsSchema'
import { normalizeCatalogTaskResult } from './catalogTaskResultParse'
import { localizeRemoteResultUrl } from './resultAssetLocalization'
import {
  ComfyuiTaskCancelledError,
  isComfyuiCancelRequested,
  isComfyuiVendorKey,
  unwatchComfyuiProgress,
  watchComfyuiProgress,
} from './comfyuiTaskControl'
import { captureGenerationOrigin, originDocument, originSiblingCanvases, type GenerationOrigin } from './generationOwner'
import { assetReferenceTagRegex } from '../../../../electron/shared/assetReferenceName'
import { blockingEditLineArtPrompt, blockingLineArtPrompt, isBlockingDiagram } from '../../../../electron/shared/blockingLineArt'
import { shotBlockingBase } from '../../../../electron/shared/shotBlockingBase'
import { isBoundShotBlockingImage } from '../../../../electron/shared/shotBlockingLinks'
import { promptedImageMode } from '../../../../electron/catalog/promptedImageKinds'
import { canvasImageReceiptId, imageSubmissionOutcomeUnknown, isImageTask } from '../../../../electron/shared/canvasImageReceipt'
import { RecoverableTimeoutError } from './recoverableTimeout'
import { parseVendorErrorFromMessage } from './vendorErrorIpc'
import { blockingDiagramUrls, diagramUrlMatcher, isSceneShotImage, protectShotReferences, videoDiagramIdentities, withoutDiagramChips } from '../../../../electron/shared/blockingVideoReferences'
import { isVideoLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { ShotReferenceError } from './catalogTaskFailure'
import { magicBindings } from '../model/magicReferenceBindings'
import { hasReferenceUpload } from '../nodes/magicReferenceSources'
import { getDesktopBridge } from '../../../desktop/bridge'
import { isDoubaoMediaVendor, isNativeMediaVendor } from '../../../desktop/nativeMediaBridgeTypes'
import { prepareDoubaoReferences } from './doubaoReferences'
import { needsVideoCardInputs, prepareVideoCardInputs } from './videoCardInputs'
import { videoImageCopies } from './videoImageCopies'

// 重导出：实现已拆到 catalogTaskResolve（节点→vendor/model/kind 选择）与
// catalogTaskResultParse（raw/asset/failure/provenance 解析），但 catalogTaskActions
// 对外公共导出面保持不变，外部 import 路径无需改动。
export type { CatalogTaskActionOptions } from './catalogTaskResolve'
export { normalizeCatalogTaskResult } from './catalogTaskResultParse'

const TERMINAL_STATUSES = new Set(['succeeded', 'failed'])

// 任务已提交(付费已发生)后，查结果连续失败多久就放弃轮询、落「可找回」态（不重发，给「重新拉取」入口）。
// 短于此 = 网络抖动，免费重试查询；长于此 = 上游/网络持续不可达，没必要干等到硬超时(视频 20min)空耗。
const POLL_FAILURE_GRACE_MS = 45000

// 走流式文本通道的 kind(与 catalogTaskResultParse 的 TEXT_TASK_KINDS 同语义)。
const TEXT_STREAM_KINDS = new Set<TaskKind>(['chat', 'prompt_refine', 'image_to_prompt'])

// 本地进程/队列后端：codex(`codex exec $imagegen`,官方 smoke 就 ~75s)、本地 ComfyUI 队列(可达数分钟)——
// 都跑在用户机器上,时延本质是「秒级到分钟级」且方差大,不能和「秒级返回的云图像 API」共用 2min 硬超时:
// 否则本地图还在生成就被判超时落「可找回」,用户体验成「Codex 生图拉取步骤超时」(群反馈 2026-07-30 的根因)。
// 判据用 vendor key(稳定:codex-local/comfyui-local 都是 local:// 或本机 127.0.0.1 后端)。
const SLOW_LOCAL_BACKENDS = new Set(['comfyui-local', 'skywork', 'flova', 'seko'])

// 轮询按「后端时延」而非「视频 vs 图像」分档:慢道 = 视频 ∪ 本地进程后端。这样本地生图(codex/comfyui)
// 不再被云 API 的 2min 硬超时腰斩,而 codex 进程真跑完(成功/失败)时 query 立即返回终态、循环自然结束,
// 故放宽硬超时纯为「等它跑完」、不会平白多等(查结果免费、不重发、不二次扣费)。
export function isSlowLaneBackend(kind: TaskKind, vendor: string): boolean {
  return kind === 'text_to_video' || kind === 'image_to_video' || isNativeMediaVendor(vendor) || SLOW_LOCAL_BACKENDS.has(vendor)
}

/** 轮询预算(ms):慢道(视频/本地进程后端)5min 软 / 20min 硬;快道云 API 2min 软=硬。 */
export function resolvePollBudget(kind: TaskKind, vendor: string): { softMs: number; hardMs: number } {
  if (isImageTask(kind)) return { softMs: isSlowLaneBackend(kind, vendor) ? 300000 : 120000, hardMs: Infinity }
  // A project can have several videos waiting for one conversation. The bridge
  // starts its per-video deadline only when that video is actually submitted.
  if (vendor === 'doubao-native-video') return { softMs: 300000, hardMs: Infinity }
  if (vendor === 'flova' || vendor === 'seko') return { softMs: 300000, hardMs: 18_000_000 }
  return isSlowLaneBackend(kind, vendor)
    ? { softMs: 300000, hardMs: 1200000 }
    : { softMs: 120000, hardMs: 120000 }
}

/**
 * 轮询**间隔**(ms)：慢道 3s、快道 1.5s。分档判据复用 isSlowLaneBackend，不另立第二套。
 *
 * 3s 不是拍脑袋：厂商文档明写「将任务查询间隔分散到 3 至 5 秒以上，避免所有任务在同一时刻轮询」
 * （2026-07-31 Seedance 2.0 交付文档 §5.1，见 docs/archive/plan/2026-07-31-seedance-api-contract-reconciliation.md）。
 * 只放慢慢道：视频/本地后端本身就是分钟级，1.5s→3s 用户零感知；云图像是秒级返回的，
 * 拉长立刻被察觉成「慢了」。对所有 vendor 生效——礼貌轮询不是给某一家开的小灶。
 *
 * 无头/MCP 那条循环在主进程（electron/capabilityCore/core.ts），跨进程边界 import 不到这里，
 * 那边是**配对常量、改一处必改另一处**（同 vendorErrorIpc 的 MARKER 约定）。
 */
export function resolvePollIntervalMs(kind: TaskKind, vendor: string): number {
  return isSlowLaneBackend(kind, vendor) ? 3000 : 1500
}

/**
 * 抖动幅度 ±30%。批量生成时最多 8 个节点在同一 tick 起跑（runGenerationNodesBatch 的 worker 池），
 * 不抖动它们就**永远同相位**，对上游状态端点是「每个间隔一次 8 连发」的脉冲——正是上面那份文档
 * 点名要避免的模式。抖动把同一批请求摊进整个间隔窗口。
 */
const POLL_JITTER_RATIO = 0.3

/** 连续 429 的退避封顶(ms)。没有封顶的话久限流会把间隔滚到分钟级，白白拖长「出片了但界面没反应」。 */
const POLL_BACKOFF_CAP_MS = 30000

/**
 * 下一次查询前该等多久 = 基准间隔 × 429 连击退避（2^n），再叠 ±30% 抖动，最后封顶。
 *
 * 以前 429 被空 catch 吞掉、下一轮照原节奏再敲——上游说「太频繁」我们还加倍撞，只会撞得更狠。
 * `random` 注入以便直测（默认 Math.random）。
 */
export function nextPollDelayMs(
  baseMs: number,
  rateLimitStreak: number,
  random: () => number = Math.random,
): number {
  const backoffMs = rateLimitStreak > 0 ? baseMs * 2 ** rateLimitStreak : baseMs
  const jitter = 1 + (random() * 2 - 1) * POLL_JITTER_RATIO
  return Math.max(1, Math.min(Math.round(backoffMs * jitter), POLL_BACKOFF_CAP_MS))
}

/**
 * 这次查询失败是不是「被限流」。优先信 structured（VendorRequestError 经 IPC 标记穿透的事实，
 * 429 → category quota），拿不到再退回文案。**只有它才触发退避**：普通网络抖动退避会平白拖慢出片。
 */
export function isRateLimitedPollError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const structured = parseVendorErrorFromMessage(message)
  if (structured) return structured.httpStatus === 429 || structured.category === 'quota'
  return /(^|\D)429(\D|$)/.test(message) || /rate limit|too many requests/i.test(message)
}

function buildReferenceExtras(
  node: GenerationCanvasNode,
  references: Partial<ResolvedGenerationReferences>,
): Record<string, unknown> {
  const meta = node.meta || {}
  // 面板顺序优先（6home 的尾帧占位边）：面板①必须是请求里的 @图1。
  const referenceImages = uniqueStrings([
    ...readStringArray(meta.referenceImages),
    ...(references.orderedReferenceImages ?? (references.referenceImages || [])),
  ])
  const styleReferenceImages = uniqueStrings([
    ...readStringArray(meta.styleReferenceImages),
    ...(references.styleReferenceImages || []),
  ])
  const characterReferenceImages = uniqueStrings([
    ...readStringArray(meta.characterReferenceImages),
    ...(references.characterReferenceImages || []),
  ])
  const compositionReferenceImages = uniqueStrings([
    ...readStringArray(meta.compositionReferenceImages),
    ...(references.compositionReferenceImages || []),
  ])
  // 认得档案的模型 → renderer 据**当前模式**把参考值打成完整 snake input（含 per-mode enum），放进
  // extras.archetypeInput，runtime 原样铺进 params（M1/M2/M3）。别的模式的残留键根本不进结果（互斥）。
  // 认不出 → 现有无条件带首/尾帧（非档案模型走老路）。
  const archetype = resolveTaskArchetype(meta)
  if (archetype) {
    const archetypeInput = buildArchetypeInputParams(meta, archetype, {
      firstFrameUrl: asTrimmedString(references.firstFrameUrl) || null,
      lastFrameUrl: asTrimmedString(references.lastFrameUrl) || null,
      // 切片1：把画布边产出的实时参考图喂进档案 image 槽（此前只读 meta，边的角色图被丢）。
      // referenceImages 已是 meta.referenceImages + 边超集的去重并集。
      referenceImages,
      // B4：连线进来的视频/音频参考喂进 video_ref/audio_ref 槽（此前只收 meta 上传）。
      referenceVideos: references.referenceVideos || [],
      referenceAudios: references.referenceAudios || [],
    })
    const mode = currentArchetypeMode(archetype, meta)
    // 标准参考面（camelCase firstFrameUrl/lastFrameUrl/referenceImages）**与档案投影并存**——
    // electron 侧的标准键（reference_images/chat_image_parts/image_url…）由它派生，通用中转模板
    // 只认标准键。旧实现档案分支把 firstFrameUrl/lastFrameUrl 丢掉、archetypeInput 独占参考通道 →
    // 中转上撞档案名的模型改图不带图/i2v 首帧到不了 wire（2026-07-24 群反馈根因）。
    // M2 互斥同样约束标准面：首/尾帧只在**当前模式声明了对应槽**时才带（活边优先、meta 兜底），
    // 否则「首帧模式残留尾帧」的 §2 坑2 会从标准键复活（kie 同名 token 渲进 body）。
    const modeHasFirst = (mode.slots || []).some((slot) => slot.kind === 'first_frame')
    const modeHasLast = (mode.slots || []).some((slot) => slot.kind === 'last_frame')
    const firstFrameUrl = modeHasFirst
      ? asTrimmedString(references.firstFrameUrl) || asTrimmedString(meta.firstFrameUrl)
      : ''
    const lastFrameUrl = modeHasLast
      ? asTrimmedString(references.lastFrameUrl) || asTrimmedString(meta.lastFrameUrl)
      : ''
    // 档案图槽的上传住 meta.referenceImageUrls（ARRAY_SLOT_ROUTE.image_ref.metaKey）——它同样必须进
    // 标准面，否则中转 multipart 的 params.reference_images 恒空、0 张图被诚实抛（走查 B 段抓出的
    // 第二个吞点）。同样按当前模式门控（声明了 image_ref 槽才带，防 t2i 残留复活进 chat 回退 body）。
    const modeHasImageArray = (mode.slots || []).some((slot) => slot.kind === 'image_ref')
    const standardReferenceImages = uniqueStrings([
      ...referenceImages,
      ...(modeHasImageArray ? readStringArray(meta.referenceImageUrls) : []),
    ])
    return {
      ...(standardReferenceImages.length ? { referenceImages: standardReferenceImages } : {}),
      ...(firstFrameUrl ? { firstFrameUrl } : {}),
      ...(lastFrameUrl ? { lastFrameUrl } : {}),
      archetypeInput,
      ...(styleReferenceImages.length ? { styleReferenceImages } : {}),
      ...(characterReferenceImages.length ? { characterReferenceImages } : {}),
      ...(compositionReferenceImages.length ? { compositionReferenceImages } : {}),
    }
  }

  const firstFrameUrl = asTrimmedString(references.firstFrameUrl) || asTrimmedString(meta.firstFrameUrl)
  const lastFrameUrl = asTrimmedString(references.lastFrameUrl) || asTrimmedString(meta.lastFrameUrl)
  // 连线进来的视频参考：档案分支喂进 video_ref 槽，**无档案分支此前整个丢掉** ——
  // ComfyUI 导入的工作流正是无档案，于是「补帧 / 视频超分 / 视频去背景」这类图
  // 连了视频也永远收不到（electron 侧 referenceInputParams 据此派生 source_video_url）。
  const referenceVideoUrls = uniqueStrings(references.referenceVideos || [])
  return {
    ...(referenceImages.length ? { referenceImages } : {}),
    ...(referenceVideoUrls.length ? { referenceVideoUrls } : {}),
    ...(firstFrameUrl ? { firstFrameUrl } : {}),
    ...(lastFrameUrl ? { lastFrameUrl } : {}),
    ...(styleReferenceImages.length ? { styleReferenceImages } : {}),
    ...(characterReferenceImages.length ? { characterReferenceImages } : {}),
    ...(compositionReferenceImages.length ? { compositionReferenceImages } : {}),
  }
}

export function buildCatalogTaskRequest(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions = {},
): { vendor: string; request: TaskRequestDto } {
  return prepareCatalogTaskRequest(prepareCatalogMedia(node, options), options)
}

function prepareCatalogMedia(node: GenerationCanvasNode, options: CatalogTaskActionOptions) {
  const origin = options.origin ?? captureGenerationOrigin(node.title)
  if (options.references?.pendingShotEndpoint) throw new ShotReferenceError('已关联的起止站位图尚未就绪。请等待站位图生成后再生成视频。')
  const endpointUrls = options.references?.connectedDiagramUrls?.length || node.meta?.shotBlockingReferenceMentions === true ?
    shotBlockingMentionRows(node,options.blockingCanvasNodes ?? []).map(row => row.url) : []
  const registeredDiagrams = isVideoLikeGenerationNodeKind(node.kind) ?
    blockingDiagramUrls([...(options.blockingDiagramUrls ?? []),...endpointUrls],options.blockingCanvasNodes ?? []) : undefined
  // Submission may race the editor's delayed refresh after a canvas switch.
  // Never send a removed source or silently swap it for a different file.
  let otherCanvases = options.otherCanvases
  if (node.kind === 'video' && origin.projectId && origin.canvasId) {
    for (const binding of magicBindings(node)) {
      if (!binding.canvasId || binding.canvasId === origin.canvasId || binding.canvasId === 'project-assets' ||
        registeredDiagrams?.includes(binding.url) || !hasReferenceUpload(node, binding.url)) continue
      otherCanvases ??= originSiblingCanvases(origin)
      const owner = otherCanvases.find(canvas => canvas.id === binding.canvasId)
      const source = owner?.nodes.find(row => row.id === binding.nodeId)
      if ((source?.result as { url?: string } | undefined)?.url !== binding.url) {
        throw new ShotReferenceError(`「${binding.name}」的来源已删除或更换，请核对参考素材后再生成。`)
      }
    }
  }
  const videoDiagrams = registeredDiagrams ? videoDiagramIdentities(node.prompt ?? '',node.meta,registeredDiagrams,origin.canvasId) : undefined
  const explicitDiagrams = registeredDiagrams ? uniqueStrings([
    ...explicitShotDiagramReferenceUrls(node.prompt ?? '',registeredDiagrams),
    ...(options.references?.connectedDiagramUrls ?? []).filter(url => registeredDiagrams.includes(url)),
  ]) : []
  const excludedDiagrams = videoDiagrams?.filter(url => !explicitDiagrams.includes(url))
  if (videoDiagrams) {
    const prompt = withoutDiagramChips(node.prompt ?? '', excludedDiagrams ?? [], explicitDiagrams)
    if (prompt !== node.prompt) node = { ...node, prompt }
  }
  if (node.kind==='video' && node.prompt && options.blockingCanvasNodes && explicitDiagrams.length) {
    const prompt=videoPromptWithBlockingEndpoints(node.prompt,node,options.blockingCanvasNodes,explicitDiagrams)
    if (prompt!==node.prompt) node={...node,prompt}
  }
  // Keep the draft recoverable. Strip disconnected markers from the request copy
  // before card resolution and the required-prompt check, using the editor's rules.
  if (node.prompt?.includes('@[asset:')) {
    const missing = disconnectedMentionUrls(node, [], options.references)
    if (missing.length) node = { ...node, prompt: withoutMentionUrls(node.prompt, new Set(missing)) }
  }
  const hasCard = needsVideoCardInputs(node, options.references)
  const cardCanvas = hasCard && (!options.blockingCanvasNodes || !options.canvasEdges) ? originDocument(origin) : undefined
  const cardNodes = options.blockingCanvasNodes ?? cardCanvas?.nodes
  const cardInputs = (hasCard || node.meta?.verifyVideoCardMentions === true ||
    (isVideoLikeGenerationNodeKind(node.kind) && videoPromptReferenceMedia(node.prompt ?? '').length > 0))
    ? prepareVideoCardInputs(node, options.references ?? {}, origin.projectId, options.videoCards ?? [],
      hasCard ? { nodes: cardNodes ?? [], edges: options.canvasEdges ?? cardCanvas?.edges, canvasId: origin.canvasId, targetId: node.id,
        otherCanvases: otherCanvases ?? originSiblingCanvases(origin),
        diagramUrls: blockingDiagramUrls(registeredDiagrams ?? [], cardNodes ?? []) } : undefined) : undefined
  if (cardInputs) node = cardInputs.node
  return { node, origin, videoDiagrams, explicitDiagrams, excludedDiagrams, cardInputs, hasCard }
}

function prepareCatalogTaskRequest(
  { node, origin, videoDiagrams, explicitDiagrams, excludedDiagrams, cardInputs, hasCard }: ReturnType<typeof prepareCatalogMedia>,
  options: CatalogTaskActionOptions,
  verifiedShotBase?: GenerationNodeResult,
  copies?: Awaited<ReturnType<typeof videoImageCopies>>,
): { vendor: string; request: TaskRequestDto } {
  if (copies) node = copies.node
  const vendor = selectedVendor(node)
  if (!vendor) throw new Error('请先在模型管理里选择一个可用模型')
  const panelImages = copies?.references.orderedReferenceImages ?? options.references?.orderedReferenceImages ?? options.references?.referenceImages
  const selectedImages = uniqueStrings([...(panelImages ?? []), ...readStringArray(node.meta?.referenceImageUrls)])
  const picked = selectedImages.length ? selectedImages : node.references
  const base = shotBlockingBase(options.blockingCanvasNodes ?? [], node, origin.canvasId, picked, verifiedShotBase)
  if (node.meta?.shotBlockingReuse && !base) throw new Error('本镜正在复用前镜。要改图，请在参考图槽中选择底图。')
  if (isBoundShotBlockingImage(node)) {
    const archetype = resolveTaskArchetype(node.meta ?? {})
    if (archetype) {
      const mode = promptedImageMode(archetype, base ? 'image_edit' : 'text_to_image', base?.urls.length ?? 0)
      if (!mode) throw new Error('所选模型没有支持本镜参考图数量的生图模式。')
      node = { ...node, meta: { ...node.meta, ...(base && { referenceImageUrls: base.urls }),
        ...(mode.params.some(control => control.key === 'count') && { count: 1 }),
        archetype: { ...node.meta?.archetype as Record<string,unknown>, id: archetype.id, modeId: mode.id } } }
    }
  }
  const modelKey = selectedModelKey(node)
  if (!modelKey) throw new Error('请先选择模型')
  // Keep the video prompt's formatting while still projecting live media mentions.
  const preserveWhitespace = vendor === 'doubao-native-video'
  const rawPrompt = options.preservePrompt || preserveWhitespace ? node.prompt ?? '' : asTrimmedString(node.prompt)
  // 需不需要提示词按模型派生（promptRequirement 单源）：处理类 ComfyUI 工作流（去背景/超分/补帧）
  // 本就没有提示词槽，此前这里无条件抛一句英文 'prompt is required' 把整类工作流堵死。
  if (!rawPrompt.trim() && promptRequiredForNode(node, vendor)) throw new Error('请先写点提示词再生成。')

  let references = base ? { referenceImages: base.urls, orderedReferenceImages: base.urls } as Partial<ResolvedGenerationReferences> :
    copies?.references ?? cardInputs?.references ?? options.references ?? {}
  const originalMeta = node.meta || {}
  const meta: Record<string, unknown> = { ...originalMeta }
  const durationArchetype = resolveTaskArchetype(meta)
  if (isDoubaoMediaVendor(vendor)) references = prepareDoubaoReferences(vendor, meta, references, picked, durationArchetype)
  if (explicitDiagrams.length) {
    const frames = { firstFrameUrl: references.firstFrameUrl || meta.firstFrameUrl, lastFrameUrl: references.lastFrameUrl || meta.lastFrameUrl }
    if ([frames.firstFrameUrl, frames.lastFrameUrl].some(url => typeof url === 'string' && explicitDiagrams.includes(url)))
      throw new ShotReferenceError('首帧或尾帧使用了人物站位图。请在普通图片参考槽引用它，首尾帧请选择实际镜头画面。')
    if (!durationArchetype) throw new ShotReferenceError('请先选择支持普通图片参考的视频模型。')
    const selected = meta.archetype as {id?:string;modeId?:string} | undefined
    const mode = shotVideoReferenceMode(durationArchetype,meta,frames)
    if (!mode)
      throw new ShotReferenceError('站位图需要普通图片参考槽。请切换到支持多图参考的模式，首帧和尾帧须使用实际镜头画面。')
    meta.archetype = {...selected,id:durationArchetype.id,modeId:mode.id}
    const existing = uniqueStrings([
      ...readStringArray(meta.referenceImages), ...(references.orderedReferenceImages ?? references.referenceImages ?? []),
      ...readStringArray(meta.referenceImageUrls),
    ])
    const order = uniqueStrings([...existing, ...explicitDiagrams])
    const slot = mode.slots.find(slot => slot.kind === 'image_ref')
    if (slot && slot.max > 0 && order.length > slot.max)
      throw new ShotReferenceError('参考槽已满，无法同时发送人物、场景和站位图片。请调整参考图数量后再生成。')
    references = {...references,referenceImages:order,orderedReferenceImages:order}
    meta.referenceImages = order
    meta.referenceImageUrls = order
  }
  if (durationArchetype) {
    const variant = currentArchetypeVariant(durationArchetype, meta)
    const durationMode = currentArchetypeMode(specializeArchetypeForVariant(durationArchetype, variant?.id), meta)
    if (elevenLabsPurpose(meta) && durationMode.slots.some(slot => slot.kind === 'audio_ref')) {
      const audios = uniqueStrings([...(references.referenceAudios || []), ...readStringArray(meta.referenceAudioUrls)])
      if (audios.length !== 1) throw new Error('请连接或上传一个输入音频；每次只能处理一个。')
    }
    // Shot timings can suggest an initial duration. Submit the node setting within the model's own range.
    for (const control of durationMode.params) {
      if (!(control.key in meta)) continue
      const clamped = clampVideoDuration(control, meta[control.key])
      if (typeof clamped === 'number') meta[control.key] = clamped
      if (vendor === 'runninghub' && control.optional && (meta[control.key] === '' || meta[control.key] === null)) delete meta[control.key]
    }
  }
  const requestNode = meta === originalMeta ? node : { ...node, meta }
  const kind = resolveTaskKind(requestNode, references)
  if (base && kind !== 'image_edit') throw new Error('前镜站位图尚未进入图生图模式，请核对模型。')
  const isShotImage = !base && (kind === 'image_edit' || kind === 'text_to_image') && isSceneShotImage(node)
  const diagrams = videoDiagrams ?? (isShotImage ? options.blockingDiagramUrls : undefined)
  // @ 内联引用投影(R6 单源 · option 2):把 prompt 里的 @[asset:url] 标记转成 @imageN，
  // N = url 在「连线在前+上传」有序数组里的位置——**与实际发送的 reference_image 数组逐位一致**。此前只读
  // meta.referenceImageUrls，把连线进来的参考图当成「不在数组里」直接把 @ 标记删成空串（连线图 @ 不到/被
  // 删空的根因）。纯文字 prompt 无标记 → 原样(no-op)。无档案模型回退旧口径（仅上传）。
  const promptRefArchetype = resolveTaskArchetype(meta)
  const sentReferenceExtras = buildReferenceExtras(requestNode, references)
  // @ 投影用的有序图片列表：**面板顺序优先**（references.orderedReferenceImages，6home 的尾帧占位边
  // 会让「边在前」的合并顺序与面板反序 → 面板① ≠ 请求@图1）；没有这个字段的档案沿用旧口径，一字不变。
  const orderedReferenceUrls = promptRefArchetype
    ? orderedSentImageReferenceUrls(meta, promptRefArchetype, references.orderedReferenceImages ?? (references.referenceImages || []))
    : meta.crewKey && Array.isArray(sentReferenceExtras.referenceImages)
      ? readStringArray(sentReferenceExtras.referenceImages) : readStringArray(meta.referenceImageUrls)
  const slots = promptRefArchetype ? currentArchetypeMode(promptRefArchetype, meta).slots : []
  const frameUrls = slots.flatMap(slot => {
    if (slot.kind === 'first_frame') return [asTrimmedString(references.firstFrameUrl) || asTrimmedString(meta.firstFrameUrl)]
    if (slot.kind === 'last_frame') return [asTrimmedString(references.lastFrameUrl) || asTrimmedString(meta.lastFrameUrl)]
    return []
  }).filter(Boolean)
  const acceptedImages = copies?.accepted(orderedReferenceUrls) ?? orderedReferenceUrls
  if (node.kind === 'video') {
    checkCrewVideoReferences(rawPrompt, meta, acceptedImages, asTrimmedString(sentReferenceExtras.firstFrameUrl), asTrimmedString(sentReferenceExtras.lastFrameUrl))
  }
  if (videoDiagrams?.length && frameUrls.some(diagramUrlMatcher(videoDiagrams)))
    throw new ShotReferenceError('首帧或尾帧使用了人物站位图。请在普通图片参考槽引用它，首尾帧请选择实际镜头画面。')
  for (const [url, name] of cardInputs?.images ?? []) {
    if (!(acceptedImages.length ? acceptedImages : frameUrls).includes(url))
      throw new ShotReferenceError(`「${name}」未进入当前模型的图片参考槽。请检查参考图数量和模型模式，再生成视频。`)
  }
  const semanticReferenceUrls = promptRefArchetype
    ? orderedReferenceUrls
    : uniqueStrings([...readStringArray(meta.referenceImages), ...(references.referenceImages || [])])
  const directorBindings = Array.isArray(meta.directorReferenceBindings)
    ? meta.directorReferenceBindings.flatMap((item) => {
        if (!item || typeof item !== 'object' || Array.isArray(item)) return []
        const row = item as Record<string, unknown>
        const tag = asTrimmedString(row.tag)
        const assetId = asTrimmedString(row.assetId)
        return tag && assetId ? [{ tag, assetId, url: asTrimmedString(row.url) }] : []
      })
    : []
  // @ 提及的标签按**档案**走：6home 认 @图N / @音频N（线上会校验 @ 引用，写法不对直接拒），
  // 其余档案沿用英文 kind（@imageN / @audioN）——缺省行为一个字不变。
  const mentionLabels = promptRefArchetype?.mentionLabels
  const imageMentionLabel = mentionLabels?.image ?? 'image'
  let projectedPrompt = rawPrompt
  for (const binding of directorBindings) {
    const url = references.referenceImageAssets?.find((asset) => asset.assetId === binding.assetId)?.url || binding.url
    if (!url) {
      if (!isVideoLikeGenerationNodeKind(node.kind)) throw new Error(`资产 ${binding.tag} 尚无可用图片，请先完成该美术资产`)
      projectedPrompt = projectedPrompt.replace(assetReferenceTagRegex(), tag => tag === binding.tag ? tag.slice(1) : tag)
      continue
    }
    const index = orderedReferenceUrls.indexOf(copies?.canonical(url) ?? url)
    if (index < 0) throw new Error(`资产 ${binding.tag} 未进入当前模型的图片参考槽`)
    // 导演交付时保存的是稳定逻辑标签（如 @雨夜窗前场景图），PromptEditor 持久化后则会把同一引用
    // 写成 @[asset:url]雨夜窗前场景图。两者是同一资产的两种表示，不能只查逻辑标签，否则正常的
    // mention chip 会被误判为缺失并在请求发给供应商前拦截。按 assetId 找到实际图片后，同时兼容两种
    // 表示；仍要求合计恰好一次，避免无条件放行缺失或重复引用。
    const mention = encodeMention(url)
    const tagOccurrences = projectedPrompt.split(binding.tag).length - 1
    const mentionOccurrences = projectedPrompt.split(mention).length - 1
    if (tagOccurrences + mentionOccurrences !== 1) {
      throw new Error(`资产标签 ${binding.tag} 必须在“有效参考”中恰好出现一次`)
    }
    if (tagOccurrences === 1) projectedPrompt = projectedPrompt.replace(binding.tag, `@${imageMentionLabel}${index + 1}`)
  }
  // @ 投影的视频/音频列表：**与上传侧同源**（槽位：连线在前、上传在后、截到上限）→ @videoN/@audioN
  // 编号与实际发送的数组逐位一致。以前这里只喂「连线解析」列表，手动上传的音频不在其中 → 音频照常上传，
  // 但提示词里的 @[asset:...] 标记被当孤儿 chip 删掉，上游收到的提示词里音频引用消失
  // （2026-11-01 用户实测：6home 任务页里音频变成一行孤立的 @音频1，和画布对不上）。
  const orderedVideoUrls = promptRefArchetype
    ? vendor === 'sixhome'
      ? orderedSentMediaReferenceUrls(meta, promptRefArchetype, 'video', references.referenceVideos || [])
      : orderedSentVideoReferenceUrls(meta, promptRefArchetype, references.referenceVideos || [])
    : uniqueStrings([...(references.referenceVideos || []), ...readStringArray(meta.referenceVideoUrls)])
  if (!orderedVideoUrls.length && slots.some(slot => slot.kind === 'source_video')) {
    const source = references.referenceVideos?.[0] || asTrimmedString(meta.sourceVideoUrl)
    if (source) orderedVideoUrls.push(source)
  }
  const orderedAudioUrls = promptRefArchetype
    ? vendor === 'sixhome'
      ? orderedSentMediaReferenceUrls(meta, promptRefArchetype, 'audio', references.referenceAudios || [])
      : orderedSentAudioReferenceUrls(meta, promptRefArchetype, references.referenceAudios || [])
    : uniqueStrings([...(references.referenceAudios || []), ...readStringArray(meta.referenceAudioUrls)])
  if (isVideoLikeGenerationNodeKind(node.kind) && (hasCard || directorBindings.length)) {
    const counts = { first_frame: Number(!!(references.firstFrameUrl || meta.firstFrameUrl)),
      last_frame: Number(!!(references.lastFrameUrl || meta.lastFrameUrl)), image_ref: orderedReferenceUrls.length,
      video_ref: orderedVideoUrls.length, source_video: orderedVideoUrls.length, audio_ref: orderedAudioUrls.length }
    for (const slot of slots) if (counts[slot.kind] < slot.min)
      throw new ShotReferenceError(`当前视频模式的「${slot.label}」参考槽至少需要 ${slot.min} 个可用素材，请先选择文件。`)
  }
  if (cardInputs) {
    const sent = new Set([...acceptedImages, ...frameUrls, ...orderedVideoUrls, ...orderedAudioUrls])
    for (const url of cardInputs.mentions) if (!sent.has(url))
      throw new ShotReferenceError(`提示词中的参考素材「${url.split('/').pop()}」尚未关联，请先在参考槽选择该素材。`)
  }
  const preservePrompt = options.preservePrompt && !cardInputs && !explicitDiagrams.length
  if (copies) projectedPrompt = copies.project(projectedPrompt)
  const prompt = preservePrompt ? rawPrompt : projectPromptForSend(
    diagrams?.length ? withoutDiagramChips(projectedPrompt, excludedDiagrams ?? diagrams, explicitDiagrams) : projectedPrompt,
    orderedReferenceUrls.length ? orderedReferenceUrls : frameUrls,
    orderedVideoUrls,
    orderedAudioUrls,
    mentionLabels,
    preserveWhitespace,
  )
  // 站位构图参考：出关键帧时把 staging 灰模图当「构图蓝图」而非编辑底图——照站位/姿势/机位，
  // 但写实重渲染，别照搬灰模 3D 外观（评测发现 image_edit 直喂会出 CGI 感）。只对图像生成加。
  const stagingPrompt =
    references.stagingComposition && (kind === 'text_to_image' || kind === 'image_edit')
      ? `${prompt}\n\n（构图参考仅用于确定人物站位、各自姿势和镜头机位；请据此完全写实地重新渲染人物与场景——真实皮肤/衣物/光影，不要保留参考图里灰色人偶或 3D 渲染的外观。）`
      : prompt
  const diagram = diagramUrlMatcher(diagrams ?? [])
  const visualReferences = diagrams?.length ? {
    styleReferenceImages: references.styleReferenceImages?.filter(url => !diagram(url)),
    compositionReferenceImages: references.compositionReferenceImages?.filter(url => !diagram(url)),
  } : references
  const finalPrompt = preservePrompt ? rawPrompt : appendSemanticReferenceDirectives(stagingPrompt, semanticReferenceUrls, visualReferences, imageMentionLabel)
  const width = asFiniteNumber(meta.width)
  const height = asFiniteNumber(meta.height)
  const steps = asFiniteNumber(meta.steps)
  const cfgScale = asFiniteNumber(meta.cfgScale)
  const seed = typeof meta.seed === 'string' && !meta.seed.trim() ? undefined : asFiniteNumber(meta.seed)
  const requestMeta = { ...meta }
  // Crew receipts contain complete archived prompts and reference descriptions, including pre-edit text.
  for (const key of Object.keys(requestMeta)) if (/^crew[A-Z]/u.test(key)) delete requestMeta[key]
  // Keep native settings in the node when switching modes, but send only this mode's supported controls.
  if (durationArchetype && (meta.nativeMedia || isDoubaoMediaVendor(vendor))) {
    const nativeKeys = new Set(currentArchetypeMode(durationArchetype, meta).params.map(control => control.key))
    for (const key of Object.keys(requestMeta)) if (key.startsWith('native_') && !nativeKeys.has(key)) delete requestMeta[key]
  }
  // Clone receipts and source URLs belong to the canvas, not generation requests.
  delete requestMeta.magicReferencePendingChoices
  delete requestMeta.canvasTitleOverride
  delete requestMeta.videoDurationFromTitle
  delete requestMeta.pendingAspectRatio
  delete requestMeta.linkedImageAspectRatio
  delete requestMeta.magicReferenceBindings
  delete requestMeta.videoAssetBindings
  delete requestMeta.directorReferenceBindings
  delete requestMeta.verifyVideoCardMentions
  delete requestMeta.shotBlockingDiagramRefs
  delete requestMeta.shotBlockingCueLine
  delete requestMeta.shotBlockingEndpoints
  delete requestMeta.shotBlockingRemovedReferenceUrls
  delete requestMeta.shotBlockingWhiteBase
  delete requestMeta.shotBlocking4kDelivery
  delete requestMeta.sceneBlockingPlanPrompt
  delete requestMeta.automaticMagicReferences
  delete requestMeta.elevenLabsClone
  delete requestMeta.elevenLabsVoiceMode
  delete requestMeta.audioRangeSource

  const request: TaskRequestDto = {
    kind,
    prompt: base ? (vendor === 'sixhome' ? blockingEditLineArtPrompt(rawPrompt) : rawPrompt) :
      (kind === 'text_to_image' || kind === 'image_edit') && isBlockingDiagram(node.meta) ? blockingLineArtPrompt(finalPrompt) : finalPrompt,
    ...(typeof seed === 'number' ? { seed } : {}),
    ...(typeof width === 'number' ? { width } : {}),
    ...(typeof height === 'number' ? { height } : {}),
    ...(typeof steps === 'number' ? { steps } : {}),
    ...(typeof cfgScale === 'number' ? { cfgScale } : {}),
    extras: {
      ...requestMeta,
      ...(origin.projectId ? { projectId: origin.projectId } : {}),
      ...(origin.sceneName ? { sceneCanvasId: origin.canvasId, sceneName: origin.sceneName } : {}),
      nodeTitle: origin.nodeTitle,
      modelKey,
      modelAlias: asTrimmedString(meta.modelAlias) || modelKey,
      nodeId: node.id,
      nodeKind: node.kind,
      // 厂商出片与本地下载是两个阶段：先登记远端成功结果，再由节点显示下载进度/仅重试下载。
      // 防止下载网络波动被误报成生成失败，更不能因此重新向模型下单。
      deferAssetLocalization: true,
      // 付费守卫令牌：随 extras 下到主进程 runTask 核验消费（无则主进程拦截）。
      ...(options.grantId ? { grantId: options.grantId } : {}),
      // 提交幂等键：随 extras 下到主进程 runTask，同键提交内核 at-most-once（堵「丢回执→重试→二次下单」）。
      ...(options.idempotencyKey ? { idempotencyKey: options.idempotencyKey } : {}),
      // S8 缓存语义:节点血统里已出过图(result 或 history,含「基于此重生成」副本)→
      // 再点生成=用户要重抽 → 强制重跑绕指纹缓存;首次生成/批量补跑同配方命中缓存
      // 秒回零花费(防双击/重复受理重复扣费)。路由旗标,不进指纹。
      ...(node.result || (node.history && node.history.length > 0) ? { forceRerun: true } : {}),
      ...sentReferenceExtras,
      ...(base && { referenceImageUrls: base.urls }),
      ...(base && vendor === 'sixhome' && { shotBlockingWhiteBase: true }),
    },
  }
  if (diagrams?.length) {
    const imageSlots = slots.filter(slot => slot.kind === 'image_ref')
    // Some i2v archetypes pack the ordered first/last pair into one image_urls slot.
    const mode = promptRefArchetype && currentArchetypeMode(promptRefArchetype, meta)
    const frameArray = !isShotImage && (mode?.intent === 'single' || mode?.intent === 'firstlast') && imageSlots.length > 0
    const frames = isShotImage ? [] : frameArray ? orderedReferenceUrls : slots.length ? frameUrls : undefined
    const imageOrder = orderedReferenceUrls.length ? orderedReferenceUrls : frameUrls.length ? frameUrls : semanticReferenceUrls
    const minimumImages = Math.max(0, ...imageSlots.map(slot => slot.min ?? 0),
      (kind === 'image_to_video' || kind === 'image_edit') && !orderedVideoUrls.length && !orderedAudioUrls.length && !frames?.length ? 1 : 0)
    try {
      Object.assign(request, protectShotReferences(finalPrompt, request.extras!, {
        diagramUrls: diagrams, explicitDiagramUrls:explicitDiagrams, imageOrder, frames, minimumImages,
        ...(explicitDiagrams.length > 0 && {checkFrameParameters:true}),
      }))
    } catch (error) {
      throw new ShotReferenceError(error instanceof Error ? error.message : '请检查镜头参考图。')
    }
  }
  if(node.kind==='video' && !explicitDiagrams.length && options.blockingCanvasNodes && request.prompt)
    request.prompt=videoPromptWithBlockingEndpoints(request.prompt,node,options.blockingCanvasNodes)
  if (explicitDiagrams.length && request.prompt) request.prompt = withShotDiagramSpatialInstruction(request.prompt)
  return { vendor, request }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => globalThis.setTimeout(resolve, ms))
}

export async function waitForCatalogTaskResult(
  vendor: string,
  request: TaskRequestDto,
  initialResult: TaskResultDto,
  options: CatalogTaskActionOptions,
): Promise<TaskResultDto> {
  if (TERMINAL_STATUSES.has(initialResult.status)) return initialResult
  // 基准间隔按后端分档（慢道 3s / 快道 1.5s，见 resolvePollIntervalMs）；每轮实际等待还要叠
  // 429 退避与 ±30% 抖动（nextPollDelayMs）。options.pollIntervalMs 覆盖时仍走抖动/退避，
  // 但测试给 1ms 时抖动后仍是 1ms 量级，不影响既有用例。
  const pollIntervalMs = options.pollIntervalMs ?? resolvePollIntervalMs(request.kind, vendor)
  // 超过 soft 只更新提示。图片在平台继续排队或执行时始终查询原任务。
  // 其他任务保留原有的找回时限；pollTimeoutMs 用于显式覆盖。
  const budget = resolvePollBudget(request.kind, vendor)
  const softTimeoutMs = options.pollTimeoutMs ?? budget.softMs
  const hardTimeoutMs = options.pollTimeoutMs ?? budget.hardMs
  const startedAt = Date.now()
  const fetchResult = options.fetchTaskResult || fetchWorkbenchTaskResultByVendor
  const delivery = sixhomeShot4kDelivery(vendor,request) ? {shotBlocking4kDelivery:true as const} : {}

  // ⚠️ 钱安全铁律：到这里 runTask 已成功、付费已发生(initialResult.id 是真任务)。本轮询【只查不提交】，
  // 且查结果失败【绝不】能冒泡出去——否则会落进外层 runGenerationNode 的重试循环重新 runTask 二次扣费
  // (单确认最多 ×3/节点、批量再乘节点数 = 用户报「平台冒出很多视频、被扣费」的根因)。查结果是免费的：
  // 抖动就免费重试查询；持续失败超 grace(或到硬超时) → 落可找回态(不重发)。recoverable 在外层不触发重试。
  const recoverableTimeout = (reason?: string) => new RecoverableTimeoutError({
    ...delivery,
    taskId: initialResult.id,
    vendor,
    taskKind: request.kind,
    modelKey: asTrimmedString(request.extras?.modelKey),
  }, reason)
  let current = initialResult
  let pollFailureStreakStartedAt: number | null = null
  /**
   * 最后一次查询失败的原因（落可找回态时带给用户）。
   *
   * **只对 6home 生效**：6home 的会话失效（cookie 过期）会让后续查询全部失败，报「会话已失效，请重新登录」
   * 比报「超时」可处置。其余供应商沿用原来的通用超时文案——不因为这次 6home 接入而改动它们的报错口径。
   */
  let lastPollError = ''
  const carriesPollFailureReason = vendor === 'sixhome'
  const doubao = isDoubaoMediaVendor(vendor)
  // 连续被限流的次数 → 指数退避的指数。查成功或换成别的失败原因即复位。
  let rateLimitStreak = 0
  const nodeId = asTrimmedString(request.extras?.nodeId)
  while (!TERMINAL_STATUSES.has(current.status)) {
    // P 轨遮罩取消：/interrupt 已发（免费幂等），这里把免费轮询也即刻停掉，不等 20min 硬超时。
    if (options.idempotencyKey && isComfyuiCancelRequested(options.idempotencyKey)) throw new ComfyuiTaskCancelledError()
    const elapsedMs = Date.now() - startedAt
    if (elapsedMs > hardTimeoutMs) {
      // 超时≠失败：上游可能仍在跑/已出片 → 抛可找回错误，节点落 recoverable，给「重新拉取」入口。
      // 查询本身一直失败的话把原因带上（「会话已失效」比「超时」可处置）。
      throw recoverableTimeout(lastPollError || undefined)
    }
    // S2:每个轮询 tick 回报进度(人话 + 已等秒数),不再静默吞掉 status。软超时后切「仍在生成·已超常规时长」。
    const overSoft = elapsedMs > softTimeoutMs
    const detail = doubao ? current.raw as { doubaoProgress?: unknown; fail_reason?: string } | null : null
    if (detail?.doubaoProgress === 'paused') throw recoverableTimeout(detail.fail_reason)
    const phase = doubao && current.status === 'queued' ? 'queued' : overSoft ? 'still-generating' : 'generating'
    options.onProgress?.({
      phase,
      message: narrateDoubaoProgress(doubao && pollFailureStreakStartedAt != null ? 'checking' : detail?.doubaoProgress, elapsedMs)
        ?? narrateProgress(phase, { elapsedMs }),
      taskId: initialResult.id,
    })
    await delay(nextPollDelayMs(pollIntervalMs, rateLimitStreak, options.pollRandom))
    try {
      const response = await fetchResult({
        ...delivery,
        taskId: initialResult.id,
        ...(options.origin && { projectId: options.origin.projectId, sceneName: options.origin.sceneName, nodeTitle: options.origin.nodeTitle, nodeId }),
        vendor,
        taskKind: request.kind,
        prompt: request.prompt,
        modelKey: asTrimmedString(request.extras?.modelKey) || null,
      })
      current = response.result
      pollFailureStreakStartedAt = null // 查成功 → 重置失败连击计数
      rateLimitStreak = 0
    } catch (error) {
      // 查结果失败：免费重试(下一轮再查)，绝不冒泡触发重发。持续失败超 grace 或已到硬超时 → 落可找回。
      // 被限流才累计退避；别的失败（网络抖动等）复位，否则一次抖动就把间隔滚上去、白拖出片。
      rateLimitStreak = isRateLimitedPollError(error) ? rateLimitStreak + 1 : 0
      const now = Date.now()
      if (pollFailureStreakStartedAt == null) pollFailureStreakStartedAt = now
      // 最后一次失败的原因（如「6home 会话已失效」）要带进可找回态——只说「超时」用户没法处置。
      // 仅 6home 采集：其余供应商的报错口径不因这次 6home 接入而改变。
      if (carriesPollFailureReason) {
        lastPollError = error instanceof Error && error.message ? error.message : String(error || '')
      }
      if (now - pollFailureStreakStartedAt > POLL_FAILURE_GRACE_MS || now - startedAt > hardTimeoutMs) {
        throw recoverableTimeout(lastPollError)
      }
      // 仍在 grace 内：回报「仍在生成」(对用户=后台还在等)，继续下一轮免费查询。
      options.onProgress?.({
        phase: 'still-generating',
        message: (doubao && narrateDoubaoProgress('checking', now - startedAt)) || narrateProgress('still-generating', { elapsedMs: now - startedAt }),
        taskId: initialResult.id,
      })
    }
  }
  return current
}

/** Local catalog and scene reads shared by the cost preview and the paid submission. */
export async function resolveCatalogTaskRequest(
  node: GenerationCanvasNode,
  options: CatalogTaskActionOptions & { origin: GenerationOrigin },
) {
  const executableNode = await resolveExecutableNodeFromCatalog(node, options)
  if (!options.videoCards && needsVideoCardInputs(executableNode, options.references)) {
    const cards = await getDesktopBridge()?.dramaAssets?.videoAssetDirectory?.(options.origin.projectId)
    options = { ...options, videoCards: cards ?? [] }
  }
  let verifiedBase: GenerationNodeResult | undefined
  const adoptedId = executableNode.meta?.blockingBaseAdoptedDeliveryId
  if (adoptedId !== undefined) {
    const origin = options.origin
    const sourceImage = options.blockingCanvasNodes?.find(source => source.id === executableNode.meta?.blockingBaseImageNodeId)
    const sourceVideoId = sourceImage?.meta?.blockingForVideoNodeId
    const validate = getDesktopBridge()?.capability?.validateAdoptedShotBase
    if (!origin.projectId || !origin.canvasId || typeof adoptedId !== 'string' || !sourceImage || typeof sourceVideoId !== 'string' || !validate)
      throw new Error('无法核对已采用的站位底图，请从原场次打开后重试。')
    verifiedBase = await validate(origin.projectId, origin.canvasId, sourceVideoId, sourceImage.id, adoptedId)
  }
  const media = prepareCatalogMedia(executableNode, options)
  const copies = options.preservePrompt && !media.cardInputs && !media.explicitDiagrams.length ? undefined :
    await videoImageCopies(options.origin.projectId, media.node, media.cardInputs?.references ?? options.references ?? {}, media.videoDiagrams)
  return { executableNode, ...prepareCatalogTaskRequest(media, options, verifiedBase, copies) }
}

export async function runCatalogGenerationTask(
  node: GenerationCanvasNode,
  input: CatalogTaskActionOptions = {},
): Promise<GenerationNodeResult> {
  const options = { ...input, origin: input.origin ?? captureGenerationOrigin(node.title) }
  // S2 进度报告:每个阶段说人话(narrate 注册表),治"卡 30 秒像死了"(bug② 根因之一:
  // 此前轮询拿到 status 后随手丢弃,且无任何阶段回报)。
  const report = (phase: GenerationProgressPhase, taskId?: string, ctx?: ProgressNarrationContext) =>
    options.onProgress?.({ phase, message: narrateProgress(phase, ctx), ...(taskId ? { taskId } : {}) })
  report('resolving')
  const { executableNode, vendor, request } = await resolveCatalogTaskRequest(node, options)

  // 文本任务 + 调用方要逐字 → 走流式通道:逐 token 回调 onTextDelta,终态直接返回
  // (文本无轮询,流 resolve 即 succeeded),不走下面的 runTask + 轮询。runTask 覆盖项
  // (测试注入)优先,保持单测可控。
  const canvasText = vendor === 'updream' && request.kind === 'chat' && !!executableNode.meta?.updreamModel
  if (!canvasText && options.onTextDelta && TEXT_STREAM_KINDS.has(request.kind) && !options.runTask) {
    const runTextStream = options.runTextStream || runWorkbenchTextTaskStream
    report('requesting')
    const streamed = await runTextStream(vendor, request, { onDelta: options.onTextDelta })
    report('finalizing', streamed.id)
    return normalizeCatalogTaskResult(streamed, executableNode)
  }

  const checkpoint = (phase: 'requesting' | 'waiting', taskId: string) => options.onProgress?.({
    phase, message: narrateProgress(phase), taskId,
    query: { taskId, vendor, taskKind: request.kind, modelKey: asTrimmedString(request.extras?.modelKey),
      ...(sixhomeShot4kDelivery(vendor,request) && {shotBlocking4kDelivery:true}) },
  })
  const receiptId = isImageTask(request.kind) && options.origin?.projectId && options.idempotencyKey
    ? canvasImageReceiptId(options.idempotencyKey) : undefined
  if (receiptId) checkpoint('requesting', receiptId)
  else report('requesting')
  let initialResult: TaskResultDto
  try {
    initialResult = options.runTask ? await options.runTask(vendor, request)
      : await runWorkbenchTaskByVendor(vendor, request, options.onTextProgress)
  } catch (error) {
    if (receiptId && imageSubmissionOutcomeUnknown(error)) throw new RecoverableTimeoutError({
      ...(sixhomeShot4kDelivery(vendor,request) && {shotBlocking4kDelivery:true}),
      taskId: receiptId, vendor, taskKind: request.kind, modelKey: asTrimmedString(request.extras?.modelKey),
    })
    throw error
  }
  // Synchronous responses have no queryable provider task. The local receipt can replay the finished response.
  if (!receiptId || !TERMINAL_STATUSES.has(initialResult.status)) checkpoint('waiting', initialResult.id)
  else report('waiting')
  // P 轨：本地 ComfyUI 提交成功即登记 ws 进度（prompt_id→节点）。桥不在/失败 = 没进度，轮询照常。
  // 多实例：vendor 就是「跑这个任务的那台机器」的 key，带下去让主进程连对地址、查对 mapping。
  const comfyWatching = isComfyuiVendorKey(vendor) && Boolean(initialResult.id)
  if (comfyWatching) {
    watchComfyuiProgress({
      promptId: initialResult.id,
      nodeId: asTrimmedString(request.extras?.nodeId),
      projectId: asTrimmedString(request.extras?.projectId),
      taskKind: request.kind,
      modelKey: asTrimmedString(request.extras?.modelKey) || null,
      vendorKey: vendor,
    })
  }
  let finalResult: TaskResultDto
  try {
    finalResult = await waitForCatalogTaskResult(vendor, request, initialResult, options)
  } finally {
    if (comfyWatching) unwatchComfyuiProgress(initialResult.id)
  }
  const completedId = receiptId && TERMINAL_STATUSES.has(initialResult.status) ? receiptId : initialResult.id
  report('finalizing', completedId)
  const normalized = normalizeCatalogTaskResult(finalResult, executableNode)
  // Download into the original project and scene, even if another canvas is visible.
  report('downloading', completedId)
  return localizeRemoteResultUrl(normalized, options.origin.projectId, executableNode.id, options.origin)
}
