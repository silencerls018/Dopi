import type { GenerationNodeResult, GenerationNodeTaskKind } from '../../../../electron/shared/generationResult'
export type { GenerationNodeResult, GenerationNodeTaskKind, GenerationProvenance, GenerationResultType } from '../../../../electron/shared/generationResult'
import type { GenerationNodeKind } from './generationNodeKinds'
import type { NodeRenderKind } from '../../project/projectCategories'
import type { NodeSticker } from '../stickers/stickerModel'

export type { GenerationNodeKind } from './generationNodeKinds'

// recoverable：异步任务超时但上游可能仍在跑/已出片——可「重新拉取结果」找回，不是失败。
// 刻意独立于 error：① 不进红色错误桶误导用户 ② 批量/下游逻辑不把它当真失败传染。
export type GenerationNodeStatus = 'idle' | 'queued' | 'running' | 'success' | 'error' | 'recoverable'

export { CATEGORY_IDS, getDefaultCategoryForNodeKind, type BuiltinCanvasCategoryId } from '../../../../electron/shared/canvasNodeDefaults'

/** 自定义分类可使用任意字符串标识。 */
export type CategoryId = string

export type GenerationNodeProgress = {
  runId?: string
  taskId?: string
  query?: import('../runner/recoverableTimeout').RecoverableTimeoutDetail
  taskKind?: GenerationNodeTaskKind
  phase?: string
  message?: string
  percent?: number
  updatedAt: number
}

export type GenerationNodeRunStatus = Exclude<GenerationNodeStatus, 'idle'> | 'cancelled'

export type GenerationNodeRunRecord = {
  id: string
  status: GenerationNodeRunStatus
  taskId?: string
  query?: import('../runner/recoverableTimeout').RecoverableTimeoutDetail
  taskKind?: GenerationNodeTaskKind
  assetId?: string
  assetRefId?: string
  progress?: GenerationNodeProgress
  resultId?: string
  shotBlockingCue?: GenerationNodeResult['shotBlockingCue']
  error?: string
  raw?: unknown
  startedAt: number
  updatedAt: number
  completedAt?: number
  durationSeconds?: number
}

/**
 * Phase C5: Tiptap document JSON for inline-editable `text`-kind node bodies.
 * Kept structurally loose so the canvas model doesn't couple to @tiptap types;
 * consumers cast to JSONContent at the editor boundary.
 */
export type TiptapDocJson = { type: 'doc'; content?: unknown[] }

export type GenerationCanvasNode = {
  /** Node-relative decorations, persisted with the node and independent of its media. */
  stickers?: NodeSticker[]
  /** Creation order for recently added media, independent of later edits. */
  createdAt?: number
  id: string
  kind: GenerationNodeKind
  title: string
  position: { x: number; y: number }
  size?: { width: number; height: number }
  prompt?: string
  references?: string[]
  result?: GenerationNodeResult
  history?: GenerationNodeResult[]
  progress?: GenerationNodeProgress
  runs?: GenerationNodeRunRecord[]
  status?: GenerationNodeStatus
  error?: string
  meta?: Record<string, unknown>
  /**
   * Phase E: category this node belongs to within the project's directory tree.
   */
  categoryId?: CategoryId
  groupId?: string
  /**
   * S6-4 节点锁(N11)：用户锁定的节点，AI 不能改 prompt/删除/接入边（gate deny），
   * 出边引用照常（定妆用途）。对用户是软门：点锁标一次解锁。事件 source 恒 user。
   */
  locked?: boolean
  /**
   * E.2C-15 语义收窄：**仅用于跨分类独立副本**。
   * 当一个节点从 A 分类拖到 B 分类时，B 中的新副本 derivedFrom = A 节点 id。
   * 这是只读元数据，不做双向同步。
   * 同分类内"基于此重新生成"用 `regeneratedFrom` 字段，避免语义混淆。
   */
  derivedFrom?: string
  /**
   * E.2C-15 新增：同分类内"基于此节点重新生成变体"的关系。
   * 与 derivedFrom 不同，这是同分类血缘链（V1 → V2 → V3），UI 不显示"独立副本"角标。
   */
  regeneratedFrom?: string
  /** 创建或移入分镜时分配，移动位置不改变镜号。 */
  shotIndex?: number
  /**
   * E.2C-15 新增：节点渲染样式分发 key。
   * 决定 BaseGenerationNode 走哪个 render 组件（ShotFrameNode / CharacterCardNode 等）。
   * 新建节点时按 category.defaultNodeRenderKind 写入。可选，缺省时按 categoryId 推断。
   */
  renderKind?: NodeRenderKind
  /** Phase C5: rich-text document body for inline-editable `text` nodes (Tiptap JSON). */
  contentJson?: TiptapDocJson
}

