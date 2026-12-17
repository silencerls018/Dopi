import { reconcileAutomaticImageModes } from '../model/automaticImageMode'
import { create } from 'zustand'
import { immer } from 'zustand/middleware/immer'
import { subscribeWithSelector } from 'zustand/middleware'
import { removeNodes } from '../model/graphOps'
import { bumpPersistRevision } from './canvasGuards'
import {
  getHistoryFlags,
  popRedo,
  popUndo,
  pushUndoSnapshot,
  seedUndoJournalBase,
} from '../events/canvasUndoJournal'
import {
  buildSelectedClipboard,
  clearClipboard,
  cloneClipboardPayload,
  getClipboard,
  setClipboard,
} from './canvasClipboard'
import { positionInsertionBatch } from './positionInsertionBatch'
import { getInsertionViewport } from './insertionViewport'
import { normalizeStoreSnapshot } from './canvasSnapshotNormalizer'
import { reuseCanvasRecords } from './canvasGraphIdentity'
import { createDefaultGenerationCanvasSnapshot } from './generationCanvasDefaults'
import { isShotNumberedNode, nextShotIndex } from '../model/shotNumbering'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { type CanvasProjection, applyCanvasEvent } from '../events/canvasEventReducer'
import type { GenerationCanvasState } from './canvasStoreTypes'
import { createCanvasNodeActions } from './canvasNodeActions'
import { createCanvasGraphActions } from './canvasGraphActions'
import { createCanvasRunActions } from './canvasRunActions'

export { __resetCanvasUndoJournalForTests as __resetGenerationCanvasHistoryForTests } from '../events/canvasUndoJournal'

/** Navigation does not restore historical selection. Drop cards that changed boards as
 * well as deleted cards, so the next Delete cannot affect an invisible selection. */
function selectionAfterHistory(state: GenerationCanvasState, restored: CanvasProjection) {
  if (!state.selectedNodeIds.length) return state.selectedNodeIds
  const selected = new Set(state.selectedNodeIds)
  const categories = new Map(state.nodes.filter(node => selected.has(node.id)).map(node => [node.id, node.categoryId || 'shots']))
  const surviving = new Set(restored.nodes.filter(node => categories.get(node.id) === (node.categoryId || 'shots')).map(node => node.id))
  return state.selectedNodeIds.filter(id => surviving.has(id))
}

