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
import type { SceneCharacterLooks } from '../../project/videoAssetCatalog'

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

function matches(label: string, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return label.toLowerCase().includes(q)
}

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
  sceneLooks?: SceneCharacterLooks
  query: string
  /**
   * 「当前参考」组候选的显示名。**由调用方按档案措辞决定**（6home：图1 / 音频1；
   * 其余档案：图片1 / Image 1 走 i18n）——候选名必须和 chip、请求里的 @N 同一套写法。
   */
  currentLabel: (reference: PromptMentionReference) => string
}): MentionCandidate[] {
  const { target, nodes, edges, libraryAssets, query, currentLabel } = params
  const current = currentMentionReferences(target, nodes, edges)
  const seen = new Set(current.map((reference) => reference.url))
  const out: MentionCandidate[] = []
  const versions = libraryAssets.flatMap(asset => asset.dramaAsset || [])
  const roleQuery = query.trim().normalize('NFKC').toLowerCase()
  const allowed = roleQuery && params.sceneLooks ? [...params.sceneLooks].find(([name]) => name.normalize('NFKC').toLowerCase() === roleQuery)?.[1] : undefined
  const lookup = createDramaVideoLookup(versions)
  const named = new Set<string>()
  const connected = new Set(seen)

  current.forEach((reference) => {
    const label = currentLabel(reference)
    const version = query.trim() && versions.find(row => row.imageUrl === reference.url && (!allowed || allowed.has(row.id)) && [row.name, ...row.aliases].some(name => matches(name, query)))
    if (matches(label, query) || version) out.push({
      key: `current:${reference.url}`, url: reference.url, label: version ? label + ' · ' + version.name : label, group: 'current', assetKind: reference.kind,
      referenceIndex: reference.index - 1,
      ...(reference.label ? { referenceLabel: reference.label } : {}),
    })
  })

  const newestFirst = nodes.map((node, index) => ({ node, index })).sort((a, b) => {
    const aTime = a.node.createdAt ?? Number(a.node.id.match(/\d{12,}/)?.[0] || 0)
    const bTime = b.node.createdAt ?? Number(b.node.id.match(/\d{12,}/)?.[0] || 0)
    return bTime - aTime || b.index - a.index
  })
  for (const { node } of newestFirst) {
    if (node.id === target.id) continue
    const url = node.result?.url
    if (!url || connected.has(url)) continue
    const assetKind = referenceAssetKindForNode(node)
    if (assetKind !== 'image' && assetKind !== 'video' && assetKind !== 'audio') continue
    const version = assetKind === 'image' ? lookup(node) : undefined
    if (allowed && assetKind === 'image' && !allowed.has(version?.card.id ?? '')) continue
    if (version ? named.has(version.card.id) : seen.has(url)) continue
    const label = version?.name || (node.title || '').trim() || url.split('/').pop() || node.id
    if (!matches(label, query) && !version?.aliases.some(alias => matches(alias, query))) continue
    if (version && version.name === version.card.name) named.add(version.card.id)
    seen.add(url)
    out.push({ key: `canvas:${node.id}`, url, label, group: 'canvas', assetKind, sourceNodeId: node.id, ...(node.result?.thumbnailUrl ? { thumbUrl: node.result.thumbnailUrl } : {}), ...(assetKind === 'image' && ['character', 'scene', 'prop'].includes(String(node.meta?.visualTag)) ? { semanticTag: node.meta?.visualTag as AssetSemanticTag } : {}) })
  }

  for (const asset of libraryAssets) {
    if (allowed && asset.kind === 'image' && !allowed.has(asset.dramaAsset?.id ?? '')) continue
    if (!asset.url || connected.has(asset.url) || (asset.dramaAsset ? named.has(asset.dramaAsset.id) : seen.has(asset.url))) continue
    const label = (asset.name || '').trim() || asset.url.split('/').pop() || asset.id
    if (!matches(label, query) && !asset.dramaAsset?.aliases.some(alias => matches(alias, query))) continue
    if (asset.dramaAsset) named.add(asset.dramaAsset.id)
    seen.add(asset.url)
    out.push({ key: `library:${asset.id}`, url: asset.url, label, group: 'library', assetKind: asset.kind, thumbUrl: asset.thumbUrl, ...(asset.semanticTag ? { semanticTag: asset.semanticTag } : {}) })
  }

  // 候选必须完整：节点的引用上限只约束“最终能添加几个”，不能让用户在这里找不到项目素材。
  // 大列表由候选面板滚动 + 搜索承载，绝不按前 N 项静默截断。
  return out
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
