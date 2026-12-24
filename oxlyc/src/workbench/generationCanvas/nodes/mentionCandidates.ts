/**
 * 提示词 @ 与参考槽 + 的共用素材目录。
 *
 * 扩展前：候选只有「当前节点已连好的参考图」——想引一张素材库里的图，得先手动拖进来再 @。
 * 扩展后：素材库 + 画布上任何已出图的节点也能直接 @，**选中即自动建立真实引用**。
 *
 * ⚠️ 这一项最要命的约束是「别抄坏」：竞品那套「语言化引用」靠模型自觉、静默失败。
 * 我们的强项是结构化连线 + 能力校验 + 拒发闸，所以 **@ 的东西必须落到真实结构化引用**：
 * 本画布当前结果 → 连线；指定历史版本、跨画布结果与项目文件 → 固定文件 URL。
 *
 * 为什么只收**已经有 URL** 的候选（还没生成的节点不进候选）：
 * mention 的持久化形态是 `@[asset:<url>]`（promptMentions.ts），身份就是 URL；
 * 发送投影 `projectPromptForSend` 也按 URL 在有序参考数组里查下标换成 `@imageN`。
 * 一个还没生成的节点没有 URL，要收它就得引入**第二种 mention kind**（按 nodeId 锚定）——
 * 那是文本类引用那一轮的事，这轮不动，免得把「编号一致性」这条唯一真相源搞脏。
 */
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { numberReferencePanel, referenceNumberingToMentions, resolveReferenceNumbering, resolveReferencePanel } from './referenceNumbering'
import type { ReferenceChoice } from '../../assets/referencePickerModel'
import { listNodeMediaResults, resultIdentity } from '../model/nodeResultLifecycle'
import type { PromptMentionKind, PromptMentionReference } from '../../assets/promptMentions'
import type { AssetRef } from '../../assets/assetTypes'
import { createDramaVideoLookup } from '../../../../electron/shared/drama/videoReferenceLookup'
import { assetNameKey, isAssetCategory } from '../../assets/categorySource'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import { shotDiagramSources } from './shotDiagramSources'
import { shotDiagramMentionChoices } from './shotDiagramMentionChoices'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'

export type MentionLibraryAsset = Pick<AssetRef, 'id' | 'name' | 'kind' | 'thumbUrl' | 'semanticTag' | 'audioTag' | 'dramaAsset'> & {
  url: string
  timestamp?: number
}

function validTime(time: unknown) {
  return typeof time === 'number' && time > 0 && time <= 8.64e15 ? time : undefined
}

export function asMentionLibraryAsset(asset: AssetRef): MentionLibraryAsset {
  const { id, name, renderUrl: url, kind, thumbUrl, semanticTag, audioTag, dramaAsset } = asset
  return {
    id, name, url, kind, thumbUrl, semanticTag, audioTag, dramaAsset,
    timestamp: validTime(Date.parse(asset.createdAt ?? '')) ?? validTime(Date.parse(asset.updatedAt ?? '')),
  }
}

export type MentionCandidateGroup = 'current' | 'canvas' | 'library'

export type MentionCandidate = Omit<ReferenceChoice, 'index'> & {
  /** 'current' 专有：它在有序参考数组里的 0-based 下标（= chip 上显示的「图片N」减一）。 */
  referenceIndex?: number
}

type SourceAsset = MentionLibraryAsset & Pick<ReferenceChoice, 'sourceNodeId' | 'ownerResultId' | 'versionGroup' | 'isHistoricalResult'>

/** 选中一个候选后该干什么。UI 不自己判断，一律问这里。 */
export type MentionInsertPlan =
  /** 本来就是参考 → 直接插 chip。 */
  | { kind: 'insert'; url: string; index: number; assetKind: PromptMentionKind }
  /** 画布节点 → 先建一条真边（过能力校验），再插 chip。 */
  | { kind: 'connect'; sourceNodeId: string; url: string; assetKind: PromptMentionKind }
  /** 素材库图 → 落进上传参考槽，再插 chip。 */
  | { kind: 'attach'; url: string; assetKind: PromptMentionKind }

const normalized = (name: string) => name.normalize('NFKC').trim().toLowerCase()
const matches = (label: string, query: string) => normalized(label).includes(query)
const nameStem = (name: string) => normalized(name)
  .replace(/\.(?:png|jpe?g|webp|gif|bmp|avif|tiff?|mp4|webm|mov|mkv|wav|wave|mp3|flac|aac|ogg|oga|opus|m4a|aiff?)$/u, '')
const nameKey = (kind: PromptMentionKind, name: string) => kind + '\u0000' + nameStem(name)

/**
 * 当前节点参考槽里已填好的参考（有 URL 的那些）——**编号单一真相源**
 * （referenceNumbering.resolveReferenceNumbering）。面板徽标、画布提示词行、文本框 chip、
 * @ 候选、请求里的 @N 全部只认这一份，顺序 = 面板顺序 = 发送顺序。
 */
