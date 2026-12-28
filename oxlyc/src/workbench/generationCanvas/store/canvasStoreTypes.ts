import type { StateCreator } from 'zustand'
import type {
  CanvasGenerationDefaults,
  GenerationCanvasEdge,
  GenerationCanvasNode,
  GenerationCanvasSnapshot,
  GenerationNodeKind,
  GenerationNodeResult,
  GenerationNodeRunRecord,
  GenerationNodeStatus,
  NodeGroup,
} from '../model/generationCanvasTypes'
import type { TidyLayoutMode, TidyLayoutSummary } from './tidyCanvasLayout'
import type { SelectionTidyMode, SelectionTidyResult } from './selectionSquareLayout'
import type { WorkbenchAiMessage } from '../../ai/workbenchAiTypes'
import type { EdgeCapabilityResult } from '../agent/referenceEdgeCapability'
import type { CanvasMutationOptions } from './canvasGuards'
import type { NodeProgressInput, NodeRunRecordInput, NodeRunRecordPatch } from './runRecordHelpers'
import type { CanvasChatAttachment } from '../model/canvasChatAttachment'
import type { EdgePlacement } from '../model/graphOps'

export type ConnectionAnchorSide = 'left' | 'right'

/** 「连到组」的结果：给 UI 出人话用（跳过多少个必须说清，不许静默丢）。 */
export type GroupConnectResult = {
  ok: boolean
  connected: number
  /** 过不了连边能力校验、被跳过的成员数。 */
  skipped: number
  alreadyConnected: number
  reason?: 'dangling' | 'group_missing' | 'group_empty' | 'all_skipped'
}

export type CreateNodeInput = {
  kind: GenerationNodeKind
  renderKind?: GenerationCanvasNode['renderKind']
  title?: string
  prompt?: string
  meta?: Record<string, unknown>
  size?: { width: number; height: number }
  position?: { x: number; y: number }
  categoryId?: string
  select?: boolean
  // 调用方已算好「成组紧凑布局」(如切图九宫格瓦片)时置 true：信任 position 原值、跳过逐卡碰撞避让。
  // 缺省 false = 走避让总闸。没有它，成组布局会被避让逐张推散（用户报「切完散落」的根因）。
  exactPosition?: boolean
}

export type CanvasNodeActions = {
  addNode: (input: CreateNodeInput) => GenerationCanvasNode
  commitPersistedChange: () => void
  updateNode: (nodeId: string, patch: Partial<GenerationCanvasNode>, options?: CanvasMutationOptions & { canvasTitleEdit?: boolean }) => void
  /** Apply many user edits with one undo barrier and one persist revision. */
  updateNodes: (updates: readonly { nodeId: string; patch: Partial<GenerationCanvasNode> }[], options?: { undo?: boolean }) => void
  /** Move existing visual nodes within this canvas. The guard expires on any subsequent edit. */
  moveNodesToCategory: (nodeIds: readonly string[], targetCategoryId: string) => {
    movedIds: string[]
    skippedIds: string[]
    lockedIds: string[]
    canUndo: () => boolean
  }
  /** 给图片加内容标签，并在对应分类画布建立/更新一个共用同一素材文件的引用副本。 */
  applyVisualTagWithCategoryMirrors: (
    nodeIds: readonly string[],
    tag: 'character' | 'scene' | 'prop' | null,
    targetCategoryId?: string,
  ) => string[]
  updateNodePrompt: (nodeId: string, prompt: string) => void
  /** S6-4 节点锁(N11):用户一键锁/解锁;AI 改它由 gate deny,事件 source 恒 user。 */
  setNodeLocked: (nodeId: string, locked: boolean) => void
  moveNode: (nodeId: string, position: { x: number; y: number }, options?: CanvasMutationOptions) => void
  moveSelectedNodes: (delta: { x: number; y: number }, options?: CanvasMutationOptions) => void
  /** 整理当前分类，默认按制作流程，也可按媒体类型排列。 */
  tidyCategory: (categoryId: string, targetAspect: number, mode?: TidyLayoutMode) => TidyLayoutSummary
  applyLayoutPositions: (positions: ReadonlyMap<string, { x: number; y: number }>) => void
  tidySelectedNodes: (nodeIds: readonly string[], mode: SelectionTidyMode) => SelectionTidyResult
  /** 允许快捷键和右键菜单传入当前选区。整批共用一次删除和撤销。 */
  deleteSelectedNodes: (nodeIds?: readonly string[]) => number
  selectNode: (nodeId: string, additive?: boolean) => void
  selectNodes: (nodeIds: readonly string[]) => void
  clearSelection: () => void
  selectAllNodes: (categoryId?: string) => void
  /** 框选：选中与矩形（画布坐标）相交的当前分类节点；additive 时并入现有选区。 */
  selectNodesInRect: (rect: { x1: number; y1: number; x2: number; y2: number }, categoryId?: string, additive?: boolean) => void
  duplicateNodeForRegeneration: (nodeId: string) => GenerationCanvasNode | null
  /** 将多图展开为整齐网格，默认保留原选区；原节点保留当前主图与运行任务。 */
  splitNodeImageResults: (nodeId: string, options?: {
    resultIds?: string[]
    select?: boolean
    preserveHistory?: boolean
    layout?: 'auto'
    origin?: 'recovery'
  }) => string[]
  /** 右键完整复制：保留节点内容/结果，并把所有相邻入边、出边克隆到副本。 */
  duplicateNodeWithConnections: (nodeId: string) => GenerationCanvasNode | null
  /** 多选右键完整复制：整组选中节点生成副本，并保留组内及其与外部节点的连线。 */
  duplicateNodesWithConnections: (nodeIds: readonly string[]) => GenerationCanvasNode[]
  /** Phase E: move a node into a different category (sidebar drop / right-click). */
  reassignNodeCategory: (nodeId: string, categoryId: string) => void
  copyNodeToCategory: (nodeId: string, categoryId: string) => GenerationCanvasNode | null
  deleteNode: (nodeId: string) => void
}

