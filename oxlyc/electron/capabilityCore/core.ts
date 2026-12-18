// 能力核 · 编排层（见 docs/archive/plan/2026-06-20-capability-core-headless-exposure.md）。
//
// 把纯图操作（canvasGraph）接到真实的工程持久化（projects/repository）与生成引擎（runtime.runTask）。
// 这是「外部 agent / CLI / MCP 驱动 oxlyc」的**主进程**单一执行口——所有传输（RPC / 头less host）
// 都调这里，不各自实现一遍（P1）。
//
// 模式说明：本文件实现 **B 模式**（app 关着，直接读写 project.json）。当 app 开着时，
// 工程的内存 store 才是真相、会防抖回盘覆盖文件改动（见 workbenchProjectSession），故 app 开着时
// 图变更必须经运行中实例（A 模式，rpcServer 转发给 renderer），不能在此直写文件。调用方（rpcServer/
// host）负责按「app 是否开着」选模式；本核只管把 B 模式做对、做纯。
//
// 真相源（P1）：generate 不重建 archetype→body——runTask 主进程内部据 catalog mapping + extras
// 自己组装请求体（findExecutableModel / requestPipeline / 资产本地化）。本核只构造高层 TaskRequest。
import crypto from 'node:crypto'
import { videoAssetSectionHeader } from '../shared/assetReferenceName'
import { sceneAnchorReferenceRange } from '../shared/drama/sceneAnchorReference'
import { videoPromptReferenceMedia } from '../shared/drama/videoCardSubmission'
import { canvasPromptVersion } from './canvasReadView'
import { canvasNodeText } from './canvasNodeText'
import { capabilityVideoCardInput } from './videoCardInput'
import { listProjects, createProject, readProject } from '../projects/repository'
import { blockingNodeImageNotice, captureBlockingImage, deliverBlockingImage } from '../shared/blockingImageDelivery'
import { blockingEditLineArtPrompt, blockingLineArtPrompt } from '../shared/blockingLineArt'
import { applyBlockingReference } from '../shared/blockingShot'
import { blockingImageBridge, capabilityDiagramUrls, projectShotCue, protectCapabilityShotReferences } from './canvasBlocking'
import { isSceneShotImage, videoDiagramIdentities, withoutDiagramChips } from '../shared/blockingVideoReferences'
import { listAvailableModels } from './availableModels'
export { listAvailableModels } from './availableModels'
import {
  addAssetGroups,
  addNodes,
  arrangeCanvasDrafts,
  connectNodes,
  deleteNodes,
  readCanvas,
  setNodePrompt,
  writeGeneratedAssetReferences,
  type GeneratedAssetReference,
  type CanvasSnapshot,
  type ConnectionSpec,
  type AssetGroupSpec,
  type NodeSpec,
} from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { describeShotSpend } from './shotBlockingSpend'
import { followCanvasGeneration } from './rendererBridge'
import { canvasResultId, canvasRunId, syncShotBlockingAfterGeneration } from '../shared/canvasGenerationDelivery'
import { claimShotGeneration, deliverSavedGeneration, findGenerationDelivery, generationRequestSignature, listPendingGenerationDeliveries, saveGenerationDelivery, type GenerationDeliveryRecord } from './generationDeliveries'
import { assertShotBlockingDraft, generationModelControls, shotBlockingControls, shotBlockingDrawingPrompt } from '../shared/shotBlockingDraft'
import { resolvedShotBlockingBase, shotDeliveryIdFor } from './adoptShotDelivery'
import { sixhomeShot4kDelivery } from '../shared/sixhomeShot4k'
import { videoPromptWithBlockingEndpoints } from '../shared/shotBlockingVideoPrompt'
import { shotBlockingLinksForCanvas } from '../shared/shotBlockingLinks'
import { explicitShotDiagramReferenceUrls, shotBlockingMentionRows, withShotDiagramSpatialInstruction } from '../shared/shotBlockingMentions'
import { promptMediaEdgeInputs } from '../shared/promptMediaEdges'
import { shotVideoReferenceMode, videoReferenceFields, videoReferenceWire } from './videoDiagramReferenceInput'
import { assertRetryAuthorization, assertRetryOriginalFrame, auditShotClaim, claimAuthorizedShotRetry, confirmRetryStillUnsubmitted,
  originalShotMerchantPrompt } from './reconcileShotClaim'
import type { GenerationNodeResult } from '../shared/generationResult'
import { snapshotShotBlockingCue } from '../shared/shotBlockingResultCue'
import { listModelCatalogModels } from '../catalog/catalogStore'
import { hasSharedCliImageRoute, shotCliImageParams } from '../catalog/shotCliImageParams'

/** 生成意图（粗粒度）→ 默认 ProfileKind。调用方也可显式传 kind 覆盖。 */
export type GenerateIntent = 'image' | 'video' | 'text' | 'audio'

type TaskResultLike = {
  id?: string
  status?: string
  error?: string | null
  // 字段宽容：runtime.TaskResult 的可空字段（string | null）也吃，避免传输边界处理 null
  assets?: Array<{
    type?: string
    url?: string
    thumbnailUrl?: string | null
    providerUrl?: string | null
    assetId?: string | null
    text?: string | null
    downloadStatus?: 'failed'
    downloadError?: string
    width?: number
    height?: number
  }>
  raw?: unknown
}

/** runTask 的形状（注入式，便于单测构造请求体而不真打 vendor）。 */
export type RunTaskFn = (payload: { vendor: string; request: unknown }) => Promise<TaskResultLike>

/** fetchTaskResult 的形状（注入式）。异步 vendor（modelscope 图 / 视频）返 queued，需轮询到终态。 */
export type FetchTaskResultFn = (payload: {
  taskId: string; vendor: string; taskKind: string; prompt: string; modelKey: string
  projectId: string; nodeId?: string; sceneName?: string; nodeTitle?: string; deferAssetLocalization?: boolean; shotBlocking4kDelivery?: true
}) => Promise<{ result: TaskResultLike }>

const TERMINAL_STATUSES = new Set(['succeeded', 'failed'])

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// 连「参考边」就该等于「喂参考图」——但 headless 生成此前只读 input.references / node.references，
// **从不读画布上的参考边**（多 agent 用户测试钉死：连线→生成=三个不同的人 / 改图模型 400「需要参考图」；
// 对齐记忆 connection-reference-bugs 的「槽读 meta、生成读边」分裂在 headless 路仍未收口）。GUI 路由渲染层
// 把边归一进 node.references 再发；headless/CLI/MCP 直发绕过它 → 边被无视。这里在「没有显式/节点 references」时
// 兜底从入边解析：取指向本节点的参考类边、按 order 排，收集源节点产出的资产 URL 当参考图。GUI 路 node.references
// 已填 → 不走此兜底，零影响。
const REFERENCE_EDGE_MODES = new Set(['reference', 'character_ref', 'style_ref', 'composition_ref'])

