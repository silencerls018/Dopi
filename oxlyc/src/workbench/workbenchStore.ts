import { create } from 'zustand'
import { CANVAS_EDITION } from '../canvasEdition'
import { subscribeWithSelector } from 'zustand/middleware'
import { removeClipsBySourceNodeIds, updateClipsBySourceNodeId } from './timeline/timelineEdit'
import { applyRegeneratedResultToClip } from './generationCanvas/model/buildClipFromGenerationNode'
import type { GenerationNodeResult } from './generationCanvas/model/generationCanvasTypes'
import { createDefaultTimeline, normalizeTimeline } from './timeline/timelineMath'
import type { TimelineState } from './timeline/timelineTypes'
import { createDefaultWorkbenchDocument, normalizeWorkbenchDocument, type CreationDocumentTools, type WorkbenchDocument } from './workbenchTypes'
import type { WorkbenchAiMessage } from './ai/workbenchAiTypes'
import type { StoryboardPlan } from './generationCanvas/agent/storyboardPlan'
import type { ComposerAttachment } from './ai/composer/composerAttachmentTypes'
import { createConversationBuckets } from './aiConversationBuckets'

// 创作面板会话「会话域」per-project 桶(S1 治串台)。
// 注:messages 已迁出本桶,改由 conversationThreads 模型按项目寻址(会话历史,2026-06-14);
// 本桶只管 draft/附件/error 这些「不落盘的 session 态」的切项目交换。
const creationAiBuckets = createConversationBuckets(() => ({
  creationAiDraft: '',
  creationAiAttachments: [] as ComposerAttachment[],
  creationAiError: '',
}))
import {
  cloneBuiltinCategories,
  createCustomCategory,
  createCustomCategoryId,
  isBuiltinCategoryId,
  normalizeCategories,
  DEFAULT_CATEGORY_ID,
  type ProjectCategory,
} from './project/projectCategories'
import { useGenerationCanvasStore } from './generationCanvas/store/generationCanvasStore'

export const WORKSPACE_MODES = ['creation', 'generation', 'preview'] as const

export type WorkspaceMode = (typeof WORKSPACE_MODES)[number]

export type ProjectSidebarWidthKey = 'project-library' | 'categories' | 'prompt-library' | 'asset-library'

type GraphViewport = { zoom: number; offset: { x: number; y: number } }