export type CanvasGraphActions = {
  startConnection: (nodeId: string, side?: ConnectionAnchorSide) => void
  cancelConnection: () => void
  // 返回连边能力校验结果:ok=已连;否则带 reason(手动连线总闸,UI 据此提示)。
  connectToNode: (targetNodeId: string) => EdgeCapabilityResult
  connectNodes: (sourceNodeId: string, targetNodeId: string, mode?: GenerationCanvasEdge['mode'], placement?: EdgePlacement) => void
  /**
   * 把待连的线落到**一个组**上：给组内每个成员各连一根真边，并记下组入参
   * （以后新进组的成员自动补一根）。图结构不变——组只是输入手势的语法糖，见 model/groupInputLinks.ts。
   */
  connectToGroup: (groupId: string) => GroupConnectResult
  updateEdgeMode: (edgeId: string, mode: GenerationCanvasEdge['mode']) => void
  disconnectEdge: (edgeId: string) => void
  moveGroupNodes: (groupId: string, delta: { x: number; y: number }, options?: CanvasMutationOptions) => void
  createGroup: (categoryId: string, name?: string) => NodeGroup | null
  groupSelectedNodes: (categoryId: string, name?: string) => NodeGroup | null
  renameGroup: (groupId: string, name: string) => void
  setGroupCollapsed: (groupId: string, collapsed: boolean) => void
  setGroupLayoutLocked: (groupId: string, locked: boolean) => 'changed' | 'protected' | 'unchanged'
  setGroupColor: (groupId: string, color: string) => void
  ungroup: (groupId: string) => void
  ungroupGroups: (groupIds: string[]) => void
  deleteGroup: (groupId: string, deleteNodes?: boolean) => void
  moveNodeToGroup: (nodeId: string, groupId: string) => void
  removeNodeFromGroup: (nodeId: string) => void
  reorderGroup: (categoryId: string, activeGroupId: string, overGroupId: string) => void
  /** 按原 id 恢复节点及边。仅实际创建新素材的入口显式标记，撤销补偿按恢复处理。 */
  restoreGraph: (nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[], options?: { origin: 'creation' }) => void
}