function sourceNodeAssetUrl(node: { result?: unknown; references?: unknown; url?: unknown } | undefined): string {
  if (!node) return ''
  const result = node.result as { url?: unknown } | undefined
  if (typeof result?.url === 'string' && result.url) return result.url
  if (typeof node.url === 'string' && node.url) return node.url
  const refs = node.references
  if (Array.isArray(refs) && typeof refs[0] === 'string' && refs[0]) return refs[0]
  return ''
}

/** 从指向 nodeId 的参考类入边解析参考图 URL（按 order 排、去重）。供 headless 生成兜底用。 */
export function referencesFromEdges(snapshot: CanvasSnapshot, nodeId: string, videoPrompt?: string): string[] {
  const linked = promptMediaEdgeInputs(snapshot.nodes.find(node => node.id === nodeId),snapshot.nodes,snapshot.edges)
  // A frame also used in the shot's anchor list occupies its original numbered image slot.
  const frameImages = videoPrompt && sceneAnchorReferenceRange(videoPrompt)
    ? new Set(videoPromptReferenceMedia(videoPrompt).filter(row => row.kind === 'image').map(row => row.url)) : undefined
  const incoming = (snapshot.edges || [])
    .filter((edge) => edge.target === nodeId && !linked.pinnedEdgeIds.has(edge.id))
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
  const urls: string[] = []
  for (const edge of incoming) {
    const url = sourceNodeAssetUrl(snapshot.nodes.find((n) => n.id === edge.source))
    if (!REFERENCE_EDGE_MODES.has(edge.mode || 'reference') &&
      !((edge.mode === 'first_frame' || edge.mode === 'last_frame') && frameImages?.has(url))) continue
    if (url && !urls.includes(url)) urls.push(url)
  }
  return urls
}

function defaultKindForIntent(intent: GenerateIntent, hasReferences: boolean): string {
  switch (intent) {
    case 'image':
      // 带了参考图 = 图生图（改图），与下面 video 那支对称。
      // 曾经这里无条件回 text_to_image：外部助手（Claude Code / Codex / Cursor）经 MCP 带着参考图调
      // oxlyc_generate，一律被当**纯文生图**跑 —— 参考图静默丢弃、出一张跟原图毫无关系的新图。
      // 真生成实测抓到（火山 Seedream 与 apimart 两条路都中招）：喂一张「橘猫戴红围巾坐雪景窗台」的
      // 照片说「把围巾改成蓝色」，出来的是另一只白猫的插画。
      return hasReferences ? 'image_edit' : 'text_to_image'
    case 'video':
      return hasReferences ? 'image_to_video' : 'text_to_video'
    case 'audio':
      return 'text_to_audio'
    default:
      return 'chat'
  }
}

/**
 * 文本生成的文本落在 result.raw（textTaskRunner 返回 assets:[] + raw=provider 响应，真机实测）。
 * best-effort 从常见位置抽干净文本：裸字符串 / {text} / OpenAI {choices[0].message.content} / {content}。
 */
function extractTextFromRaw(raw: unknown): string {
  if (typeof raw === 'string') return raw
  if (raw && typeof raw === 'object') {
    const record = raw as Record<string, unknown>
    if (typeof record.text === 'string') return record.text
    if (typeof record.content === 'string') return record.content
    const choices = record.choices as Array<{ message?: { content?: unknown } }> | undefined
    const content = choices?.[0]?.message?.content
    if (typeof content === 'string') return content
  }
  return ''
}

/** 把目标节点的 status（可带 error）改写进快照（其余节点/边原样）。供生成各阶段的实时态用。 */
function setNodeStatusInSnapshot(snapshot: CanvasSnapshot, nodeId: string, status: string, error?: string): CanvasSnapshot {
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((node) => {
      if (node.id !== nodeId) return node
      const runs = Array.isArray(node.runs) ? node.runs as Array<Record<string, unknown>> : []
      const owned = runs[0]?.id === node.meta?.capabilityGenerationId
      const now = Date.now(), active = status === 'queued' || status === 'running'
      const progress = active && owned ? { runId: runs[0].id, phase: status === 'queued' ? 'preparing' : 'generating',
        message: status === 'queued' ? '正在准备生成' : `正在生成 · ${node.meta?.modelKey || ''}`, updatedAt: now } : undefined
      return { ...node, status, error: error || undefined, progress,
        ...(owned ? { runs: [{ ...runs[0], status, error: error || undefined, progress, updatedAt: now,
          ...(!active ? { completedAt: now } : {}) }, ...runs.slice(1)] } : {}) }
    }),
  }
}

/** 把生成结果落回目标节点（success/error 态 + result 对象）。形状与 renderer GenerationNodeResult 对齐。 */
function writeResultToSnapshot(snapshot: CanvasSnapshot, nodeId: string, result: TaskResultLike, intent: GenerateIntent): CanvasSnapshot {
  const primary = (result.assets || [])[0]
  const text = intent === 'text' ? extractTextFromRaw(result.raw) : (typeof primary?.text === 'string' ? primary.text : '')
  const hasOutput = Boolean(primary || text)
  return {
    ...snapshot,
    nodes: snapshot.nodes.map((item) =>
      item.id === nodeId
        ? {
            ...item,
            status: result.status === 'succeeded' ? 'success' : result.status === 'failed' ? 'error' : (typeof item.status === 'string' ? item.status : 'idle'),
            error: result.status === 'failed' ? result.error || '生成失败，服务未返回具体原因' : undefined,
            ...(hasOutput
              ? {
                  result: {
                    id: result.id || `result-${nodeId}`,
                    type: intent === 'video' ? 'video' : intent === 'audio' ? 'audio' : intent === 'text' ? 'text' : 'image',
                    ...(primary?.url ? { url: primary.url } : {}),
                    ...(primary?.thumbnailUrl ? { thumbnailUrl: primary.thumbnailUrl } : {}),
                    ...(primary?.providerUrl ? { providerUrl: primary.providerUrl } : {}),
                    ...(text ? { text } : {}),
                    ...(primary?.assetId ? { assetId: primary.assetId } : {}),
                    createdAt: Date.now(),
                  },
                }
              : {}),
          }
        : item,
    ),
  }
}

function generationResults(result: TaskResultLike, delivery: GenerationDeliveryRecord, prompt: string, intent: GenerateIntent, params?: Record<string, unknown>): GenerationNodeResult[] {
  const assets = result.assets || []
  const text = intent === 'text' ? extractTextFromRaw(result.raw) : ''
  const entries = assets.length ? assets : text ? [{ type: 'text', text }] : []
  return entries.filter(asset => asset.url || asset.text).map((asset, index) => ({
    id: `${delivery.id}-${index + 1}`,
    type: (['image', 'video', 'audio', 'text', 'model3d'].includes(asset.type || '') ? asset.type : intent) as GenerationNodeResult['type'],
    ...(asset.url ? { url: asset.url } : {}), ...(asset.thumbnailUrl ? { thumbnailUrl: asset.thumbnailUrl } : {}),
    ...(asset.providerUrl ? { providerUrl: asset.providerUrl } : {}), ...(asset.assetId ? { assetId: asset.assetId } : {}),
    ...(asset.width && asset.height ? {width:asset.width,height:asset.height} : {}),
    ...(asset.text ? { text: asset.text } : {}), ...(asset.downloadStatus ? { downloadStatus: asset.downloadStatus, downloadError: asset.downloadError } : {}),
    model: delivery.modelKey, taskId: result.id, createdAt: delivery.createdAt,
    ...(delivery.shotBlockingCue && intent==='image' && {shotBlockingCue:delivery.shotBlockingCue}),
    provenance: { provider: delivery.vendor, modelKey: delivery.modelKey, prompt, ...(params ? { params } : {}), timestamp: delivery.createdAt },
  }))
}