type WorkbenchState = {
  persistRevision: number
  workspaceMode: WorkspaceMode
  /** 生成/预览区右侧助手侧栏宽度（px，可拖宽）。 */
  assistantWidth: number
  /** 左侧各栏目独立展开宽度；缺省时跟随该栏默认值。 */ projectSidebarWidths: Partial<Record<ProjectSidebarWidthKey, number>>
  /** Phase E: which directory-tree category is currently selected */
  activeCategoryId: string
  /** 顶层分类列表（内置 5 + 用户自定义）。单一真相源，持久化随项目。 */
  categories: ProjectCategory[]
  /** Phase E: collapsed (icon-only) vs expanded sidebar */
  sidebarCollapsed: boolean
  /** Phase E: viewport (zoom + offset) per graph-canvas-type category */
  categoryViewports: Record<string, GraphViewport>
  setActiveCategoryId: (id: string) => void
  /** 读盘恢复整套分类（含自定义）。 */
  setCategories: (categories: unknown) => void
  /** 新建一个自定义顶层分类（通用外观），返回新分类供调用方进入行内改名。 */
  addCategory: (name?: string) => ProjectCategory | null
  /** 改自定义分类名（内置只读，忽略）。 */
  renameCategory: (id: string, name: string) => void
  /** 删自定义分类（内置不可删）：其下节点改派回「分镜」、子组解散，不丢节点。 */
  deleteCategory: (id: string) => void
  toggleSidebarCollapsed: () => void
  setSidebarCollapsed: (collapsed: boolean) => void
  rememberCategoryViewport: (categoryId: string, viewport: GraphViewport) => void
  workbenchDocument: WorkbenchDocument
  creationDocumentTools: CreationDocumentTools | null
  creationSelectionText: string
  creationAiModeId: string
  /** 手动锁定的 active skill（覆盖 mode 推导的 skillKey）。null = 自动（用创作模式默认）。 */
  creationActiveSkill: { key: string; name: string } | null
  creationAiDraft: string
  creationAiMessages: WorkbenchAiMessage[]
  creationAiAttachments: ComposerAttachment[]
  creationAiError: string
  /** 分镜方案对象（planner 产出，创作区审/改后确认落画布）。null=本项目暂无方案。随项目持久化。 */
  storyboardPlan: StoryboardPlan | null
  /** 方案是否已落画布：false=草稿，true=已落画布（落后卡片留痕，不再即焚）。随项目持久化。 */
  storyboardPlanCommitted: boolean
  /** 主列是否展开全宽编辑器（UI 瞬态，不持久化；重开项目默认收起成卡片）。 */
  storyboardEditorOpen: boolean
  /**
   * 「请画布适应视图」一次性信号（nonce，仿 createCategoryNonce）。bump 一次 = 请生成画布
   * 平滑 fit 到全部节点一次。用于落画布等「批量加节点到已加载画布」的场景——useAutoFitOnLoad
   * 只在首次加载/切分类触发，加新节点不重跑，新节点会落在视口外（用户以为「没反应」）。
   * 非持久化、非用户动作残留：只在显式动作时 bump。
   */
  canvasFitNonce: number
  /** Historical project data retained for round-trip persistence and source-node reconciliation. */
  timeline: TimelineState
  setWorkspaceMode: (mode: unknown) => void
  setAssistantWidth: (width: number) => void
  setProjectSidebarWidth: (key: ProjectSidebarWidthKey, width: number) => void
  setWorkbenchDocument: (document: WorkbenchDocument) => void
  setCreationDocumentTools: (tools: CreationDocumentTools | null) => void
  setCreationSelectionText: (text: string) => void
  setCreationAiModeId: (modeId: string) => void
  setCreationActiveSkill: (skill: { key: string; name: string } | null) => void
  setCreationAiDraft: (draft: string) => void
  setCreationAiMessages: (messages: WorkbenchAiMessage[] | ((messages: WorkbenchAiMessage[]) => WorkbenchAiMessage[])) => void
  setCreationAiAttachments: (attachments: ComposerAttachment[] | ((attachments: ComposerAttachment[]) => ComposerAttachment[])) => void
  setCreationAiError: (error: string) => void
  /** 写入/改写分镜方案对象（planner 落库、编辑器逐字段编辑）：置草稿态；editorOpen 由调用方管。 */
  setStoryboardPlan: (plan: StoryboardPlan | null) => void
  /** 卡片「打开编辑」/「收起」：仅切主列编辑器显隐，不动方案。 */
  setStoryboardEditorOpen: (open: boolean) => void
  /** 确认落画布后：方案保留、转「已落画布」、收起编辑器（卡片留痕）。 */
  commitStoryboardPlan: () => void
  /** 请生成画布平滑 fit 一次（落画布后揭示新镜头）。bump canvasFitNonce。 */
  requestCanvasFit: () => void
  /** 丢弃方案：清空 plan + 收起编辑器（卡片随之消失）。 */
  discardStoryboardPlan: () => void
  /** 项目载入专用：恢复 plan + committed，编辑器收起、不标脏（区别于用户动作 setStoryboardPlan）。 */
  hydrateStoryboardPlan: (plan: StoryboardPlan | null, committed: boolean) => void
  /** 切项目时交换对话桶(S1 治串台):存旧项目的对话,载入新项目的(没有则空)。 */
  swapCreationAiProject: (prevId: string | null, nextId: string | null) => void
  /** 一次性信号：打开示例/新项目时请求创作助手默认展开（让「拆镜头」CTA 一眼可见），消费后清掉。 */
  creationAssistantAutoOpen: boolean
  setCreationAssistantAutoOpen: (open: boolean) => void
  /**
   * 创作助手收起态（用户拍板 2026-07-25 根治）：默认 false=常驻展开成编辑器右侧栏；用户点 ✕ 收起成 pill。
   * 放 store（非组件本地 useState）→ 跨页面/跨导航不重置（收起「粘住」），架构对齐生成区 generationAiCollapsed。
   * 不落盘（store 无 persist）→ 每次开 App 回到常驻展开，符合「打开之后是常驻的」。
   */
  creationAiCollapsed: boolean
  setCreationAiCollapsed: (collapsed: boolean) => void
  setTimeline: (timeline: TimelineState) => void
  restoreProjectWorkbenchState: (payload: { workbenchDocument: WorkbenchDocument; timeline: TimelineState }) => void
  /**
   * 删画布节点后的时间轴对账：移除所有引用这些 sourceNodeId 的 clip。
   * 由 canvasNodeActions 的 deleteNode/deleteSelectedNodes 删完节点后调用（跨 store 最小耦合）。
   */
  reconcileTimelineForDeletedNodes: (nodeIds: readonly string[]) => void
  /**
   * 节点产物更新后的时间轴回填闸（C0，与删除对账对称）：把引用该 nodeId 的所有 clip
   * 换成新产物——位置不变（startFrame 不动）、URL 走 providerUrl 优先、trim 越界夹取。
   * 由 in-place 重生成完成后调用（见 generationRunController）。
   */
  reconcileTimelineForUpdatedNodes: (nodeId: string, result: GenerationNodeResult | null) => void
}