export function currentMentionReferences(
  target: GenerationCanvasNode,
  nodes: readonly GenerationCanvasNode[],
  edges: readonly GenerationCanvasEdge[],
): PromptMentionReference[] {
  return referenceNumberingToMentions(resolveReferenceNumbering(target, nodes, edges))
}

export function buildMentionCandidates(params: {
  target: GenerationCanvasNode
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
  libraryAssets: readonly MentionLibraryAsset[]
  activeCanvasId?: string
  canvases?: readonly ProjectGenerationCanvasEntry[]
  diagramUrls?: ReadonlySet<string>
  insideAssetSection?: boolean
  sceneLooks?: SceneCharacterLooks
  query: string
  /**
   * 「当前参考」组候选的显示名。**由调用方按档案措辞决定**（6home：图1 / 音频1；
   * 其余档案：图片1 / Image 1 走 i18n）——候选名必须和 chip、请求里的 @N 同一套写法。
   */
  currentLabel: (reference: PromptMentionReference) => string
}): MentionCandidate[] {
  const { target, nodes, edges, libraryAssets, query, currentLabel } = params
  const diagrams = target.kind === 'video' ? params.diagramUrls ?? shotDiagramSources(params.activeCanvasId ?? '', nodes, params.canvases).urls : undefined
  const panel = resolveReferencePanel(target, nodes, edges)
  const current = referenceNumberingToMentions(numberReferencePanel(panel)).filter(ref => !diagrams?.has(ref.url))
  // A pinned old version can share a source node with a live reference. Only
  // resolved edge fills for this exact media kind and file count as linked.
  const linked = new Set<string>()
  for (const { kind, slot, urls } of panel.slots) {
    if (!kind) continue
    for (const fill of slot.fills) {
      if (fill.origin.type === 'edge' && fill.url && urls.includes(fill.url)) linked.add(referenceFileKey(kind, fill.url))
    }
  }
  const assigned = new Set(current.map(reference => referenceFileKey(reference.kind, reference.url)))
  const seen = new Set(assigned)
  const diagramChoices = params.insideAssetSection ? shotDiagramMentionChoices(target,nodes,query) : []
  for (const item of diagramChoices) seen.add(referenceFileKey(item.assetKind, item.url))
  const versions = libraryAssets.flatMap(asset => asset.dramaAsset || [])
  const term = normalized(query)
  const allowed = term && params.sceneLooks ? [...params.sceneLooks].find(([name]) => normalized(name) === term)?.[1] : undefined
  const lookup = createDramaVideoLookup(versions)
  const named = new Set<string>()
  const originals = new Map<string, MentionCandidate>()
  const out: MentionCandidate[] = []

  // Sort equal dates by insertion order, with the later node first. A primary result
  // wins over a historical copy of the same file because it can still be connected.
  const imageKey = (node: GenerationCanvasNode) => node.result?.type === 'image' && node.result.url
    ? assetNameKey(node.title) + '\u0000' + referenceFileKey('image', node.result.url) : ''
  const classified = new Map<string, string>()
  const mirrors = new Set<string>()
  for (const node of nodes) {
    if (node.meta?.classificationMirrorOf) mirrors.add(node.id)
    if (node.id === target.id || node.meta?.projectReferenceProxy || !isAssetCategory(node.categoryId)) continue
    const key = imageKey(node)
    if (key) classified.set(key, node.id)
  }
  const pendingNames = new Set<string>()
  function nodeAssets(node: GenerationCanvasNode, otherCanvasId?: string): SourceAsset[] {
    const primaryKind = referenceAssetKindForNode(node)
    if (node.meta?.projectReferenceProxy || !primaryKind) return []
    const local = otherCanvasId === undefined
    if (local && !node.result?.url && node.title) pendingNames.add(nameKey(primaryKind, node.title))
    const nodeTime = validTime(node.meta?.importedAt) ?? validTime(node.createdAt) ?? validTime(node.meta?.createdAt)
      ?? validTime(Number(node.id.match(/\d{12,}/)?.[0]))
    // A classified copy owns the primary, but the original may still hold older versions.
    const owner = local && !isAssetCategory(node.categoryId) ? classified.get(imageKey(node)) : undefined
    const versionGroup = JSON.stringify([otherCanvasId ?? null, owner ?? node.id])
    const visual = node.meta?.visualTag
    const audio = node.meta?.audioTag
    const results: SourceAsset[] = []
    for (const result of listNodeMediaResults(node)) {
      const kind = result.type
      const url = result.url?.trim()
      if (!url || diagrams?.has(url) || (kind !== 'image' && kind !== 'audio' && kind !== 'video')) continue
      const historical = result !== node.result
      if (owner && !historical) continue
      const version = kind === 'image' ? lookup({ title: node.title, meta: node.meta, result }) : undefined
      const name = version?.name || node.title?.trim() || url.split('/').pop() || node.id
      const ownerResultId = resultIdentity(result)
      results.push({
        id: historical ? JSON.stringify([otherCanvasId ?? null, node.id, ownerResultId]) : local ? node.id : versionGroup,
        versionGroup, ownerResultId, name, url, kind, thumbUrl: result.thumbnailUrl,
        timestamp: validTime(result.createdAt) ?? nodeTime,
        ...(local && { sourceNodeId: node.id }),
        ...(historical && { isHistoricalResult: true }),
        ...(version && { dramaAsset: { ...version.card, aliases: version.aliases } }),
        ...(kind === 'image' && (visual === 'character' || visual === 'scene' || visual === 'prop') && { semanticTag: visual }),
        ...(kind === 'audio' && (audio === 'music' || audio === 'voice' || audio === 'sound') && { audioTag: audio }),
      })
    }
    return results
  }
  const local = nodes.filter(node => node.id !== target.id).reverse().flatMap(node => nodeAssets(node))
  const exactName = (label: string) => !!term && (normalized(label) === term || nameStem(label) === term)
  const exactLocal = new Set(local.filter(asset => !asset.isHistoricalResult && exactName(asset.name)).map(asset => asset.kind))
  const allowedLook = (asset: MentionLibraryAsset) => !allowed || asset.kind !== 'image' || allowed.has(asset.dramaAsset?.id ?? '')
  function add(asset: SourceAsset, group: 'canvas' | 'library') {
    const { url, dramaAsset: card, kind, name, id, ...details } = asset
    if (!url || diagrams?.has(url)) return
    const label = name.trim() || url.split('/').pop() || id
    // Local exact names and unfinished local scenes stay protected during prompt lookup.
    // Browsing must still list distinct files with the same name across the project.
    if (exactLocal.has(kind)) {
      if (group !== 'canvas' || !exactName(label)) return
    } else if (!allowedLook(asset) || (group === 'library' && pendingNames.has(nameKey(kind, label)))) return
    if (term && !matches(label, term) && !card?.aliases.some(alias => matches(alias, term))) return
    const file = referenceFileKey(kind, url)
    if (!assigned.has(file) && (group === 'library' && card ? named.has(card.id) : seen.has(file))) return
    const choice: MentionCandidate = { ...details, key: group + ':' + id, url, label, group, assetKind: kind }
    if (assigned.has(file)) {
      if (!originals.has(file)) originals.set(file, choice)
      return
    }
    if (card && (group === 'library' || label === card.name)) named.add(card.id)
    seen.add(file)
    out.push(choice)
  }

  local.sort((a, b) => Number(!!a.isHistoricalResult) - Number(!!b.isHistoricalResult)
    || Number(mirrors.has(a.sourceNodeId!)) - Number(mirrors.has(b.sourceNodeId!))
    || (b.timestamp || 0) - (a.timestamp || 0))
  local.forEach(asset => add(asset, 'canvas'))
  for (const canvas of params.canvases ?? []) {
    if (canvas.id === params.activeCanvasId) continue
    for (const node of canvas.snapshot.nodes) for (const asset of nodeAssets(node, canvas.id)) add(asset, 'library')
  }
  libraryAssets.forEach(asset => add(asset, 'library'))

  const currentChoices = current.flatMap((reference): MentionCandidate[] => {
    const label = currentLabel(reference)
    const file = referenceFileKey(reference.kind, reference.url)
    const original = originals.get(file)
    if (!original && (exactLocal.has(reference.kind) || !matches(label, term))) return []
    return [{
      ...original, key: 'current:' + reference.url, url: reference.url, group: 'current', assetKind: reference.kind,
      ...(linked.has(file) && { linked: true }),
      originSource: original?.group === 'canvas' ? 'canvas' : 'project',
      label: original && term ? label + ' · ' + original.label : label, title: original?.label,
      referenceIndex: reference.index - 1, ...(reference.label ? { referenceLabel: reference.label } : {}),
    }]
  })
  out.sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
  return [...diagramChoices, ...currentChoices, ...out]
}

export function planMentionInsert(candidate: MentionCandidate): MentionInsertPlan {
  if (candidate.group === 'current') {
    return { kind: 'insert', url: candidate.url, index: (candidate.referenceIndex ?? 0) + 1, assetKind: candidate.assetKind }
  }
  if (candidate.group === 'canvas' && candidate.sourceNodeId && !candidate.isHistoricalResult) {
    return { kind: 'connect', sourceNodeId: candidate.sourceNodeId, url: candidate.url, assetKind: candidate.assetKind }
  }
  return { kind: 'attach', url: candidate.url, assetKind: candidate.assetKind }
}