// ── 工程级 ─────────────────────────────────────────────────────────────

export function listAllProjects(): Array<{ id: string; name: string; updatedAt: number }> {
  return listProjects().map((project) => ({ id: project.id, name: project.name, updatedAt: project.updatedAt }))
}

export function createNamedProject(name?: string): { id: string; name: string } {
  const record = createProject(name ? { name } : {})
  return { id: record.id, name: record.name }
}

// ── 画布级（经 ProjectGateway：A 模式转发渲染层 / B 模式直写盘，统一逻辑）──────

export async function readProjectCanvas(gateway: ProjectGateway, inspectNodeId?: string) {
  const doc = await gateway.readDoc()
  return { ...readCanvas(doc,inspectNodeId), ...(doc.capabilityCanvasId && { targetCanvasId: doc.capabilityCanvasId }),
    ...(doc.capabilitySceneName && { canvasName: doc.capabilitySceneName }) }
}

export async function addProjectNodes(gateway: ProjectGateway, specs: NodeSpec[], projectId = ''): Promise<{ ids: string[]; cancelled?: boolean }> {
  // 方案门（Phase B）：≥2 节点 = 一套「方案」→ 落画布前弹应用内确认卡（app 开着时；headless 直放行）。
  // 让用户看到外部 agent 要在自己画布上建什么、可否决。单节点不弹（免费可撤、不加摩擦）。拒绝→不落、回 cancelled。
  if (specs.length >= 2) {
    const approved = await gateway.confirmPlan({
      projectId,
      nodeCount: specs.length,
      titles: specs.map((spec) => (typeof spec.title === 'string' ? spec.title.trim() : '')).filter(Boolean).slice(0, 8),
    })
    if (!approved) return { ids: [], cancelled: true }
  }
  const doc = await gateway.readDoc()
  const { snapshot, ids, autoIds } = addNodes(doc, specs)
  const created = new Set(ids)
  for (const node of snapshot.nodes) {
    if (!created.has(node.id)) continue
    if (node.kind === 'video' && node.prompt?.trim()) {
      node.prompt = applyBlockingReference(node.prompt, projectShotCue(projectId, snapshot.capabilityCanvasId, node, snapshot.nodes, snapshot.edges))
    }
  }
  await gateway.apply(snapshot, doc, undefined, autoIds)
  return { ids }
}

/** 美术资产专用：一次性把命名组和图片提示词草稿铺入无限画布，不触发生成。 */
export async function addProjectAssetGroups(
  gateway: ProjectGateway,
  specs: AssetGroupSpec[],
): Promise<{ groups: Array<{ groupId: string; name: string; nodeIds: string[]; parentGroupId?: string }> }> {
  if (!specs.length || specs.length > 24) throw new Error('资产组数量必须为 1–24')
  for (const group of specs) {
    if (!group.name?.trim() || !group.groupKey?.trim() || !group.assetType) throw new Error('资产组缺少 name、groupKey 或 assetType')
    if (!['character', 'scene', 'prop'].includes(group.assetType)) throw new Error(`不支持的资产类型: ${group.assetType}`)
    if (group.parentGroup && (!group.parentGroup.key?.trim() || !group.parentGroup.name?.trim())) throw new Error(`资产组“${group.name}”的 parentGroup 缺少 key 或 name`)
    if (!Array.isArray(group.nodes) || !group.nodes.length || group.nodes.length > 12) throw new Error(`资产组“${group.name}”的节点数量必须为 1–12`)
    for (const node of group.nodes) {
      if (!node.assetId?.trim() || !node.title?.trim() || !node.prompt?.trim()) throw new Error(`资产组“${group.name}”存在缺少 assetId、title 或 prompt 的节点`)
      if (node.prompt.length > 20_000) throw new Error(`资产节点“${node.title}”的 prompt 超过 20000 字符`)
    }
  }
  const before = await gateway.readDoc()
  const result = addAssetGroups(before, specs)
  if (result.groups.length) await gateway.apply(result.snapshot, before, undefined,
    result.snapshot.nodes.slice(before.nodes.length).map(n => n.id))
  return { groups: result.groups }
}

export async function connectProjectNodes(gateway: ProjectGateway, connections: ConnectionSpec[]): Promise<{
  edgeIds: string[]
  skipped: Array<{ connection: ConnectionSpec; reason: string }>
}> {
  const before = await gateway.readDoc()
  const result = connectNodes(before, connections)
  if (result.edgeIds.length) await gateway.apply(result.snapshot, before)
  return { edgeIds: result.edgeIds, skipped: result.skipped }
}

export async function setProjectNodePrompt(gateway: ProjectGateway, nodeId: string, prompt: string, title?: string, projectId = '', version?: string): Promise<{ changed: boolean }> {
  const doc = await gateway.readDoc()
  const node = doc.nodes.find(item => item.id === nodeId)
  if (!node) throw new Error(`画布「${doc.capabilitySceneName || doc.capabilityCanvasId || '当前画布'}」中找不到节点「${nodeId}」，请核对该场次的节点 ID。`)
  if (version !== undefined && canvasPromptVersion(canvasNodeText(node)) !== version) throw new Error('提示词版本已变化，请重读完整正文后修改。')
  if (node.locked) throw new Error(`节点已锁定，请先在画布解锁：${node.title || nodeId}`)
  if (node?.kind === 'video' && prompt.trim()) {
    prompt = applyBlockingReference(prompt, projectShotCue(projectId, doc.capabilityCanvasId, { ...node, prompt, title: title ?? node.title }, doc.nodes, doc.edges))
  }
  const { snapshot, changed } = setNodePrompt(doc, nodeId, prompt, title)
  if (changed) await gateway.apply(snapshot, doc)
  return { changed }
}

export async function deleteProjectNodes(gateway: ProjectGateway, nodeIds: string[], requireAll = false): Promise<{ deleted: string[] }> {
  const doc = await gateway.readDoc()
  const { snapshot, deleted } = deleteNodes(doc, nodeIds)
  if (requireAll && (!deleted.length || deleted.length !== new Set(nodeIds).size))
    throw new Error('未删除任何节点。请从目标子项目列出真实节点 ID，然后按场次分别传 targetCanvasId 和 nodeIds。删除子项目本身请用 oxlyc_delete_subprojects。')
  if (deleted.length) await gateway.apply(snapshot, doc)
  return { deleted }
}