export function isWorkspaceMode(value: unknown): value is WorkspaceMode {
  return typeof value === 'string' && WORKSPACE_MODES.includes(value as WorkspaceMode)
}

export const useWorkbenchStore = create<WorkbenchState>()(subscribeWithSelector((set, get) => ({
  persistRevision: 0,
  workspaceMode: 'generation',
  assistantWidth: 340,
  projectSidebarWidths: {},
  activeCategoryId: 'shots',
  categories: cloneBuiltinCategories(),
  sidebarCollapsed: true,
  categoryViewports: {},
  setActiveCategoryId: (id) => {
    if (typeof id !== 'string' || !id.trim()) return
    set({ activeCategoryId: id })
  },
  setCategories: (categories) => {
    set({ categories: normalizeCategories(categories) })
  },
  addCategory: (name) => {
    const current = get().categories
    const id = createCustomCategoryId(current.map((c) => c.id))
    const order = current.reduce((max, c) => Math.max(max, c.order), 0) + 1
    const category = createCustomCategory({ id, name: (name || '').trim() || '新分组', order })
    set((state) => ({
      categories: [...state.categories, category],
      persistRevision: state.persistRevision + 1,
    }))
    return category
  },
  renameCategory: (id, name) => {
    const trimmed = (name || '').trim()
    if (!trimmed || isBuiltinCategoryId(id)) return // 空名或内置 → 忽略
    set((state) => {
      if (!state.categories.some((c) => c.id === id && !c.isBuiltin)) return state
      return {
        categories: state.categories.map((c) => (c.id === id ? { ...c, name: trimmed } : c)),
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  deleteCategory: (id) => {
    if (isBuiltinCategoryId(id)) return // 内置不可删
    if (!get().categories.some((c) => c.id === id && !c.isBuiltin)) return
    // 节点回家：其下节点改派回「分镜」，子组解散（保留节点）——用户拍板「节点回家」。
    const canvas = useGenerationCanvasStore.getState()
    canvas.nodes
      .filter((n) => (n.categoryId || DEFAULT_CATEGORY_ID) === id)
      .forEach((n) => canvas.reassignNodeCategory(n.id, DEFAULT_CATEGORY_ID))
    canvas.groups
      .filter((g) => g.categoryId === id)
      .forEach((g) => canvas.deleteGroup(g.id, false))
    set((state) => ({
      categories: state.categories.filter((c) => c.id !== id),
      activeCategoryId: state.activeCategoryId === id ? DEFAULT_CATEGORY_ID : state.activeCategoryId,
      persistRevision: state.persistRevision + 1,
    }))
  },
  toggleSidebarCollapsed: () => {
    set((state) => ({ sidebarCollapsed: !state.sidebarCollapsed }))
  },
  setSidebarCollapsed: (sidebarCollapsed) => {
    set({ sidebarCollapsed: Boolean(sidebarCollapsed) })
  },
  rememberCategoryViewport: (categoryId, viewport) => {
    if (!categoryId) return
    set((state) => ({
      categoryViewports: {
        ...state.categoryViewports,
        [categoryId]: viewport,
      },
    }))
  },
  workbenchDocument: createDefaultWorkbenchDocument(),
  creationDocumentTools: null,
  creationSelectionText: '',
  creationAiModeId: 'general',
  creationActiveSkill: null,
  creationAiDraft: '',
  creationAiMessages: [],
  creationAiAttachments: [],
  creationAiError: '',
  storyboardPlan: null,
  storyboardPlanCommitted: false,
  storyboardEditorOpen: false,
  canvasFitNonce: 0,
  creationAssistantAutoOpen: false,
  creationAiCollapsed: false,
  timeline: createDefaultTimeline(),
  setWorkspaceMode: (mode) => {
    if (CANVAS_EDITION) { set({ workspaceMode: 'generation' }); return }
    if (!isWorkspaceMode(mode)) return
    set({ workspaceMode: mode === 'preview' ? 'generation' : mode })
  },
  setAssistantWidth: (width) => set({ assistantWidth: Math.max(300, Math.min(600, Math.round(width))) }),
  setProjectSidebarWidth: (key, width) => set((state) => ({
    projectSidebarWidths: {
      ...state.projectSidebarWidths,
      [key]: Math.max(240, Math.min(720, Math.round(width))),
    },
  })),
  setWorkbenchDocument: (workbenchDocument) => {
    set((state) => ({
      workbenchDocument: normalizeWorkbenchDocument(workbenchDocument),
      persistRevision: state.persistRevision + 1,
    }))
  },
  setCreationDocumentTools: (creationDocumentTools) => {
    set({ creationDocumentTools })
  },
  setCreationSelectionText: (text) => {
    set({ creationSelectionText: typeof text === 'string' ? text.trim() : '' })
  },
  setCreationAiModeId: (creationAiModeId) => {
    set({ creationAiModeId })
  },
  setCreationActiveSkill: (creationActiveSkill) => {
    set({ creationActiveSkill })
  },
  setCreationAiDraft: (creationAiDraft) => {
    set({ creationAiDraft })
  },
  setCreationAiMessages: (messages) => {
    set((state) => ({
      creationAiMessages: typeof messages === 'function' ? messages(state.creationAiMessages) : messages,
    }))
  },
  setCreationAiAttachments: (attachments) => {
    set((state) => ({
      creationAiAttachments: typeof attachments === 'function' ? attachments(state.creationAiAttachments) : attachments,
    }))
  },
  setCreationAiError: (creationAiError) => {
    set({ creationAiError })
  },
  setStoryboardPlan: (storyboardPlan) => {
    // P0-6:方案是 per-project 持久化产物 → bump persistRevision 触发防抖落盘(否则用户手改的方案不保存)。
    // 写/改方案一律置草稿态(被编辑即与画布上旧节点不一致)。editorOpen 不在此强制开 —— 它既被
    // planner 产出后显式打开、也被编辑器内逐字段编辑频繁调用,强制开会打架;由调用方管。置 null 时顺手收起。
    set((state) => ({
      storyboardPlan,
      storyboardPlanCommitted: false,
      ...(storyboardPlan === null ? { storyboardEditorOpen: false } : {}),
      persistRevision: state.persistRevision + 1,
    }))
  },
  setStoryboardEditorOpen: (storyboardEditorOpen) => {
    set({ storyboardEditorOpen })
  },
  commitStoryboardPlan: () => {
    // 确认落画布:方案保留(卡片留痕)、转已落画布、收起编辑器。bump 落盘 committed 状态。
    set((state) => ({
      storyboardPlanCommitted: true,
      storyboardEditorOpen: false,
      persistRevision: state.persistRevision + 1,
    }))
  },
  discardStoryboardPlan: () => {
    set((state) => ({
      storyboardPlan: null,
      storyboardPlanCommitted: false,
      storyboardEditorOpen: false,
      persistRevision: state.persistRevision + 1,
    }))
  },
  requestCanvasFit: () => {
    // 一次性信号：bump nonce，生成画布消费后平滑 fit。不 bump persistRevision（视口意图非持久化产物）。
    set((state) => ({ canvasFitNonce: state.canvasFitNonce + 1 }))
  },
  hydrateStoryboardPlan: (storyboardPlan, storyboardPlanCommitted) => {
    // 载入态:一次性设三字段、编辑器收起、不 bump persistRevision(restore 非用户编辑,别标脏触发回存)。
    set({ storyboardPlan, storyboardPlanCommitted: storyboardPlan ? storyboardPlanCommitted : false, storyboardEditorOpen: false })
  },
  setCreationAssistantAutoOpen: (creationAssistantAutoOpen) => {
    set({ creationAssistantAutoOpen })
  },
  setCreationAiCollapsed: (creationAiCollapsed) => {
    set({ creationAiCollapsed })
  },
  swapCreationAiProject: (prevId, nextId) => {
    // 对话任务由项目/角色/线程独立持有，切换仅更换界面投影。
    const state = get()
    set({
      ...creationAiBuckets.swap(prevId, nextId, {
        creationAiDraft: state.creationAiDraft,
        creationAiAttachments: state.creationAiAttachments,
        creationAiError: state.creationAiError,
      }),
      // messages 由 conversationThreads 模型按项目持有;切项目先清空,载入由 loadProjectConversations 投影回。
      creationAiMessages: [],
      // 编辑器展开态(UI 瞬态,不持久化)切项目复位为收起:重开项目以「卡片·收起」休息态出现。
      storyboardEditorOpen: false,
      // 方案(storyboardPlan)与 committed 不在此清:随项目持久化(P0-6),hydrate restore 先于本 swap 跑、
      // 已按新项目 payload 载入(无则 null/false)。此处再清会清掉刚 restore 的 → 切项目即丢。防串台职责移交 restore。
    })
  },
  setTimeline: (timeline) => {
    set((state) => ({
      timeline: normalizeTimeline(timeline),
      persistRevision: state.persistRevision + 1,
    }))
  },
  restoreProjectWorkbenchState: ({ workbenchDocument, timeline }) => {
    set({
      workbenchDocument: normalizeWorkbenchDocument(workbenchDocument),
      timeline: normalizeTimeline(timeline),
    })
  },
  reconcileTimelineForDeletedNodes: (nodeIds) => {
    set((state) => {
      const nextTimeline = removeClipsBySourceNodeIds(state.timeline, nodeIds)
      if (nextTimeline === state.timeline) return state // 无悬空 clip → 不动、不触发自动保存
      return {
        timeline: nextTimeline,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
  reconcileTimelineForUpdatedNodes: (nodeId, result) => {
    set((state) => {
      const id = String(nodeId || '').trim()
      if (!id) return state
      const nextTimeline = updateClipsBySourceNodeId(state.timeline, id, (clip) =>
        applyRegeneratedResultToClip(clip, result, state.timeline.fps),
      )
      if (nextTimeline === state.timeline) return state // 无引用该节点的 clip → 不动、不触发自动保存
      return {
        timeline: nextTimeline,
        persistRevision: state.persistRevision + 1,
      }
    })
  },
})))
