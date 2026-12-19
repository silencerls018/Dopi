// 通用素材引用系统 —— 统一契约（与生成节点解耦，谁用谁声明槽）。
// 这是「一处素材池真相源」的底座：把画布产出 / 项目文件两类来源归一成同一个 AssetRef。
//
// R1 关键设计——「渲染地址」与「传输地址」分离：
//   - renderUrl：给界面看的本地地址（oxlyc-local:// 或 http），AssetTile 缩略图就读它。
//     它**不保证 vendor 够得着**，所以绝不能直接发给模型。
//   - 传输地址（vendor 可达 URL）**不在此存储**——它在「发送那一刻」由 origin 线索现算
//     （本地素材需先推到 vendor 够得着的地方）。这条传输能力是 P1 发送链的事，此处只负责带上线索。

import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { listNodeMediaResults, resultIdentity } from '../generationCanvas/model/nodeResultLifecycle'
import type { WorkspaceFileNode } from '../../../electron/workspace/workspaceFileIndex'
import { buildWorkspaceFileUrl } from '../explorer/workspaceFileDrag'

export type AssetKind = 'image' | 'video' | 'audio'
export type AssetSource = 'canvas' | 'project'
export type AssetSemanticTag = 'character' | 'scene' | 'prop'
export type AssetAudioTag = 'music' | 'voice' | 'sound'

/** 发送时解析「传输地址」所需的来源线索（discriminated union，给 R1 解析器用）。 */
export type AssetOrigin =
  | { source: 'canvas'; nodeId: string; resultId?: string }
  | { source: 'project'; projectId: string; relativePath: string }

export type AssetRef = {
  /** Published library identity in video reference pickers. These rows are never project-file management entries. */
  dramaAsset?: import('../../../electron/shared/drama/videoAssetDirectory').DramaVideoAsset & { reservedBaseAliases?: string[] }
  dramaSource?: { id: string; displayName?: string; canvasTitleOverride?: boolean }
  /** 其他场次仅按媒体 URL 引用，不能连到当前画布的同名节点。 */
  otherCanvas?: boolean
  canvasId?: string
  /** 稳定身份，用于去重 / React key。画布=节点 id；项目文件=relativePath。 */
  id: string
  kind: AssetKind
  name: string
  createdAt?: string
  updatedAt?: string
  /** 项目文件大小；上传去重只作快速候选判断，不复制文件内容。 */
  size?: number
  /** 用户给画布素材指定的内容分类；视频/声音仍只按媒体类型筛选。 */
  semanticTag?: AssetSemanticTag
  /** 声音的可选细分；未设置时仍属于“音频”总分类。 */
  audioTag?: AssetAudioTag
  /** 渲染地址：界面展示用（oxlyc-local:// 或 http），不保证 vendor 可达。 */
  renderUrl: string
  /** 可选小预览，缺省回落 renderUrl。 */
  thumbUrl?: string
  /** 落盘素材所属的画布节点；用于从项目素材删除时同步清理全项目素材。 */
  ownerNodeId?: string
  ownerCategoryId?: string
  /** 画布节点中的单个生成结果；同一节点多图时用于精确设主图/删除。 */
  ownerResultId?: string
  isHistoricalResult?: boolean
  source: AssetSource
  /** 传输地址解析线索（见文件头 R1 说明）。 */
  origin: AssetOrigin
}

// The same canvas result has different list IDs in the project browser and
// the results board. Use the owning node for its primary recording in both.
export function audioAssetPaletteKey(asset: Pick<AssetRef, 'id' | 'ownerNodeId' | 'ownerResultId' | 'isHistoricalResult'>): string {
  if (!asset.ownerNodeId) return asset.id
  return asset.isHistoricalResult && asset.ownerResultId ? `${asset.ownerNodeId}:${asset.ownerResultId}` : asset.ownerNodeId
}

export function audioDisplayName(name: string): string {
  return name.trim().replace(/\.(?:wav|wave|mp3|m4a|aac|ogg|oga|opus|flac|aif|aiff|wma|amr|ac3|webm)$/i, '').trim()
}

const ASSET_KINDS: ReadonlySet<string> = new Set<AssetKind>(['image', 'video', 'audio'])