// ── 生成（复用主进程 runtime.runTask；B 模式落结果回节点）─────────────────

export type GenerateInput = {
  assetReference?: GeneratedAssetReference
  blockingForVideoNodeId?: string
  retryAuthorizationId?: string
  projectId: string
  /** 既有节点 id；不给则用 prompt 新建一个节点再生成。 */
  nodeId?: string
  /** 新建节点时的提示词；既有节点不给则用节点现有 prompt。 */
  prompt?: string
  intent?: GenerateIntent
  /** 显式 ProfileKind（如 text_to_image）；不给则由 intent 推。 */
  kind?: string
  vendor: string
  modelKey: string
  /** 透传进 extras 的生成参数（width/height/seed/duration…），主进程 archetypeInput 映射。 */
  params?: Record<string, unknown>
  /** 参考图（公网 URL 或 oxlyc-local://），落进 extras.referenceImages。 */
  references?: string[]
  title?: string
  /** Existing results are preserved by default; replacement requires an explicit user request. */
  replaceExisting?: boolean
}

/**
 * 触发一次生成。构造高层 TaskRequest → runTask（主进程组装请求体 + 发 vendor + 落资产）。
 * 异步 vendor（modelscope 图 / 视频）首调返 queued → 用 fetchTaskResultFn **在本进程内**轮询到终态
 * （taskCache 是进程内的，host 退出即丢，故不能跨调用轮询，必须本调用内等完）。再把结果写回节点。
 * runTask/fetchTaskResult 注入式（测试不真打 vendor）。
 */
const activeShotGenerations = new Set<string>()

export async function generateOnProject(
  input: GenerateInput,
  gateway: ProjectGateway,
  runTaskFn: RunTaskFn,
  fetchTaskResultFn?: FetchTaskResultFn,
): Promise<{ nodeId: string; targetCanvasId?: string; status: string; assets: TaskResultLike['assets']; error?: string; blockingNotice?: string;
  nodeIds?: string[]; delivery?: { id: string; status: string } }> {
  const snapshot = await gateway.readDoc()
  const source = snapshot.nodes.find(node => node.id === input.nodeId)
  const videoId = input.blockingForVideoNodeId ?? source?.meta?.blockingForVideoNodeId
  if (input.retryAuthorizationId !== undefined && (typeof videoId !== 'string' || typeof input.retryAuthorizationId !== 'string' ||
      !/^[a-f0-9-]{36}$/i.test(input.retryAuthorizationId))) throw new Error('无效的逐镜重试授权。')
  if (typeof videoId === 'string') {
    const image = assertShotBlockingDraft(snapshot.nodes, input.nodeId, videoId)
    if (image.meta?.shotBlockingPending) throw new Error('本镜正在等待前镜的站位图，请先生成并关联前镜。')
    if (image.meta?.shotBlockingReuse) {
      const link = image.meta.shotBlockingReuse as { canvasId?: string; resultId?: string }
      const result = source?.result as GenerationNodeResult | undefined
      if (result?.type !== 'image' || !result.url || link.resultId !== result.id || link.canvasId !== snapshot.capabilityCanvasId)
        throw new Error('复用的站位图已变化，请重新核对原图。')
      return { nodeId: image.id, status: 'succeeded', assets: [{ type: 'image', url: result.url }] }
    }
    const supplied = input.prompt?.trim()
    const savedPrompt = source?.prompt?.trim()
    const cue = supplied !== undefined && supplied !== savedPrompt ? snapshotShotBlockingCue(image) : undefined
    if ((input.intent ?? 'image') !== 'image' || (input.kind && !['image_edit', 'text_to_image'].includes(input.kind)) ||
      (supplied !== undefined && supplied !== savedPrompt && (!cue || shotBlockingDrawingPrompt(supplied, cue, undefined, image.meta?.blockingBaseImageNodeId ? 'end' : 'start') !== savedPrompt)))
      throw new Error('逐镜站位生成须使用已核对的图片草稿正文。请先更新或重新读取原图节点。')
    const params = generationModelControls({ ...shotBlockingControls(image.meta), ...input.params }, true)
    const selectedReferences = source?.references?.length ? source.references : referencesFromEdges(snapshot, image.id)
    const slotReferences = Array.isArray(image.meta?.referenceImageUrls)
      ? image.meta.referenceImageUrls.filter((value): value is string => typeof value === 'string' && Boolean(value.trim())) : []
    const canvasReferences = [...new Set([...selectedReferences, ...slotReferences])]
    if (input.references?.some(url => !canvasReferences.includes(url)))
      throw new Error('这张底图尚未选入本镜，请先放入参考图槽。')
    const references = input.references ?? canvasReferences
    const target = { ...input, ...(input.prompt !== undefined && { prompt: source?.prompt }), blockingForVideoNodeId: videoId, params, references, replaceExisting: false }
    const deliveryId = shotDeliveryIdFor(input.projectId, snapshot.capabilityCanvasId || 'legacy', image.id, videoId)
    const existing = findGenerationDelivery(input.projectId, deliveryId)
    if (existing) {
      if (existing.signature !== generationRequestSignature(target, source?.prompt ?? ''))
        throw new Error('本镜站位图已有不同参数的生成记录，请先核对原节点和任务，以免重复付费。')
      if (existing.results.length) return deliverSavedGeneration(existing, gateway)
      if (!existing.error && existing.providerTask && fetchTaskResultFn && !activeShotGenerations.has(deliveryId)) {
        activeShotGenerations.add(deliveryId)
        try {
          return await followCanvasGeneration(input.projectId, snapshot.capabilityCanvasId,
            recoverShotGeneration(existing, snapshot, params, gateway, fetchTaskResultFn))
        } finally { activeShotGenerations.delete(deliveryId) }
      }
      if (!input.retryAuthorizationId) return { nodeId: image.id, status: existing.error ? 'failed' : 'generation_unknown', assets: [],
          error: existing.error || '本镜站位图已有提交记录，请检查原任务进度；本次没有重复提交。',
          delivery: { id: existing.id, status: existing.status } }
      assertRetryOriginalFrame(snapshot,existing)
      assertRetryAuthorization(existing,input.retryAuthorizationId)
    } else if(input.retryAuthorizationId) {
      throw new Error('没有可供核对的原始生成声明。')
    }
    if (source?.result || (['queued', 'running', 'recoverable'].includes(source?.status ?? '') && source?.meta?.capabilityGenerationId !== deliveryId)
      || activeShotGenerations.has(deliveryId))
      throw new Error('本镜站位图已有结果或正在处理，请检查原节点。本次没有重复提交。')
    const base = await resolvedShotBlockingBase(input.projectId, snapshot.nodes, source!, snapshot.capabilityCanvasId, references)
    if (base ? input.kind === 'text_to_image' : (references.length || input.kind === 'image_edit'))
      throw new Error('逐镜图生图须先在原图片节点绑定同场前镜的正式底图，然后按图生图提交。')
    activeShotGenerations.add(deliveryId)
    try {
      return await followCanvasGeneration(input.projectId, snapshot.capabilityCanvasId,
        generateOnCanvas(target, snapshot, gateway, runTaskFn, fetchTaskResultFn, deliveryId, input.retryAuthorizationId ? existing : undefined))
    } finally { activeShotGenerations.delete(deliveryId) }
  }
  return followCanvasGeneration(input.projectId, snapshot.capabilityCanvasId,
    generateOnCanvas(input, snapshot, gateway, runTaskFn, fetchTaskResultFn))
}