export const useGenerationCanvasStore = create<GenerationCanvasState>()(subscribeWithSelector(immer((set, get, store) => ({
  generationDefaults: {},
  setGenerationDefaults: (defaults) => {
    set((state) => { state.generationDefaults = defaults; bumpPersistRevision(state) })
    emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { ...get().readDocumentSnapshot(), generationDefaults: defaults } } }])
  },
  isReady: false,
  persistRevision: 0,
  transientProgressRevision: 0,
  // 初始画布走默认快照单一真相源（勿再内联一份节点/边，见审计 A4）。
  ...createDefaultGenerationCanvasSnapshot(),
  selectedNodeIds: [],
  pendingConnectionSourceId: '',
  pendingConnectionSourceSide: 'right',
  canvasZoom: 1,
  canvasOffset: { x: 0, y: 0 },
  generationAiDraft: '',
  generationAiMessages: [],
  generationAiCollapsed: true,
  generationAiMode: 'agent',
  generationAiQueuedAttachment: null,
  canUndo: false,
  canRedo: false,
  hasClipboard: false,
  markReady: () => set({ isReady: true }),
  captureHistory: () => {
    pushUndoSnapshot(get())
    set((state) => {
      Object.assign(state, getHistoryFlags())
    })
  },
  setCanvasTransform: (zoom, offset) => set({ canvasZoom: zoom, canvasOffset: offset }),
  setCanvasZoom: (zoom) => set({ canvasZoom: zoom }),
  setGenerationAiDraft: (generationAiDraft) => {
    set({ generationAiDraft })
  },
  setGenerationAiMessages: (messages) => {
    set((state) => {
      state.generationAiMessages = typeof messages === 'function' ? messages(state.generationAiMessages) : messages
    })
  },
  setGenerationAiCollapsed: (generationAiCollapsed) => {
    set({ generationAiCollapsed })
  },
  setGenerationAiMode: (generationAiMode) => {
    set({ generationAiMode })
  },
  setGenerationAiQueuedAttachment: (generationAiQueuedAttachment) => {
    set({ generationAiQueuedAttachment })
  },
  resetGenerationAiConversation: () => {
    set({ generationAiDraft: '', generationAiMessages: [] })
  },
  copySelectedNodes: () => {
    const nextClipboard = buildSelectedClipboard(get())
    if (!nextClipboard) return
    setClipboard(nextClipboard)
    set({ hasClipboard: true })
  },
  cutSelectedNodes: () => {
    const currentState = get()
    const nextClipboard = buildSelectedClipboard(currentState)
    if (!nextClipboard) return
    const removedIds = [...currentState.selectedNodeIds]
    setClipboard({ ...nextClipboard, cut: true })
    pushUndoSnapshot(currentState)
    set((state) => {
      const next = removeNodes(state.nodes, state.edges, state.selectedNodeIds)
      state.nodes = next.nodes
      state.edges = next.edges
      reconcileAutomaticImageModes(state.nodes, state.edges)
      state.selectedNodeIds = []
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags(), { hasClipboard: true })
    })
    emitCanvasGesture(removedIds.map((nodeId) => ({ type: 'canvas.node.removed', payload: { nodeId } })))
  },
  pasteNodes: (basePosition) => {
    const currentState = get()
    const clipboardPayload = getClipboard()
    if (!clipboardPayload) return
    const cloned = cloneClipboardPayload(clipboardPayload)
    if (!cloned.nodes.length) return
    // 粘贴产物是新身份：镜头节点逐个领新编号，不复制原号（编号唯一，审计 A2）。
    let nextIndex = nextShotIndex(currentState.nodes)
    const numberedNodes = cloned.nodes.map((node) =>
      isShotNumberedNode(node) ? { ...node, shotIndex: nextIndex++ } : node,
    )
    const positionedNodes = basePosition
      ? (() => {
          const minX = Math.min(...numberedNodes.map((node) => node.position.x))
          const minY = Math.min(...numberedNodes.map((node) => node.position.y))
          const dx = Math.round(basePosition.x - minX)
          const dy = Math.round(basePosition.y - minY)
          return numberedNodes.map((node) => ({
            ...node,
            position: {
              x: Math.round(node.position.x + dx),
              y: Math.round(node.position.y + dy),
            },
          }))
        })()
      : numberedNodes
    const pastedNodes = basePosition && !positionedNodes.some(node => getInsertionViewport(node.categoryId))
      ? positionedNodes : positionInsertionBatch(positionedNodes, currentState.nodes)
    // External references can disappear or belong to another canvas. Do not paste dangling edges.
    const availableIds = new Set([...currentState.nodes, ...pastedNodes].map(node => node.id))
    const pastedEdges = cloned.edges.filter(edge => availableIds.has(edge.source) && availableIds.has(edge.target))
    pushUndoSnapshot(currentState)
    setClipboard({
      nodes: pastedNodes,
      edges: pastedEdges,
    })
    set((state) => {
      state.nodes = [...state.nodes, ...pastedNodes]
      state.edges = [...state.edges, ...pastedEdges]
      state.selectedNodeIds = cloned.selectedNodeIds
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...pastedNodes.map((node) => ({ type: 'canvas.node.added', payload: { node } })),
      ...pastedEdges.map((edge) => ({ type: 'canvas.edge.added', payload: { edge } })),
    ])
  },
  undo: () => {
    // S5-b-2 翻正:撤销 = 会话日志前缀重放(canvasHistory 状态栈已删)
    const previous = popUndo(get())
    if (!previous) return
    const selectedNodeIds = selectionAfterHistory(get(), previous)
    set((state) => {
      state.nodes = previous.nodes
      state.edges = previous.edges
      state.groups = previous.groups
      state.selectedNodeIds = selectedNodeIds
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    // 审计仍写完整后态；会话撤销游标已移动，不重复保留整图。
    emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes: previous.nodes, edges: previous.edges, groups: previous.groups } } }], { historyNavigation: true })
  },
  redo: () => {
    const next = popRedo(get())
    if (!next) return
    const selectedNodeIds = selectionAfterHistory(get(), next)
    set((state) => {
      state.nodes = next.nodes
      state.edges = next.edges
      reconcileAutomaticImageModes(state.nodes, state.edges)
      state.groups = next.groups
      state.selectedNodeIds = selectedNodeIds
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([{ type: 'canvas.snapshot.restored', payload: { snapshot: { nodes: next.nodes, edges: next.edges, groups: next.groups } } }], { historyNavigation: true })
  },
  readSnapshot: () => {
    // 工具/会话视图(agent read_canvas 用,含选区)
    const state = get()
    return {
      nodes: state.nodes,
      edges: state.edges,
      groups: state.groups,
      ...(Object.keys(state.generationDefaults).length ? { generationDefaults: state.generationDefaults } : {}),
      selectedNodeIds: state.selectedNodeIds,
    }
  },
  readDocumentSnapshot: () => {
    // 持久化视图(S5-b-0 session 摘除):选区是会话态,不进项目文件(tldraw document/session 分离)
    const state = get()
    return {
      nodes: state.nodes,
      edges: state.edges,
      groups: state.groups,
      ...(Object.keys(state.generationDefaults).length ? { generationDefaults: state.generationDefaults } : {}),
    }
  },
  restoreSnapshot: (snapshot) => {
    const normalized = normalizeStoreSnapshot(snapshot)
    // S5-b-2:journal 起点 = 恢复出的画布(undo 最远只回放到这帧,不会塌到空白)
    seedUndoJournalBase({ nodes: normalized.nodes, edges: normalized.edges, groups: normalized.groups })
    clearClipboard()
    set({
      isReady: true,
      generationDefaults: normalized.generationDefaults || {},
      persistRevision: get().persistRevision,
      nodes: normalized.nodes,
      edges: normalized.edges,
      groups: normalized.groups,
      // S5-b-0:重开项目不再恢复幽灵选区(老 payload 里残存的 selectedNodeIds 忽略)
      selectedNodeIds: [],
      pendingConnectionSourceId: '',
      pendingConnectionSourceSide: 'right',
      canvasZoom: 1,
      canvasOffset: { x: 0, y: 0 },
      hasClipboard: false,
      ...getHistoryFlags(),
    })
    // genesis 事件不在这里发(S5-b-1):必须等 hydrate 尾部重放完成后由
    // workbenchProjectSession 以"含尾巴的后态"发,否则磁盘日志最终态会丢尾巴。
  },
  applyEventTail: (events) => {
    // S5-b-1 崩溃恢复:把快照之后落盘的事件(lastSeq 尾巴)重放回投影。
    // reducer 全 case 幂等,重看快照内已有事件安全。
    if (!events.length) return
    const state = get()
    let projection: CanvasProjection = { nodes: state.nodes, edges: state.edges, groups: state.groups, generationDefaults: state.generationDefaults }
    for (const event of events) projection = applyCanvasEvent(projection, event)
    set({ nodes: projection.nodes, edges: projection.edges, groups: projection.groups, generationDefaults: projection.generationDefaults || {} })
  },
  applyExternalGraph: (snapshot) => {
    // A 模式实时桥:外部 MCP 改动经主进程算好整张快照,这里应用进运行中 store。
    // 与 restoreSnapshot 的区别:不重置视口/不清 undo 基线——会话中应用,保住用户当前视角与撤销历史。
    // This is a live mutation, not an app restart. Converging running nodes here hid agent
    // generations and resurrected unrelated old recoverable runs on every MCP write.
    const normalized = normalizeStoreSnapshot(snapshot, { preserveInFlight: true })
    const previous = get()
    const nodes = reuseCanvasRecords(previous.nodes, normalized.nodes)
    const edges = reuseCanvasRecords(previous.edges, normalized.edges)
    const groups = reuseCanvasRecords(previous.groups, normalized.groups)
    pushUndoSnapshot(previous) // 入历史:外部改动可被用户 Ctrl+Z 撤销
    set((state) => {
      state.nodes = nodes
      state.edges = edges
      state.groups = groups
      // 选区是会话态:clamp 到仍存在的节点(外部可能删了选中的)。
      if (previous.selectedNodeIds.length) {
        const surviving = new Set(nodes.map((node) => node.id))
        const selection = previous.selectedNodeIds.filter(id => surviving.has(id))
        if (selection.length !== previous.selectedNodeIds.length) state.selectedNodeIds = selection
      }
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state) // 触发 700ms 防抖落盘
      Object.assign(state, getHistoryFlags())
    })
    // 影子记账:与 undo/redo 同口径,发 snapshot.restored 全量后态(replay≡snapshot 恒真)。
    emitCanvasGesture([
      { type: 'canvas.snapshot.restored', payload: { snapshot: { nodes, edges, groups } } },
    ])
  },
  ...createCanvasNodeActions(set, get, store),
  ...createCanvasGraphActions(set, get, store),
  ...createCanvasRunActions(set, get, store),
}))))
