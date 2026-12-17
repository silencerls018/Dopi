/**
 * @ 引用的候选聚合（图类）。
 *
 * 扩展前：候选只有「当前节点已连好的参考图」——想引一张素材库里的图，得先手动拖进来再 @。
 * 扩展后：素材库 + 画布上任何已出图的节点也能直接 @，**选中即自动建立真实引用**。
 *
 * ⚠️ 这一项最要命的约束是「别抄坏」：竞品那套「语言化引用」靠模型自觉、静默失败。
 * 我们的强项是结构化连线 + 能力校验 + 拒发闸，所以 **@ 的东西必须落到真实结构化引用**：
 * 画布节点 → 建一条真边；素材库图 → 落进上传参考槽。绝不只在文本里留一句话。
 *
 * 为什么只收**已经有 URL** 的候选（还没生成的节点不进候选）：
 * mention 的持久化形态是 `@[asset:<url>]`（promptMentions.ts），身份就是 URL；
 * 发送投影 `projectPromptForSend` 也按 URL 在有序参考数组里查下标换成 `@imageN`。
 * 一个还没生成的节点没有 URL，要收它就得引入**第二种 mention kind**（按 nodeId 锚定）——
 * 那是文本类引用那一轮的事，这轮不动，免得把「编号一致性」这条唯一真相源搞脏。
 */
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { referenceNumberingToMentions, resolveReferenceNumbering } from './referenceNumbering'
import type { AssetSemanticTag } from '../../assets/assetTypes'
import type { PromptMentionKind, PromptMentionReference } from '../../assets/promptMentions'
import type { AssetRef } from '../../assets/assetTypes'
import { createDramaVideoLookup } from '../../../../electron/shared/drama/videoReferenceLookup'
import { assetNameKey, isAssetCategory } from '../../assets/categorySource'
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import { shotDiagramSources } from './shotDiagramSources'
import { shotDiagramMentionChoices } from './shotDiagramMentionChoices'
import { referenceFileKey } from '../../../../electron/shared/drama/canvasCardImage'

export type MentionLibraryAsset = { id: string; name: string; url: string; kind: PromptMentionKind; semanticTag?: AssetSemanticTag; thumbUrl?: string; dramaAsset?: AssetRef['dramaAsset'] }

export type MentionCandidateGroup = 'current' | 'canvas' | 'library'