async function recoverShotGeneration(record: GenerationDeliveryRecord, snapshot: CanvasSnapshot, params: Record<string, unknown>,
  gateway: ProjectGateway, fetchTaskResult: FetchTaskResultFn) {
  const task = record.providerTask!
  const node = snapshot.nodes.find(item => item.id === record.nodeId)!
  // The caller verified the original request signature before reaching recovery. Old receipts can
  // therefore use those same signed parameters and the saved provider kind, without reading current model controls.
  const fourK = record.shotBlocking4kDelivery || (record.blockingForVideoNodeId && sixhomeShot4kDelivery(record.vendor,
    {kind:task.kind,extras:{...params,shotBlockingWhiteBase:true,shotBlocking4kDelivery:false}}))
  const { result } = await fetchTaskResult({ projectId: record.projectId, nodeId: node.id, taskKind: task.kind, taskId: task.id,
    ...(fourK && {shotBlocking4kDelivery:true}),
    vendor: record.vendor, modelKey: record.modelKey, prompt: task.prompt,
    ...(snapshot.capabilitySceneName && { sceneName: snapshot.capabilitySceneName, nodeTitle: node.title, deferAssetLocalization: false }) })
  if (result.status === 'succeeded') {
    const results = generationResults({ ...result, id: result.id ?? task.id }, record, task.prompt, 'image', params)
    if (results.length) {
      const completed: GenerationDeliveryRecord = { ...record, results, status: 'pending', updatedAt: Date.now() }
      saveGenerationDelivery(completed)
      return deliverSavedGeneration(completed, gateway)
    }
  }
  if (result.status === 'failed') {
    saveGenerationDelivery({ ...record, error: result.error || '原站位图任务失败', updatedAt: Date.now() })
    const before = await gateway.readDoc(record.canvasId)
    const current = before.nodes.find(item => item.id === record.nodeId)
    if (current?.meta?.capabilityGenerationId === record.id)
      await gateway.apply(writeResultToSnapshot(before, node.id, result, 'image'), before, record.canvasId)
  }
  return { nodeId: node.id, status: result.status || 'generation_unknown', assets: [], delivery: { id: record.id, status: record.status },
    ...(result.status === 'failed' && { error: result.error || '原站位图任务失败' }) }
}