export type NodeGroup = {
  id: string
  name: string
  categoryId: CategoryId
  nodeIds: string[]
  /** 可选父组；旧快照无此字段时仍是原来的平级组。 */
  parentGroupId?: string
  /** Stable business key used by deterministic/local batch delivery. */
  groupKey?: string
  /** Optional semantic role for nested boards (for example a scene board). */
  groupRole?: string
  color?: string
  frameBounds?: { x: number; y: number; w: number; h: number }
  collapsed?: boolean
  /** Move members together without locking prompts, results or connections. */
  layoutLocked?: boolean
  /**
   * 组入参：连到这个组上的来源节点。**只是声明**——真边仍是普通 node→node 边（见 model/groupInputLinks.ts）。
   * 作用是让「以后新进组的成员自动补一根同款边」有据可依。旧快照无此字段 → optional。
   */
  inputLinks?: { sourceNodeId: string; mode?: GenerationCanvasEdgeMode }[]
  /**
   * 组出参：把这个组作为输入源的目标节点。每个当前/未来成员各物化一条 member→target 真边。
   * 旧快照无此字段 → optional。
   */
  outputLinks?: { targetNodeId: string }[]
  createdAt: number
  updatedAt: number
}

export type GenerationCanvasEdge = {
  id: string
  source: string
  target: string
  mode?: GenerationCanvasEdgeMode
  /**
   * 落入同一 target 的放入顺序（0,1,2…）。数组参考槽（image_ref，characterIndexed）按它对应
   * prompt 的 character1..N；保住「谁是 character1」。建边时由 connectNodes 按「该 target 现有边数」
   * 赋递增值（全模式单调，全局插入序）。显示(resolveReferenceSlots)与生成(resolveGenerationReferences)
   * 都按 order 排序落槽——同一真相源、顺序稳定，杜绝「显示读 meta、生成读边」分裂（audit 2026-06-16 §1d）。
   * 旧快照无此字段：排序退化为保持原数组序（与历史行为一致），故 optional、向后兼容。
   */
  order?: number
  /**
   * 溯源：这条边是由哪个组的输入或输出声明物化出来的（见 model/groupInputLinks.ts）。
   * 只用于**撤边时不误伤手工边**——成员移出组时只撤 viaGroupId 命中的那些。
   * 手动连的边恒无此字段。不参与任何读边/落槽逻辑。
   */
  viaGroupId?: string
  /** This edge locates the source of a file selected in the target's @ references. */
  viaPromptReference?: boolean
}

export type GenerationCanvasEdgeMode =
  | 'reference'
  | 'first_frame'
  | 'last_frame'
  | 'style_ref'
  | 'character_ref'
  | 'composition_ref'

export type CanvasGenerationDefaults = Partial<Record<'image' | 'video', Record<string, unknown>>>

export type GenerationCanvasSnapshot = {
  generationDefaults?: CanvasGenerationDefaults
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  /** S5-b-0:选区是会话态——工具视图(readSnapshot)带,持久化视图(readDocumentSnapshot)不带。 */
  selectedNodeIds?: string[]
  groups: NodeGroup[]
}