export type MentionCandidate = {
  /** React key / 去重键。 */
  key: string
  url: string
  label: string
  group: MentionCandidateGroup
  assetKind: PromptMentionKind
  /** 'current' 专有：它在有序参考数组里的 0-based 下标（= chip 上显示的「图片N」减一）。 */
  referenceIndex?: number
  /** 'current' 专有：档案声明的措辞（6home：图 / 音频）。chip 用它显示成 @图N 那套写法。 */
  referenceLabel?: string
  /** 'canvas' 专有：来源节点 id；选中后要给它建一条真边。 */
  sourceNodeId?: string
  semanticTag?: AssetSemanticTag
  thumbUrl?: string
}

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
  const current = currentMentionReferences(target, nodes, edges).filter(ref => !diagrams?.has(ref.url))
  const seen = new Set(current.map(reference => referenceFileKey(reference.kind, reference.url)))
  const diagramChoices = params.insideAssetSection ? shotDiagramMentionChoices(target,nodes,query) : []
  for (const item of diagramChoices) seen.add(referenceFileKey(item.assetKind, item.url))
  const versions = libraryAssets.flatMap(asset => asset.dramaAsset || [])
  const term = normalized(query)
  const allowed = term && params.sceneLooks ? [...params.sceneLooks].find(([name]) => normalized(name) === term)?.[1] : undefined
  const lookup = createDramaVideoLookup(versions)
  const named = new Set<string>()
  const connected = new Set(current.map(ref => referenceFileKey(ref.kind, ref.url)))
  const connectedNames = new Map<string, string>()
  const out: MentionCandidate[] = []

  const imageKey = (node: GenerationCanvasNode) => node.result?.type === 'image' && node.result.url
    ? assetNameKey(node.title) + '\u0000' + referenceFileKey('image', node.result.url) : ''
  const classified = new Set(nodes.filter(node => node.id !== target.id && !node.meta?.projectReferenceProxy &&
    isAssetCategory(node.categoryId)).map(imageKey).filter(Boolean))
  const newestFirst = nodes.map((node, index) => ({ node, index })).filter(({ node }) =>
    isAssetCategory(node.categoryId) || !classified.has(imageKey(node))).sort((a, b) => {
    const byMirror = Number(!!a.node.meta?.classificationMirrorOf) - Number(!!b.node.meta?.classificationMirrorOf)
    if (byMirror) return byMirror
    const aTime = a.node.createdAt ?? Number(a.node.id.match(/\d{12,}/)?.[0] || 0)
    const bTime = b.node.createdAt ?? Number(b.node.id.match(/\d{12,}/)?.[0] || 0)
    return bTime - aTime || b.index - a.index
  })
  function nodeAsset(node: GenerationCanvasNode): MentionLibraryAsset[] {
    const url = node.result?.url ?? ''
    const kind = referenceAssetKindForNode(node)
    if (node.meta?.projectReferenceProxy || diagrams?.has(url) || (kind !== 'image' && kind !== 'audio' && kind !== 'video')) return []
    const version = kind === 'image' ? lookup(node) : undefined
    const name = version?.name || node.title?.trim() || url.split('/').pop() || node.id
    const tag = node.meta?.visualTag
    return [{ id: node.id, name, url, kind, thumbUrl: node.result?.thumbnailUrl,
      ...(version && { dramaAsset: { ...version.card, aliases: version.aliases } }),
      ...(kind === 'image' && (tag === 'character' || tag === 'scene' || tag === 'prop') && { semanticTag: tag }) }]
  }
  const local = newestFirst.filter(({ node }) => node.id !== target.id).flatMap(({ node }) => nodeAsset(node))
  // Pending local nodes reserve their names even though a mention needs a real URL.
  const localNames = new Set(local.map(asset => nameKey(asset.kind, asset.name)))
  const exactName = (label: string) => !!term && (normalized(label) === term || nameStem(label) === term)
  const exactLocal = new Set(local.filter(asset => exactName(asset.name)).map(asset => asset.kind))
  const allowedLook = (asset: MentionLibraryAsset) => !allowed || asset.kind !== 'image' || allowed.has(asset.dramaAsset?.id ?? '')

  function add(asset: MentionLibraryAsset, group: 'canvas' | 'library') {
    const { url, dramaAsset: card, kind } = asset
    if (!url || diagrams?.has(url)) return
    const label = asset.name.trim() || url.split('/').pop() || asset.id
    if (exactLocal.has(kind)) {
      if (group !== 'canvas' || !exactName(label)) return
    } else if (!allowedLook(asset) || (group === 'library' && localNames.has(nameKey(kind, label)))) return
    if (!matches(label, term) && !card?.aliases.some(alias => matches(alias, term))) return
    const file = referenceFileKey(kind, url)
    if (connected.has(file)) {
      if (term && !connectedNames.has(file)) connectedNames.set(file, label)
      return
    }
    if (group === 'library' && card ? named.has(card.id) : seen.has(file)) return
    if (card && (group === 'library' || label === card.name)) named.add(card.id)
    seen.add(file)
    out.push({ key: group + ':' + asset.id, url, label, group, assetKind: kind,
      ...(group === 'canvas' && { sourceNodeId: asset.id }),
      ...(asset.thumbUrl && { thumbUrl: asset.thumbUrl }), ...(asset.semanticTag && { semanticTag: asset.semanticTag }) })
  }
  local.forEach(asset => add(asset, 'canvas'))
  for (const canvas of params.canvases ?? []) {
    if (canvas.id === params.activeCanvasId) continue
    for (const node of canvas.snapshot.nodes) for (const asset of nodeAsset(node)) {
      add({ ...asset, id: JSON.stringify([canvas.id, asset.id]) }, 'library')
    }
  }
  libraryAssets.forEach(asset => add(asset, 'library'))

  const currentChoices = current.flatMap((reference): MentionCandidate[] => {
    const label = currentLabel(reference), name = connectedNames.get(referenceFileKey(reference.kind, reference.url))
    if (!name && (exactLocal.has(reference.kind) || !matches(label, term))) return []
    return [{ key: `current:${reference.url}`, url: reference.url, label: name ? label + ' · ' + name : label, group: 'current', assetKind: reference.kind,
      referenceIndex: reference.index - 1, ...(reference.label ? { referenceLabel: reference.label } : {}) }]
  })
  return [...diagramChoices, ...currentChoices, ...out]
}

export function planMentionInsert(candidate: MentionCandidate): MentionInsertPlan {
  if (candidate.group === 'current') {
    return { kind: 'insert', url: candidate.url, index: (candidate.referenceIndex ?? 0) + 1, assetKind: candidate.assetKind }
  }
  if (candidate.group === 'canvas' && candidate.sourceNodeId) {
    return { kind: 'connect', sourceNodeId: candidate.sourceNodeId, url: candidate.url, assetKind: candidate.assetKind }
  }
  return { kind: 'attach', url: candidate.url, assetKind: candidate.assetKind }
}