async function generateOnCanvas(input: GenerateInput, snapshot: CanvasSnapshot, gateway: ProjectGateway,
  runTaskFn: RunTaskFn, fetchTaskResultFn?: FetchTaskResultFn, shotDeliveryId?: string, retryOriginal?: GenerationDeliveryRecord) {
  const canvasId = snapshot.capabilityCanvasId || 'legacy'
  const initialSnapshot = snapshot
  const sceneName = snapshot.capabilitySceneName
  const reference = input.assetReference
  if (reference !== undefined && (!reference || typeof reference.name !== 'string' || !reference.name.trim() ||
    /[\r\n@]/u.test(reference.name) || typeof reference.description !== 'string' || !reference.description.trim() ||
    !Array.isArray(reference.nodeIds) || !reference.nodeIds.length ||
    reference.nodeIds.some(id => typeof id !== 'string' || !id.trim()))) throw new Error('请填写资产名、简短说明和对应的提示词节点 ID。')
  const requestedNode = snapshot.nodes.find(node => node.id === input.nodeId)
  const requestPrompt = input.prompt ?? requestedNode?.prompt ?? ''
  const ordinaryVideo = input.intent === 'video' || input.kind?.endsWith('_to_video') || requestedNode?.kind === 'video'
  let signature = generationRequestSignature(input, ordinaryVideo ? applyBlockingReference(requestPrompt, '') : requestPrompt)
  const previousSignature = ordinaryVideo ? generationRequestSignature(input, requestPrompt) : signature
  const pendingDeliveries = listPendingGenerationDeliveries(input.projectId, canvasId)
    .filter(record => !input.nodeId || record.nodeId === input.nodeId || record.requestedNodeId === input.nodeId)
  const pending = pendingDeliveries.find(record => record.signature === signature || record.signature === previousSignature)
  if (pending) return deliverSavedGeneration(pending, gateway)
  const deliveryId = shotDeliveryId ?? `generation-${crypto.randomUUID()}`

  // 解析/新建目标节点
  let nodeId = input.nodeId || ''
  const intent = input.intent || 'image'
  const source = snapshot.nodes.find(item => item.id === nodeId)
  if (source?.result && input.replaceExisting !== true) {
    // The new output has no incoming edges yet. Resolve the source's effective
    // references before forking, so protecting its result does not change the task.
    const sourceReferences = input.references ?? (source.references?.length ? source.references :
      referencesFromEdges(snapshot, source.id, ordinaryVideo ? requestPrompt : undefined))
    const created = addNodes(snapshot, [{ kind: source.kind, title: input.title || reference?.name || source.title, prompt: input.prompt ?? source.prompt,
      references: sourceReferences, modelKey: input.modelKey, meta: { modelVendor: input.vendor, modelAlias: input.modelKey,
        ...(source.kind === 'video' ? { sceneBlockingShotKey: source.id, videoAssetBindings: source.meta?.videoAssetBindings,
          verifyVideoCardMentions: source.meta?.verifyVideoCardMentions } : {}) },
      x: source.position.x, y: source.position.y }])
    nodeId = created.ids[0]
    snapshot = { ...created.snapshot, nodes: created.snapshot.nodes.map(item => item.id === nodeId
      ? { ...item, derivedFrom: source.id, ...(source.categoryId ? { categoryId: source.categoryId } : {}) } : item) }
    arrangeCanvasDrafts(snapshot, [nodeId], source)
  }
  if (!nodeId) {
    const nodeKind = intent === 'video' ? 'video' : intent === 'audio' ? 'audio' : intent === 'text' ? 'text' : 'image'
    const created = addNodes(snapshot, [{ kind: nodeKind, prompt: input.prompt, title: input.title || reference?.name, references: input.references,
      modelKey: input.modelKey, meta: { modelVendor: input.vendor, modelAlias: input.modelKey } }])
    snapshot = created.snapshot
    nodeId = created.ids[0]
  } else if (typeof input.prompt === 'string' && input.prompt.trim()) {
    const updated = setNodePrompt(snapshot, nodeId, input.prompt, input.title || (!source?.title ? reference?.name : undefined))
    snapshot = updated.snapshot
  }

  const node = snapshot.nodes.find((item) => item.id === nodeId)
  if (!node) throw new Error(`节点不存在: ${nodeId}`)
  if (node.locked) throw new Error(`节点已锁定，请先在画布解锁: ${node.title || node.id}`)
  if (reference) snapshot = writeGeneratedAssetReferences(snapshot, node, reference)
  let prompt = typeof node.prompt === 'string' ? node.prompt.trim() : ''
  const imageBridge = intent === 'image' && source?.kind === 'image' && source.meta?.sceneBlockingSlot ? blockingImageBridge(input.projectId) : undefined
  const imageDraft = imageBridge ? await captureBlockingImage(source?.meta, prompt, input.projectId, canvasId, imageBridge.inspect, imageBridge.previewLocalDraft) : undefined
  const imagePlan = imageDraft?.plan
  if (imagePlan) {
    prompt = imagePlan.prompt.trim()
    signature = generationRequestSignature(input, prompt)
    const pending = pendingDeliveries.find(record => record.signature === signature)
    if (pending) return deliverSavedGeneration(pending, gateway)
    snapshot = { ...snapshot, nodes: snapshot.nodes.map(item => item.id === nodeId ? { ...item, prompt: imagePlan.prompt,
      ...(nodeId === source?.id && { meta: { ...item.meta, sceneBlockingPlanPrompt: imagePlan.prompt } }) } : item) }
  }
  if (!prompt && intent !== 'audio') throw new Error('prompt is required')
  const isVideo = intent === 'video' || node.kind === 'video' || input.kind?.endsWith('_to_video')
  const scopedCanvasId = snapshot.capabilityCanvasId
  const imageShotCue = intent === 'image' && isSceneShotImage(source || node)
  const checkShot = (current = node) => isVideo || imageShotCue ? projectShotCue(input.projectId, scopedCanvasId, current, snapshot.nodes, snapshot.edges,
    source && source.id !== current.id ? { ...source, prompt: current.prompt } : undefined) : ''
  const withShot = (text: string, cue: string) => isVideo ? applyBlockingReference(text, cue) : [text, cue].filter(Boolean).join('\n\n')
  const approvedCue = checkShot()
  if (isVideo) {
    prompt = withShot(prompt, approvedCue)
    snapshot = { ...snapshot, nodes: snapshot.nodes.map(item => item.id === nodeId ? { ...item, prompt } : item) }
  }
  const references = input.references && input.references.length
    ? input.references
    : (Array.isArray(node.references) && node.references.length ? node.references : referencesFromEdges(snapshot, nodeId, isVideo ? prompt : undefined))
  const editBase = shotDeliveryId ? await resolvedShotBlockingBase(input.projectId, snapshot.nodes, node, canvasId, references) : undefined
  const whiteBase = !!editBase && input.vendor === 'sixhome'
  const refControls = { ...input.params }
  delete refControls.shotBlockingWhiteBase
  delete refControls.shotBlocking4kDelivery
  const cliParams = shotDeliveryId && hasSharedCliImageRoute(input.vendor, input.modelKey) && (input.vendor !== 'tapnow' || input.modelKey.startsWith('tapnow-image-'))
    ? shotCliImageParams(listModelCatalogModels({vendorKey:input.vendor,kind:'image',enabled:true,includeImageTaskKinds:true})
      .find(model => model.modelKey === input.modelKey && model.imageTaskKinds?.includes(editBase ? 'image_edit' : 'text_to_image')), editBase?.urls ?? [])
    : {}
  const referenceParams = { ...cliParams, ...refControls, ...(whiteBase && {shotBlockingWhiteBase:true}), ...(references.length ? { referenceImages: references } : {}),
    ...(intent === 'image' && input.vendor === 'sixhome' && input.kind !== 'text_to_image' && references.length ? { referenceImageUrls: references } : {}) }
  const edgeTarget = source ? {...source,prompt} : node
  const linked = isVideo ? promptMediaEdgeInputs(edgeTarget,snapshot.nodes,snapshot.edges) : undefined
  if (linked?.pendingEndpoint) throw new Error('已关联的起止站位图尚未就绪。请等待站位图生成后再生成视频。')
  const endpointUrls = isVideo && edgeTarget.meta?.shotBlockingReferenceMentions === true ? shotBlockingMentionRows(edgeTarget,snapshot.nodes).map(row=>row.url) : []
  const canvasDiagrams = isVideo || imageShotCue ? [...capabilityDiagramUrls(input.projectId, snapshot),...endpointUrls] : []
  const diagrams = isVideo ? videoDiagramIdentities(prompt, node.meta, canvasDiagrams, canvasId) : canvasDiagrams
  const explicit = isVideo ? [...new Set([
    ...explicitShotDiagramReferenceUrls(prompt,canvasDiagrams),
    ...(linked?.connectedDiagramUrls ?? []),
  ])] : []
  const referenceMode=explicit.length?shotVideoReferenceMode(input.vendor,input.modelKey,node.meta,referenceParams,input.kind):undefined
  const mediaParams=referenceMode?videoReferenceFields(referenceMode,referenceParams,node.meta):referenceParams
  const sendText = (text: string) => {
    if (!isVideo) return text
    const cleaned=withoutDiagramChips(text,diagrams,explicit)
    return explicit.length ? videoPromptWithBlockingEndpoints(cleaned,edgeTarget,snapshot.nodes,explicit) : cleaned
  }
  const cardScope = { canvasId: scopedCanvasId, nodes: snapshot.nodes, edges: snapshot.edges,
    targetId: source?.id ?? nodeId, diagramUrls: canvasDiagrams }
  const resolveCards = (text: string, meta?: typeof node.meta, verify = false) => capabilityVideoCardInput(
    input.projectId, sendText(text), input.vendor, mediaParams, meta, verify, explicit, cardScope, gateway.readOtherReferenceCanvases)
  const cardInput = isVideo ? await resolveCards(prompt, node.meta) : undefined
  let kind = input.kind || defaultKindForIntent(intent, cardInput?.hasReferences ?? (references.length > 0))
  const originalPrompt = prompt
  const shotInput = async (text: string, accepted?: typeof node) => {
    if (editBase) return { prompt: whiteBase ? blockingEditLineArtPrompt(text) : text, extras: referenceParams }
    if (imageDraft || shotDeliveryId) return { prompt: blockingLineArtPrompt(imageDraft?.prompt ?? text), extras: referenceParams }
    if (!isVideo && !imageShotCue) return { prompt: text, extras: referenceParams }
    const usesEdgeRefs = !input.references?.length && !source?.references?.length
    const frames = usesEdgeRefs || explicit.length ? snapshot.edges.filter(edge => edge.target === (source?.id ?? node.id)
      && (edge.mode === 'first_frame' || edge.mode === 'last_frame'))
      .map(edge => sourceNodeAssetUrl(snapshot.nodes.find(row => row.id === edge.source))).filter(Boolean) : []
    const usePrepared = text === originalPrompt && (!accepted || (
      accepted.meta?.verifyVideoCardMentions === node.meta?.verifyVideoCardMentions
      && JSON.stringify(accepted.meta?.videoAssetBindings) === JSON.stringify(node.meta?.videoAssetBindings)))
    const cards = usePrepared ? cardInput : isVideo ? await resolveCards(text, accepted?.meta ?? node.meta, !!cardInput) : undefined
    if (cards && !input.kind) kind = defaultKindForIntent(intent, cards.hasReferences)
    if (referenceMode) kind=referenceMode.kind
    const protectedRequest=protectCapabilityShotReferences(diagrams,cards?.prompt??sendText(text),cards?.extras??mediaParams,kind,input.vendor,frames,explicit)
    if(!referenceMode) return protectedRequest
    if(frames.length) throw new Error('当前参考模式不能同时保留首尾帧和 @站位图，请选择兼容模式或调整参考槽。')
    return {...protectedRequest,extras:videoReferenceWire(referenceMode,protectedRequest.extras,node.meta)}
  }
  // Reject a diagram used as a required frame before queuing or asking to spend.
  const preparedInput = await shotInput(prompt)
  snapshot = { ...snapshot, nodes: snapshot.nodes.map(item => item.id === nodeId ? { ...item,
    meta: { ...item.meta, ...(shotDeliveryId && input.params), modelKey: input.modelKey, modelAlias: input.modelKey, modelVendor: input.vendor, capabilityGenerationId: deliveryId },
    runs: [{ id: deliveryId, status: 'queued', taskKind: intent, startedAt: Date.now(), updatedAt: Date.now() }, ...(Array.isArray(item.runs) ? item.runs : [])] } : item) }
  const delivery: GenerationDeliveryRecord = retryOriginal ? { ...retryOriginal } : {
    id: deliveryId, projectId: input.projectId, canvasId, nodeId, requestedNodeId: input.nodeId,
    ...(shotDeliveryId && { blockingForVideoNodeId: input.blockingForVideoNodeId }),
    ...(shotDeliveryId && { shotBlockingCue:snapshotShotBlockingCue(node) }),
    ...(shotDeliveryId && sixhomeShot4kDelivery(input.vendor,{kind,extras:preparedInput.extras}) && {shotBlocking4kDelivery:true}),
    expectedResultId: canvasResultId(node.result), expectedRunId: deliveryId,
    vendor: input.vendor, modelKey: input.modelKey, signature, results: [], status: 'generating', createdAt: Date.now(), updatedAt: Date.now(),
  }

  const projectName = readProject(input.projectId)?.name
  const sentVideoText=(text:string,cue:string,scope:CanvasSnapshot)=>{
    if (isVideo && explicit.length) {
      const paired=shotBlockingLinksForCanvas(scope.nodes).some(link=>link.videoId===edgeTarget.id)
      return withShotDiagramSpatialInstruction(paired ? text : withShot(text,cue))
    }
    const composed=withShot(text,cue)
    return isVideo ? videoPromptWithBlockingEndpoints(composed,source??node,scope.nodes) : composed
  }
  const confirmGenerationSpend = (submittedPrompt: string) => gateway.confirmSpend({
    projectId: input.projectId, ...(projectName ? { projectName } : {}), nodeId, intent,
    vendor: input.vendor, modelKey: input.modelKey, prompt: sentVideoText(submittedPrompt,approvedCue,initialSnapshot),
    ...(shotDeliveryId && input.blockingForVideoNodeId && {shotBlocking:describeShotSpend(initialSnapshot.nodes,input.blockingForVideoNodeId,
      listAvailableModels(false).find(model => model.kind === 'image' && model.vendor === input.vendor && model.modelKey === input.modelKey)?.label || input.modelKey, editBase)}),
  })
  const shotGrant = shotDeliveryId ? await confirmGenerationSpend(preparedInput.prompt) : null
  if (shotDeliveryId && !shotGrant) throw new Error('本次站位图生成未获费用确认，尚未提交。')
  if (retryOriginal) {
    const original = assertRetryOriginalFrame(await gateway.readDoc(scopedCanvasId),retryOriginal)
    const sent = originalShotMerchantPrompt(retryOriginal,original)
    if (sent !== preparedInput.prompt || editBase || imageDraft || approvedCue || kind !== 'text_to_image') throw new Error('重试的实际上游请求与对账时的首图不同。')
    const audit = await auditShotClaim(retryOriginal,sent)
    assertRetryOriginalFrame(await gateway.readDoc(scopedCanvasId),retryOriginal)
    claimAuthorizedShotRetry(retryOriginal,input.retryAuthorizationId!,audit)
  }

  // 先把节点以「排队中」态写出去——A 模式：节点立即出现在画布（所见即所得）；B 模式：落盘占位。
  snapshot = setNodeStatusInSnapshot(snapshot, nodeId, 'queued')
  await gateway.apply(snapshot, initialSnapshot, scopedCanvasId, nodeId !== input.nodeId ? [nodeId] : undefined)
  // The renderer resolves the project's reference names when a templated video is written.
  // Use that accepted text for the receipt and provider request as well.
  const usesAssetSection = intent === 'video' && videoAssetSectionHeader.test(prompt)
  let accepted: typeof node | undefined
  if (usesAssetSection) {
    accepted = (await gateway.readDoc(scopedCanvasId)).nodes.find(item => item.id === nodeId)
    if (!accepted?.prompt || accepted.meta?.capabilityGenerationId !== deliveryId) throw new Error('视频提示词已变化，请重新核对素材引用')
    prompt = accepted.prompt.trim()
  }

  // 付费确认：A 模式弹实时卡，真人点确认才铸令牌；B 模式只认 env 逃生口。
  // 不在此硬拦——enforcement 仍在 runTask 内的 assertAndConsumeSpendGrant（红队不变量：主进程硬闸）；
  // 未确认 = 不带 grantId，runTask 会 fail-fast 抛「未确认」并秒回，不死等、不烧额度。
  const approvedInput = usesAssetSection ? await shotInput(prompt, accepted) : preparedInput
  const grantId = shotGrant ?? await confirmGenerationSpend(approvedInput.prompt)

  // queued 已经写回，确认期间也可能有移动/参数同步。重读作为下一次写入基线，
  // 避免把自己的 queued 更新误判为并发变更，也不能覆盖确认期间的用户编辑。
  const queuedSnapshot = await gateway.readDoc(scopedCanvasId)
  snapshot = setNodeStatusInSnapshot(queuedSnapshot, nodeId, 'running')
  const readyNode = snapshot.nodes.find(item => item.id === nodeId)
  const baseText = (value: string) => (isVideo ? applyBlockingReference(value, '') : value).trim()
  if (snapshot.capabilityCanvasId !== scopedCanvasId || !readyNode || readyNode.locked || baseText(readyNode.prompt || '') !== baseText(prompt) || readyNode.meta?.capabilityGenerationId !== deliveryId
    || canvasRunId(readyNode.runs) !== deliveryId || canvasResultId(readyNode.result) !== delivery.expectedResultId) throw new Error('目标节点已变化，尚未提交生成')
  if (shotDeliveryId) {
    const sourceRefsChanged = JSON.stringify(source?.references ?? []) !== JSON.stringify(readyNode.references ?? [])
    const currentBase = await resolvedShotBlockingBase(input.projectId, snapshot.nodes, readyNode, canvasId, sourceRefsChanged ? readyNode.references : references)
    if (JSON.stringify(currentBase?.urls) !== JSON.stringify(editBase?.urls))
      throw new Error('确认期间前镜底图已变化，尚未提交生成。')
  }
  const currentCue = checkShot(readyNode)
  const cue = approvedCue === currentCue ? approvedCue : ''
  prompt = sentVideoText(approvedInput.prompt,cue,snapshot)
  if (isVideo && currentCue !== approvedCue) {
    snapshot = { ...snapshot, nodes: snapshot.nodes.map(item => item.id === nodeId ? { ...item, prompt: withShot(item.prompt || '', currentCue) } : item) }
  }
  await gateway.apply(snapshot, queuedSnapshot, scopedCanvasId)
  // Verify the recovery journal is writable before submitting a paid task.
  if (shotDeliveryId) {
    if (retryOriginal) confirmRetryStillUnsubmitted(retryOriginal)
    else if (!claimShotGeneration(delivery)) throw new Error('本镜站位图已由另一请求提交，请检查原任务。')
  } else saveGenerationDelivery(delivery)

  // Capture the host-resolved destination once. A provider may finish after the user changes scenes.
  const sceneDestination = sceneName ? { nodeId, sceneName, nodeTitle: node.title, deferAssetLocalization: false } : {}
  const request = {
    kind,
    prompt,
    extras: {
      ...approvedInput.extras,
      modelKey: input.modelKey,
      modelAlias: input.modelKey,
      projectId: input.projectId,
      nodeId,
      nodeKind: node.kind,
      ...sceneDestination,
      ...(grantId ? { grantId } : {}),
      // 提交幂等键：headless 路自生一个（本路无重试循环故无双发向量，纯纵深防御 + 未来若加重试已护住）。
      idempotencyKey: deliveryId,
    },
  }

  let result: TaskResultLike
  try {
    result = await runTaskFn({ vendor: input.vendor, request })
    if (shotDeliveryId && result.id && !TERMINAL_STATUSES.has(result.status ?? '')) {
      delivery.providerTask = { id: result.id, kind, prompt }
      saveGenerationDelivery(delivery)
    }

    // 异步 vendor 首调返 queued/processing → 本进程内轮询到终态（视频给更长超时）。无 fetch 注入则不轮询。
    if (fetchTaskResultFn && result.status && !TERMINAL_STATUSES.has(result.status)) {
      // 慢 vendor（如 runninghub/ComfyUI 队列可达数分钟）可经 OXLYC_POLL_TIMEOUT_MS 调大本进程轮询上限，
      // 否则 240s/300s 到点 break → 结果未取回（headless 返 queued）。缺省维持原值。
      const envPoll = Number(process.env.OXLYC_POLL_TIMEOUT_MS)
      const timeoutMs = Number.isFinite(envPoll) && envPoll > 0 ? envPoll : (kind === 'text_to_video' || kind === 'image_to_video' ? 300000 : 240000)
      // 轮询间隔与渲染层同策：视频 3s、其余 1.5s（厂商文档要求查询间隔 ≥3-5s，见
      // docs/archive/plan/2026-07-31-seedance-api-contract-reconciliation.md §三）。跨进程边界拿不到
      // 渲染层的 resolvePollIntervalMs，故此处是**配对常量，改一处必改另一处**（同 vendorErrorIpc
      // 的 MARKER 约定）。本循环一次只跑一个任务，不存在批量同相位问题，故不叠抖动/退避。
      const pollIntervalMs = kind === 'text_to_video' || kind === 'image_to_video' || ['flova', 'seko', 'skywork'].includes(input.vendor) ? 3000 : 1500
      const startedAt = Date.now()
      while (result.status && !TERMINAL_STATUSES.has(result.status)) {
        if (Date.now() - startedAt > timeoutMs) break
        await delay(pollIntervalMs)
        const polled = await fetchTaskResultFn({
          taskId: result.id || '',
          ...(delivery.shotBlocking4kDelivery && {shotBlocking4kDelivery:true}),
          projectId: input.projectId,
          ...sceneDestination,
          vendor: input.vendor,
          taskKind: kind,
          prompt,
          modelKey: input.modelKey,
        })
        result = polled.result
      }
    }
  } catch (error) {
    // 失败（含未授权/超时）→ 把节点落 error 态写出去（A 模式：用户立刻看到失败 + 原因），再透传错误给 agent。
    const message = error instanceof Error ? error.message : String(error)
    try {
      const current = await gateway.readDoc(scopedCanvasId)
      if (current.nodes.find(item => item.id === nodeId)?.meta?.capabilityGenerationId === deliveryId) {
        const failed = setNodeStatusInSnapshot(current, nodeId, 'error', message)
        await gateway.apply(syncShotBlockingAfterGeneration(failed, nodeId), current, scopedCanvasId)
      }
    } catch {
      /* 写 error 态失败不掩盖原始错误 */
    }
    throw error
  }

  if (result.status === 'succeeded') {
    const submittedParams = approvedInput.extras === referenceParams ? input.params : approvedInput.extras
    const results = generationResults(result, delivery, prompt, intent, submittedParams)
    if (results.length) {
      const completed: GenerationDeliveryRecord = { ...delivery, results, status: 'pending', updatedAt: Date.now() }
      // Assets are durable before touching the canvas. A failed/late renderer ACK is delivery-only.
      saveGenerationDelivery(completed)
      const delivered = await deliverSavedGeneration(completed, gateway)
      if (imagePlan && imageBridge && nodeId === source?.id && results[0].url) {
        try { await deliverBlockingImage(imagePlan, results[0].url, imageBridge) }
        catch (error) { return { ...delivered, blockingNotice: error instanceof Error ? error.message : '请从本场节点采用生成结果。' } }
      }
      if (imageDraft && !imagePlan && delivered.status === 'succeeded') return { ...delivered, blockingNotice: blockingNodeImageNotice }
      return delivered
    }
  }

  // Failed or still-running provider tasks retain their status; completed assets use the common delivery path above.
  if (shotDeliveryId && result.status === 'failed')
    saveGenerationDelivery({ ...delivery, error: result.error || '站位图任务失败，请检查原任务后再决定是否重新生成。', updatedAt: Date.now() })
  const current = await gateway.readDoc(scopedCanvasId)
  if (current.nodes.find(item => item.id === nodeId)?.meta?.capabilityGenerationId === deliveryId) {
    const updated = writeResultToSnapshot(current, nodeId, result, intent)
    await gateway.apply(syncShotBlockingAfterGeneration(updated, nodeId), current, scopedCanvasId)
  }

  const primary = (result.assets || [])[0]
  const text = intent === 'text' ? extractTextFromRaw(result.raw) : (typeof primary?.text === 'string' ? primary.text : '')
  return { nodeId, targetCanvasId: canvasId, status: result.status || 'unknown', assets: result.assets || [], ...(text ? { text } : {}),
    ...(result.status === 'failed' ? { error: result.error || '生成失败，服务未返回具体原因' } : {}) }
}