export type CanvasRunActions = {
  setNodeStatus: (nodeId: string, status: GenerationNodeStatus, error?: string) => void
  setNodeProgress: (nodeId: string, progress?: NodeProgressInput) => void
  appendNodeRun: (nodeId: string, run: NodeRunRecordInput) => GenerationNodeRunRecord
  trackNodeRun: (nodeId: string, runId: string, patch: NodeRunRecordPatch) => void
  addNodeResult: (nodeId: string, result: GenerationNodeResult) => void
  rollbackHistory: (nodeId: string, resultId: string) => void
}

export type GenerationCanvasState = {
  generationDefaults: CanvasGenerationDefaults
  setGenerationDefaults: (defaults: CanvasGenerationDefaults) => void
  isReady: boolean
  persistRevision: number
  /** Identifies runtime progress notifications without marking document drafts dirty. */
  transientProgressRevision: number
  /** Reloading or navigating history may replay the exact same run and result IDs. */
  transientHistoryRevision: number
  /** Latest live insertion only. Subscribe to array identity to collect synchronous batches.
   * Never part of a node, document snapshot, persisted event or undo record. */
  transientCreatedNodeIds: string[]
  nodes: GenerationCanvasNode[]
  edges: GenerationCanvasEdge[]
  groups: NodeGroup[]
  selectedNodeIds: string[]
  pendingConnectionSourceId: string
  pendingConnectionSourceSide: ConnectionAnchorSide
  canvasZoom: number
  canvasOffset: { x: number; y: number }
  generationAiDraft: string
  generationAiMessages: WorkbenchAiMessage[]
  generationAiCollapsed: boolean
  generationAiMode: 'agent' | 'chat' | 'refine'
  generationAiQueuedAttachment: CanvasChatAttachment | null
  /** One-shot presentation request. The reference itself lives in the conversation. */
  generationAiPetRequest?: { projectId: string; canvasId: string; roleId: string; threadId: string; referenceId: string }
  canUndo: boolean
  canRedo: boolean
  hasClipboard: boolean
  markReady: () => void
  captureHistory: () => void
  setCanvasTransform: (zoom: number, offset: { x: number; y: number }) => void
  setCanvasZoom: (zoom: number) => void
  setGenerationAiDraft: (draft: string) => void
  setGenerationAiMessages: (messages: WorkbenchAiMessage[] | ((messages: WorkbenchAiMessage[]) => WorkbenchAiMessage[])) => void
  setGenerationAiCollapsed: (collapsed: boolean) => void
  setGenerationAiMode: (mode: 'agent' | 'chat' | 'refine') => void
  setGenerationAiQueuedAttachment: (attachment: GenerationCanvasState['generationAiQueuedAttachment']) => void
  resetGenerationAiConversation: () => void
  copySelectedNodes: (nodeIds?: readonly string[]) => void
  cutSelectedNodes: () => void
  pasteNodes: (basePosition?: { x: number; y: number }, targetCategoryId?: string) => void
  undo: () => void
  redo: () => void
  readSnapshot: () => GenerationCanvasSnapshot
  /** 持久化视图(S5-b-0):无 selectedNodeIds——选区是会话态不进项目文件。 */
  readDocumentSnapshot: () => Omit<GenerationCanvasSnapshot, 'selectedNodeIds'>
  restoreSnapshot: (snapshot: unknown) => void
  /** S5-b-1 崩溃恢复:把快照之后落盘的事件尾巴重放回投影(reducer 幂等)。 */
  applyEventTail: (events: readonly { type: string; payload: Record<string, unknown> }[]) => void
  /**
   * A 模式实时桥:把外部 MCP 经主进程算好的整张画布快照应用进 store(所见即所得)。
   * 与 restoreSnapshot(硬重置:清视口/选区/重置 undo 基线)不同——这是会话中应用:
   * 保留视口缩放/偏移、入 undo 历史(用户可撤销外部改动)、触发防抖持久化。
   */
  applyExternalGraph: (snapshot: unknown) => void
} & CanvasNodeActions & CanvasGraphActions & CanvasRunActions

/** Slice creator typed against the store's middleware stack (subscribeWithSelector + immer). */
export type CanvasSliceCreator<T> = StateCreator<
  GenerationCanvasState,
  [['zustand/subscribeWithSelector', never], ['zustand/immer', never]],
  [],
  T
>