/** 画布节点 → 全部媒体 AssetRef；主结果与 history 去重展开，同一节点多图不再只露主图。 */
export function canvasNodeToAssetRefs(node: GenerationCanvasNode): AssetRef[] {
  const directoryId = node.meta?.dramaAssetId || node.meta?.assetId
  const rawTag = node.meta?.visualTag
  const semanticTag: AssetSemanticTag | undefined = rawTag === 'character' || rawTag === 'scene' || rawTag === 'prop' ? rawTag : undefined
  const rawAudioTag = node.meta?.audioTag
  const audioTag: AssetAudioTag | undefined = rawAudioTag === 'music' || rawAudioTag === 'voice' || rawAudioTag === 'sound' ? rawAudioTag : undefined
  return listNodeMediaResults(node).map((result) => {
    const identity = resultIdentity(result)
    const renderUrl = String(result.url || result.thumbnailUrl || '').trim()
    const thumbUrl = String(result.thumbnailUrl || '').trim()
    // Legacy results can have an invalid timestamp. Keep the image available as undated.
    const createdAt = result.createdAt ? new Date(result.createdAt).toJSON() ?? undefined : undefined
    return {
      id: `${node.id}:${identity}`,
      kind: result.type as AssetKind,
      name: (result.type === 'audio' ? audioDisplayName(node.title || '') : node.title?.trim()) || result.type,
      ...(typeof directoryId === 'string' ? { dramaSource: { id: directoryId,
        ...(node.meta?.canvasTitleOverride === true && { canvasTitleOverride: true }),
        displayName: typeof node.meta?.dramaDisplayName === 'string' ? node.meta.dramaDisplayName : undefined } } : {}),
      createdAt,
      updatedAt: createdAt,
      ...(result.type === 'image' && semanticTag ? { semanticTag } : {}),
      ...(result.type === 'audio' && audioTag ? { audioTag } : {}),
      renderUrl,
      thumbUrl: thumbUrl || undefined,
      ownerNodeId: node.id,
      ...(node.categoryId && { ownerCategoryId: node.categoryId }),
      ownerResultId: identity,
      ...(identity !== (node.result && resultIdentity(node.result)) ? { isHistoricalResult: true } : {}),
      source: 'canvas',
      origin: { source: 'canvas', nodeId: node.id, resultId: identity },
    }
  })
}

/** 项目文件节点 → AssetRef；非素材类（目录/文档/纯文本）返回 null。URL 现算（项目文件不存 url）。 */
export function workspaceNodeToAssetRef(node: WorkspaceFileNode, projectId: string): AssetRef | null {
  if (!ASSET_KINDS.has(node.kind)) return null
  return {
    id: node.mediaKey || node.relativePath,
    kind: node.kind as AssetKind,
    name: node.kind === 'audio' ? audioDisplayName(node.name) : node.name,
    updatedAt: node.updatedAt,
    size: node.size,
    renderUrl: buildWorkspaceFileUrl(projectId, node.mediaKey || node.relativePath),
    ...(node.semanticTag ? { semanticTag: node.semanticTag } : {}),
    source: 'project',
    origin: { source: 'project', projectId, relativePath: node.relativePath },
  }
}

/** 数组内移动一项(from→to),返回新数组;越界/同位 → 原样返回。tile 拖拽重排用,纯函数便于单测。 */
export function moveArrayItem<T>(arr: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= arr.length || to < 0 || to >= arr.length || from === to) return arr.slice()
  const next = arr.slice()
  const [item] = next.splice(from, 1)
  next.splice(to, 0, item)
  return next
}

/** 按种类 + 名字模糊搜索过滤素材（picker 用，纯函数便于单测）。 */
export function filterAssets(assets: AssetRef[], opts: { query?: string; accept?: AssetKind[] } = {}): AssetRef[] {
  const query = (opts.query || '').trim().toLowerCase()
  const accept = opts.accept && opts.accept.length ? opts.accept : null
  return assets.filter((asset) => {
    if (accept && !accept.includes(asset.kind)) return false
    if (query && !asset.name.toLowerCase().includes(query) && !asset.dramaAsset?.aliases.some(alias => alias.toLowerCase().includes(query))) return false
    return true
  })
}

/** 把项目文件树（含目录 children）压平成节点列表，供 mapper 逐个解析。 */
export function flattenWorkspaceFiles(nodes: WorkspaceFileNode[]): WorkspaceFileNode[] {
  const out: WorkspaceFileNode[] = []
  const walk = (list: WorkspaceFileNode[]) => {
    for (const node of list) {
      out.push(node)
      if (node.children && node.children.length) walk(node.children)
    }
  }
  walk(nodes)
  return out
}

export function selectedAudioAssets(assets: readonly AssetRef[], ids: Iterable<string>, contextId: string): AssetRef[] {
  const selected = Array.from(ids)
  if (selected.length < 2 || !selected.includes(contextId)) return []
  const byId = new Map(assets.map(asset => [asset.id, asset]))
  const clips: AssetRef[] = []
  for (const id of selected) {
    const clip = byId.get(id)
    if (clip?.kind !== 'audio' || !clip.renderUrl) return []
    clips.push(clip)
  }
  return clips
}
