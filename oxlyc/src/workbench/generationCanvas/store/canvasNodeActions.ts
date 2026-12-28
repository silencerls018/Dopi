import { automaticImageModeChangeEvents, reconcileAutomaticImageModes } from '../model/automaticImageMode'
import { createEdgeId, createGenerationNode, nextEdgeOrderForTarget, removeNodes, upsertNode } from '../model/graphOps'
import { resolveInsertionPosition } from './resolveInsertionPosition'
import { canvasDraftAnchor, layoutCanvasDrafts, resolveCanvasDraft } from './layoutCanvasDrafts'
import { getInsertionViewport } from './insertionViewport'
import { positionInsertionBatch } from './positionInsertionBatch'
import { planTidyCategory } from './tidyCanvasLayout'
import { requestTidyViewportCheck } from '../../capability/liveCanvasView'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import { createNodeEditActions } from './canvasNodeEditActions'
import { createCategoryMoveActions } from './categoryMoveActions'
import { createSelectionTidyActions } from './selectionTidyActions'
import { groupLayoutLocks, groupMoveTargets } from '../model/groupHierarchy'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { isImageLikeGenerationNodeKind } from '../model/generationNodeKinds'
import { getNodeSize } from '../components/generationCanvasGeometry'
import { withCategoryDefaultVisualTag } from '../model/nodeClassification'
import { isShotNumberedNode, nextShotIndex } from '../../../../electron/shared/canvasNodeDefaults'
import { CLIPBOARD_OFFSET, createClipboardNodeId, createNodeId } from './canvasIds'
import { bumpPersistRevision, isCategoryId, shouldEmitCanvasMutation, shouldPersistCanvasMutation } from './canvasGuards'
import { getHistoryFlags, pushUndoSnapshot } from '../events/canvasUndoJournal'
import { beginNodeRemoval } from '../events/linkedAssetRemoval'
import { emitCanvasGesture } from '../events/canvasEventEmitter'
import { useWorkbenchStore } from '../../workbenchStore'
import type { CanvasNodeActions, CanvasSliceCreator } from './canvasStoreTypes'
import i18n from '../../../i18n'
import { listNodeMediaResults } from '../model/nodeResultLifecycle'
import { detachedNodeRunState } from './detachedNodeRunState'
import { changedShotPromptReferences, updateShotBlockingAssetEdges } from './shotBlockingEdgeUpdates'
import { updateShotBlockingResultMentions, type ShotMentionUpdate } from './shotBlockingResultMentions'
import { inheritVideoDurationFromTitle } from '../nodes/videoDurationFromTitle'

// 删节点 → 时间轴对账(数据一致性):clip 创建时把节点产物 url 快照冻结、无 node→clip 同步,
// 删了节点时间轴仍引用悬空/过期素材(导出会渲染已删节点的旧帧)。删完节点单向通知 workbenchStore
// 移除引用该 sourceNodeId 的 clip。跨 store 最小耦合:只在 action 运行时取 getState()(live binding,
// 不在模块初始化期触碰,避免 workbenchStore→genStore→canvasNodeActions→workbenchStore 循环初始化)。
// 调用方缺失/无悬空 clip 时是 no-op,绝不影响画布删除本身。
function reconcileTimelineForDeletedNodes(nodeIds: readonly string[]): void {
  useWorkbenchStore.getState().reconcileTimelineForDeletedNodes(nodeIds)
}

export const createCanvasNodeActions: CanvasSliceCreator<CanvasNodeActions> = (set, get, api) => ({
  ...createNodeEditActions(set, get, api),
  ...createCategoryMoveActions(set, get, api),
  ...createSelectionTidyActions(set, get, api),
  addNode: (input) => {
    const currentState = get()
    // 节点出生必带 categoryId：调用方没给就按 kind 推断（与迁移共用同一映射）。
    // 这是「无分类节点」的总闸——漏传 categoryId 的创建入口曾在下次打开项目时
    // 触发 legacy 迁移 toast 甚至删节点（审计 A4 的入口集）。
    const { categoryId, executionDefaults, meta: nodeMeta, size } = resolveCanvasDraft(input, currentState.generationDefaults)
    // 优先留在当前视野；批量入口先整体定位，再用 exactPosition 保持组内布局。
    const position = input.exactPosition && input.position
      ? input.position
      : layoutCanvasDrafts([{ ...input, categoryId, meta: nodeMeta, size }], currentState.nodes,
          { anchor: input.position, groups: currentState.groups })[0]
    const baseNode = createGenerationNode({
      id: createNodeId(input.kind),
      kind: input.kind,
      title: input.title,
      prompt: input.prompt,
      x: position.x,
      y: position.y,
    })
    // 镜头编号是出生即分配的存储身份（max+1），之后移动/加无关节点不再改号（审计 A2）。
    // asset 节点在结果落下前无法区分图片/视频，等 updateNode 拿到真实 result.type 再判。
    const initialMeta = input.kind !== 'asset' && isImageLikeGenerationNodeKind(input.kind)
      ? withCategoryDefaultVisualTag(nodeMeta, categoryId)
      : inheritVideoDurationFromTitle(baseNode, { ...nodeMeta }, executionDefaults, input.meta)
    const nextNode = {
      ...baseNode,
      ...(input.renderKind && { renderKind: input.renderKind }),
      meta: { createdAt: Date.now(), ...baseNode.meta, ...initialMeta },
      ...(size ? { size: { ...size } } : {}),
      categoryId,
      ...(isShotNumberedNode({ kind: input.kind, categoryId, meta: initialMeta })
        ? { shotIndex: nextShotIndex(currentState.nodes) }
        : {}),
    }
    let promptEdges:ReturnType<typeof updateShotBlockingAssetEdges>=[]
    pushUndoSnapshot(currentState)
    set((state) => {
      state.nodes = upsertNode(state.nodes, nextNode)
      state.transientCreatedNodeIds = [nextNode.id]
      if (nextNode.kind==='video' && nextNode.prompt?.includes('@[asset:'))
        promptEdges=updateShotBlockingAssetEdges(state.nodes,state.edges,new Set([nextNode.id]))
      state.selectedNodeIds = input.select === false ? state.selectedNodeIds : [nextNode.id]
      state.pendingConnectionSourceId = ''
      state.pendingConnectionSourceSide = 'right'
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    // S5-a 影子日志:nextNode 是 immer 外构造的 plain 对象,emit 内部再深拷贝一层
    emitCanvasGesture([{ type: 'canvas.node.added', payload: { node: nextNode } }, ...promptEdges])
    return nextNode
  },
  commitPersistedChange: () => {
    set((state) => {
      bumpPersistRevision(state)
    })
  },
  updateNodes: (updates, options) => {
    const currentState = get()
    let promptEdges:ReturnType<typeof updateShotBlockingAssetEdges>=[]
    let mentions: ShotMentionUpdate[] = []
    const existingIds = new Set(currentState.nodes.map((node) => node.id))
    const applicable = updates.filter((update) => existingIds.has(update.nodeId))
    if (applicable.length === 0) return
    if (options?.undo !== false) pushUndoSnapshot(currentState)
    set((state) => {
      const patches = new Map(applicable.map((update) => [update.nodeId, update.patch]))
      const changedResults: GenerationCanvasNode[] = []
      const changedPrompts=new Set<string>()
      for (const node of state.nodes) {
        const patch = patches.get(node.id)
        if (patch) {
          if (changedShotPromptReferences(node,patch)) changedPrompts.add(node.id)
          Object.assign(node, patch)
          if ('result' in patch || (node.kind === 'video' && ('locked' in patch || 'status' in patch))) changedResults.push(node)
        }
      }
      reconcileAutomaticImageModes(state.nodes, state.edges)
      promptEdges=updateShotBlockingAssetEdges(state.nodes,state.edges,changedPrompts)
      mentions = updateShotBlockingResultMentions(state.nodes, state.edges, changedResults)
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    const nodes = get().nodes
    const byId = new Map(nodes.map(node => [node.id, node]))
    emitCanvasGesture([
      ...applicable.map(({ nodeId, patch }) => ({
        type: 'canvas.node.updated',
        payload: { nodeId, patch: patch.meta ? { ...patch, meta: byId.get(nodeId)!.meta } : patch },
      })),
      ...automaticImageModeChangeEvents(currentState.nodes, nodes),
      ...promptEdges,
      ...mentions,
    ])
  },
  applyVisualTagWithCategoryMirrors: (nodeIds, tag, targetCategoryId) => {
    const current = get()
    const targetIds = new Set(nodeIds)
    const sourceIds = new Set(current.nodes.filter(node => targetIds.has(node.id)).map(node => {
      const original = node.meta?.classificationMirrorOf
      return typeof original === 'string' && current.nodes.some(source => source.id === original) ? original : node.id
    }))
    const sources = current.nodes.filter(node => sourceIds.has(node.id))
    if (!sources.length) return []
    const categoryId = String(targetCategoryId || '').trim()
    const shouldMirror = Boolean(tag && isCategoryId(categoryId))
    const sourceMeta = new Map<string, Record<string, unknown>>()
    const mirrorUpdates: { nodeId: string; categoryId: string; meta: Record<string, unknown> }[] = []
    const createdMirrors: GenerationCanvasNode[] = []

    for (const source of sources) {
      const nextMeta = { ...(source.meta || {}) }
      if (tag) nextMeta.visualTag = tag
      else delete nextMeta.visualTag
      nextMeta.visualTagSource = 'manual'
      sourceMeta.set(source.id, nextMeta)
      if (!shouldMirror || (source.categoryId || 'shots') === categoryId) continue

      const existingMirror = current.nodes.find((candidate) => candidate.meta?.classificationMirrorOf === source.id)
      if (existingMirror) {
        mirrorUpdates.push({
          nodeId: existingMirror.id,
          categoryId,
          meta: { ...(existingMirror.meta || {}), visualTag: tag, visualTagSource: 'manual', classificationMirrorOf: source.id },
        })
        continue
      }

      const {
        id: _sourceId,
        categoryId: _sourceCategoryId,
        groupId: _sourceGroupId,
        shotIndex: _sourceShotIndex,
        derivedFrom: _derivedFrom,
        regeneratedFrom: _regeneratedFrom,
        ...rest
      } = source
      const mirror: GenerationCanvasNode = {
        ...rest,
        id: createClipboardNodeId(source.id),
        title: source.title,
        categoryId,
        meta: { ...nextMeta, classificationMirrorOf: source.id },
        references: source.references ? [...source.references] : undefined,
        history: source.history ? [...source.history] : undefined,
        runs: source.runs ? [...source.runs] : undefined,
        size: source.size ? { ...source.size } : source.size,
      }
      createdMirrors.push(mirror)
    }

    const touchedMirrorIds = new Set(mirrorUpdates.map((update) => update.nodeId))
    const occupied = current.nodes.map(n => touchedMirrorIds.has(n.id) ? { ...n, categoryId, groupId: undefined } : n)
    const positions = layoutCanvasDrafts(createdMirrors, occupied, { groups: current.groups })
    createdMirrors.forEach((n, i) => { n.position = positions[i] })
    const touchedGroupIds = current.groups
      .filter((group) => group.nodeIds.some((nodeId) => touchedMirrorIds.has(nodeId)))
      .map((group) => group.id)
    pushUndoSnapshot(current)
    set((state) => {
      for (const node of state.nodes) {
        const nextMeta = sourceMeta.get(node.id)
        if (nextMeta) node.meta = nextMeta
        const mirrorUpdate = mirrorUpdates.find((update) => update.nodeId === node.id)
        if (!mirrorUpdate) continue
        node.categoryId = mirrorUpdate.categoryId
        node.meta = mirrorUpdate.meta
        delete node.groupId
        delete node.shotIndex
      }
      for (const group of state.groups) {
        const nextIds = group.nodeIds.filter((nodeId) => !touchedMirrorIds.has(nodeId))
        if (nextIds.length === group.nodeIds.length) continue
        group.nodeIds = nextIds
        group.updatedAt = Date.now()
      }
      state.nodes.push(...createdMirrors)
      if (createdMirrors.length) state.transientCreatedNodeIds = createdMirrors.map(node => node.id)
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    const post = get()
    emitCanvasGesture([
      ...sources.map((source) => ({ type: 'canvas.node.updated' as const, payload: { nodeId: source.id, patch: { meta: sourceMeta.get(source.id) } } })),
      ...mirrorUpdates.map((update) => ({
        type: 'canvas.node.updated' as const,
        payload: { nodeId: update.nodeId, patch: { categoryId: update.categoryId, groupId: null, shotIndex: null, meta: update.meta } },
      })),
      ...createdMirrors.map((node) => ({ type: 'canvas.node.added' as const, payload: { node } })),
      ...post.groups
        .filter((group) => touchedGroupIds.includes(group.id))
        .map((group) => ({ type: 'canvas.group.updated' as const, payload: { group } })),
    ])
    return [...mirrorUpdates.map((update) => update.nodeId), ...createdMirrors.map((node) => node.id)]
  },
  setNodeLocked: (nodeId, locked) => {
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing || Boolean(existing.locked) === locked) return
    let mentions: ShotMentionUpdate[] = []
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.locked = locked
      if (!locked && node.kind === 'video') mentions = updateShotBlockingResultMentions(state.nodes, state.edges, [node])
      bumpPersistRevision(state)
    })
    // 专用事件(非 node.updated):锁是审计要点(谁锁的/何时锁的),日志里必须一眼可查。
    // title 随事件携带:S9 记忆提炼器增量扫描拿不到旧事件里的标题,事件自含可读。
    emitCanvasGesture([{ type: locked ? 'canvas.node.locked' : 'canvas.node.unlocked', payload: { nodeId, title: existing.title } }, ...mentions])
  },
  moveNode: (nodeId, position, options) => {
    // 守卫上移到 set 外(影子日志要与真实变更同真值;语义与原内嵌守卫等价)
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing || (existing.position.x === position.x && existing.position.y === position.y)) return
    const lock = groupLayoutLocks(get()).byNode.get(nodeId)
    if (lock) {
      get().moveGroupNodes(lock.id, { x: position.x - existing.position.x, y: position.y - existing.position.y }, options)
      return
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.position = position
      if (shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    if (shouldEmitCanvasMutation(options)) {
      emitCanvasGesture([{ type: 'canvas.node.moved', payload: { nodeId, position } }])
    }
  },
  moveSelectedNodes: (delta, options) => {
    const { nodeIds: selected } = groupMoveTargets(get(), get().selectedNodeIds)
    set((state) => {
      if (!selected.size || (delta.x === 0 && delta.y === 0)) return
      let moved = false
      for (const node of state.nodes) {
        if (!selected.has(node.id)) continue
        node.position = {
          x: node.position.x + Math.round(delta.x),
          y: node.position.y + Math.round(delta.y),
        }
        moved = true
      }
      if (moved && shouldPersistCanvasMutation(options)) bumpPersistRevision(state)
    })
    // 后态读取:每个被移动节点一条 moved,共享一个手势 txn
    if (!shouldEmitCanvasMutation(options) || (delta.x === 0 && delta.y === 0)) return
    if (selected.size) {
      emitCanvasGesture(
        get().nodes
          .filter((node) => selected.has(node.id))
          .map((node) => ({ type: 'canvas.node.moved', payload: { nodeId: node.id, position: node.position } })),
      )
    }
  },
  tidyCategory: (categoryId, targetAspect, mode = 'flow') => {
    const state0 = get()
    const { positions, summary } = planTidyCategory(state0, { categoryId, targetAspect, mode })
    if (!summary.movedCount) return summary
    state0.applyLayoutPositions(positions)
    const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
    requestTidyViewportCheck(projectId, activeCanvasId, categoryId)
    return summary
  },
  applyLayoutPositions: (positions) => {
    const state0 = get()
    const changed = state0.nodes.flatMap((node, index) => {
      const next = positions.get(node.id)
      if (next && (!Number.isFinite(next.x) || !Number.isFinite(next.y))) throw new Error('节点坐标无效，未调整画布。')
      return next && (next.x !== node.position.x || next.y !== node.position.y)
        ? [{ index, nodeId: node.id, position: next }] : []
    })
    if (!changed.length) return
    pushUndoSnapshot(state0)
    set((state) => {
      for (const { index, position } of changed) state.nodes[index].position = { ...position }
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture(changed.map(({ nodeId, position }) => ({
      type: 'canvas.node.moved' as const,
      payload: { nodeId, position },
    })))
  },
  deleteSelectedNodes: (nodeIds) => {
    const currentState = get()
    const requested = new Set(nodeIds ?? currentState.selectedNodeIds)
    if (!requested.size) return 0
    const removedIds = currentState.nodes.filter(node => requested.has(node.id)).map(node => node.id)
    if (!removedIds.length) return 0
    const removed = new Set(removedIds)
    const touchedGroups = new Set<string>()
    beginNodeRemoval(currentState, removedIds)
    const before = new Map(get().nodes.map(node => [node.id, node]))
    set((state) => {
      const next = removeNodes(state.nodes, state.edges, removedIds)
      state.nodes = next.nodes
      state.edges = next.edges
      reconcileAutomaticImageModes(state.nodes, state.edges)
      for (const group of state.groups) {
        const members = group.nodeIds.filter(id => !removed.has(id))
        const inputs = group.inputLinks?.filter(link => !removed.has(link.sourceNodeId))
        const outputs = group.outputLinks?.filter(link => !removed.has(link.targetNodeId))
        if (members.length === group.nodeIds.length && inputs?.length === group.inputLinks?.length &&
          outputs?.length === group.outputLinks?.length) continue
        group.nodeIds = members
        if (inputs) group.inputLinks = inputs
        if (outputs) group.outputLinks = outputs
        touchedGroups.add(group.id)
      }
      state.selectedNodeIds = state.selectedNodeIds.filter(id => !removed.has(id))
      if (removed.has(state.pendingConnectionSourceId)) {
        state.pendingConnectionSourceId = ''
        state.pendingConnectionSourceSide = 'right'
      }
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([
      ...removedIds.map((nodeId) => ({ type: 'canvas.node.removed', payload: { nodeId } })),
      ...get().groups.filter(group => touchedGroups.has(group.id)).map(group => ({ type: 'canvas.group.updated', payload: { group } })),
      // Replay removes one ID at a time. Record the final bindings and model
      // mode so a second deleted copy cannot reappear as a reference choice.
      ...get().nodes.flatMap(node => {
        const old = before.get(node.id)
        if (!old || (old.meta === node.meta && old.prompt === node.prompt)) return []
        const patch = { meta: node.meta ?? null, ...(old.prompt !== node.prompt && { prompt: node.prompt ?? null }) }
        return [{ type: 'canvas.node.updated', payload: { nodeId: node.id, patch } }]
      }),
    ])
    reconcileTimelineForDeletedNodes(removedIds)
    return removedIds.length
  },
  selectNode: (nodeId, additive = false) => {
    set((state) => {
      if (!additive) {
        state.selectedNodeIds = [nodeId]
        return
      }
      const nextIds = state.selectedNodeIds.includes(nodeId)
        ? state.selectedNodeIds.filter((id) => id !== nodeId)
        : [...state.selectedNodeIds, nodeId]
      state.selectedNodeIds = nextIds
    })
  },
  selectNodes: (nodeIds) => {
    set((state) => {
      const existing = new Set(state.nodes.map((node) => node.id))
      const seen = new Set<string>()
      state.selectedNodeIds = nodeIds.filter((nodeId) => {
        if (!existing.has(nodeId) || seen.has(nodeId)) return false
        seen.add(nodeId)
        return true
      })
    })
  },
  clearSelection: () => {
    // 已经是「空选区 + 无待连」时直接返回：点空白是高频动作（现在拖画布也走这条路），
    // 每次都 set 会造出新的 selectedNodeIds 数组，把「选区变了」的信号广播给每个订阅者
    // （节点选择器、边层 memo…）——明明什么都没变。幂等守卫放在 store 这层，所有入口通吃。
    const state = get()
    if (state.selectedNodeIds.length === 0 && state.pendingConnectionSourceId === '') return
    set({ selectedNodeIds: [], pendingConnectionSourceId: '', pendingConnectionSourceSide: 'right' })
  },
  // v0.7.5: 全选当前分类的所有节点（如果传 categoryId 则限定，否则全选画布所有节点）
  selectAllNodes: (categoryId?: string) => {
    set((state) => {
      const ids = state.nodes
        .filter((n) => !categoryId || (n.categoryId || 'shots') === categoryId)
        .map((n) => n.id)
      state.selectedNodeIds = ids
    })
  },
  // 框选：选中与矩形相交（AABB）的当前分类节点。additive 时与现有选区并集。
  selectNodesInRect: (rect, categoryId, additive = false) => {
    const left = Math.min(rect.x1, rect.x2)
    const right = Math.max(rect.x1, rect.x2)
    const top = Math.min(rect.y1, rect.y2)
    const bottom = Math.max(rect.y1, rect.y2)
    set((state) => {
      const hits = state.nodes.filter((node) => {
        if (categoryId && (node.categoryId || 'shots') !== categoryId) return false
        const { width: w, height: h } = getNodeSize(node)
        return node.position.x + w >= left && node.position.x <= right &&
          node.position.y + h >= top && node.position.y <= bottom
      }).map((node) => node.id)
      if (!additive) {
        state.selectedNodeIds = hits
        return
      }
      const merged = new Set(state.selectedNodeIds)
      hits.forEach((id) => merged.add(id))
      state.selectedNodeIds = Array.from(merged)
    })
  },
  duplicateNodeForRegeneration: (nodeId) => {
    const state = get()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return null
    // 优先贴近原卡，并限制在当前可见区域。
    const dupSiblings = state.nodes.filter((candidate) => (candidate.categoryId || 'shots') === (node.categoryId || 'shots'))
    const dupPosition = resolveInsertionPosition(node.kind, { x: node.position.x + 40, y: node.position.y + 40 }, dupSiblings,
      { viewport: getInsertionViewport(node.categoryId), node })
    const nextNode = createGenerationNode({
      id: createNodeId(node.kind),
      kind: node.kind,
      title: node.title,
      prompt: node.prompt,
      x: dupPosition.x,
      y: dupPosition.y,
    })
    const history = node.history ? [...node.history] : []
    const result = node.result
    if (result && !history.some((entry) => entry.id === result.id)) {
      history.unshift(result)
    }
    const copiedNode: GenerationCanvasNode = {
      ...nextNode,
      history,
      references: node.references ? [...node.references] : [],
      meta: node.meta ? { ...node.meta } : {},
      size: node.size ? { ...node.size } : nextNode.size,
      prompt: node.prompt || '',
      categoryId: node.categoryId,
      renderKind: node.renderKind,
      groupId: node.groupId,
      derivedFrom: node.id,
      // 变体是新身份：领自己的镜头编号，不继承原节点的号。
      ...(isShotNumberedNode(node) ? { shotIndex: nextShotIndex(state.nodes) } : {}),
    }
    pushUndoSnapshot(state)
    set((current) => {
      const original = current.nodes.find((candidate) => candidate.id === nodeId)
      if (original && history.length) original.history = history
      current.nodes.push(copiedNode)
      current.transientCreatedNodeIds = [copiedNode.id]
      if (copiedNode.groupId) {
        const group = current.groups.find((candidate) => candidate.id === copiedNode.groupId)
        if (group && !group.nodeIds.includes(copiedNode.id)) {
          group.nodeIds.push(copiedNode.id)
          group.updatedAt = Date.now()
        }
      }
      current.selectedNodeIds = [copiedNode.id]
      bumpPersistRevision(current)
      Object.assign(current, getHistoryFlags())
    })
    // 一笔手势三件事如实记账:原节点补 history、新节点诞生、组成员变化(后态)
    const touchedGroup = copiedNode.groupId ? get().groups.find((group) => group.id === copiedNode.groupId) : undefined
    emitCanvasGesture([
      ...(history.length ? [{ type: 'canvas.node.updated', payload: { nodeId, patch: { history } } }] : []),
      { type: 'canvas.node.added', payload: { node: copiedNode } },
      ...(touchedGroup ? [{ type: 'canvas.group.updated', payload: { group: touchedGroup } }] : []),
    ])
    return copiedNode
  },
  splitNodeImageResults: (nodeId, options = {}) => {
    const currentState = get()
    const source = currentState.nodes.find((candidate) => candidate.id === nodeId)
    if (!source) return []
    const entries = listNodeMediaResults(source).filter(
      (result) => result.type === 'image' && typeof result.url === 'string' && result.url.length > 0
        && (!options.resultIds || options.resultIds.includes(result.id)),
    )
    if (entries.length < 2) return []
    const movedIds = new Set(entries.slice(1).map((entry) => entry.id))
    const remainingHistory = options.preserveHistory
      ? [entries[0], ...(source.history || []).filter((entry) => entry.id !== entries[0].id && !movedIds.has(entry.id))]
      : [entries[0]]

    const created: GenerationCanvasNode[] = []
    let nextIndex = nextShotIndex(currentState.nodes)
    entries.slice(1).forEach((result, offset) => {
      const layoutIndex = offset + 1
      created.push({
        ...source,
        id: createNodeId(source.kind),
        title: source.title ? `${source.title} · ${layoutIndex + 1}` : source.title,
        result,
        history: [result],
        status: 'success',
        error: undefined,
        progress: undefined,
        derivedFrom: source.id,
        references: source.references ? [...source.references] : undefined,
        runs: [],
        meta: source.meta ? { ...source.meta } : undefined,
        size: source.size ? { ...source.size } : source.size,
        ...(isShotNumberedNode(source) ? { shotIndex: nextIndex++ } : {}),
      })
    })

    // A background completion never moves its source. An explicit split includes
    // the first result in the same block as the other cells.
    const fixed = options.layout === 'auto' || source.locked || source.status === 'running' || source.status === 'queued'
      || groupLayoutLocks(currentState).byNode.has(source.id)
    const batch = fixed ? created : [{ ...source, result: entries[0] }, ...created]
    const positions = layoutCanvasDrafts(batch.map(({ kind, categoryId, size, renderKind, meta, result }) =>
      ({ kind, categoryId, size, renderKind, meta, result })),
      fixed ? currentState.nodes : currentState.nodes.filter(n => n.id !== source.id),
      { anchor: fixed ? canvasDraftAnchor(source) : source.position, groups: currentState.groups, useViewport: false })
    const originalPosition = fixed ? source.position : positions[0]
    created.forEach((node, index) => { node.position = positions[fixed ? index : index + 1] })

    pushUndoSnapshot(currentState)
    set((state) => {
      const original = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!original) return
      original.result = entries[0]
      original.history = remainingHistory
      original.position = originalPosition
      // 拆分只整理已有图片；原节点的运行、失败、恢复状态及 taskId 均由 runner 管理。
      state.nodes.push(...created)
      if (options.origin !== 'recovery') state.transientCreatedNodeIds = created.map(node => node.id)
      if (source.groupId) {
        const group = state.groups.find((candidate) => candidate.id === source.groupId)
        if (group) {
          created.forEach((node) => {
            if (!group.nodeIds.includes(node.id)) group.nodeIds.push(node.id)
          })
          group.updatedAt = Date.now()
        }
      }
      if (options.select === true) state.selectedNodeIds = [nodeId, ...created.map((node) => node.id)]
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    const touchedGroup = source.groupId ? get().groups.find((group) => group.id === source.groupId) : undefined
    emitCanvasGesture([
      { type: 'canvas.node.updated', payload: { nodeId, patch: { result: entries[0], history: remainingHistory, position: originalPosition } } },
      ...created.map((node) => ({ type: 'canvas.node.added' as const, payload: { node } })),
      ...(touchedGroup ? [{ type: 'canvas.group.updated' as const, payload: { group: touchedGroup } }] : []),
    ])
    return [nodeId, ...created.map((node) => node.id)]
  },
  duplicateNodeWithConnections: (nodeId) => {
    const state = get()
    const node = state.nodes.find((candidate) => candidate.id === nodeId)
    if (!node) return null
    const siblings = state.nodes.filter((candidate) => (candidate.categoryId || 'shots') === (node.categoryId || 'shots'))
    const position = resolveInsertionPosition(node.kind, { x: node.position.x + 40, y: node.position.y + 40 }, siblings,
      { viewport: getInsertionViewport(node.categoryId), node })
    const copiedNode: GenerationCanvasNode = {
      ...node,
      id: createNodeId(node.kind),
      position,
      size: node.size ? { ...node.size } : node.size,
      references: node.references ? [...node.references] : [],
      history: node.history ? [...node.history] : [],
      meta: node.meta ? { ...node.meta } : {},
      ...detachedNodeRunState(node),
      derivedFrom: node.id,
      ...(isShotNumberedNode(node) ? { shotIndex: nextShotIndex(state.nodes) } : {}),
    }
    const copiedEdges = state.edges
      .filter((edge) => edge.source === nodeId || edge.target === nodeId)
      .reduce<typeof state.edges>((acc, edge) => {
        const source = edge.source === nodeId ? copiedNode.id : edge.source
        const target = edge.target === nodeId ? copiedNode.id : edge.target
        const order = nextEdgeOrderForTarget([...state.edges, ...acc], target)
        acc.push({ ...edge, id: createEdgeId(source, target, order), source, target, order })
        return acc
      }, [])
    pushUndoSnapshot(state)
    set((current) => {
      current.nodes.push(copiedNode)
      current.transientCreatedNodeIds = [copiedNode.id]
      current.edges.push(...copiedEdges)
      if (copiedNode.groupId) {
        const group = current.groups.find((candidate) => candidate.id === copiedNode.groupId)
        if (group && !group.nodeIds.includes(copiedNode.id)) {
          group.nodeIds.push(copiedNode.id)
          group.updatedAt = Date.now()
        }
      }
      current.selectedNodeIds = [copiedNode.id]
      bumpPersistRevision(current)
      Object.assign(current, getHistoryFlags())
    })
    const touchedGroup = copiedNode.groupId ? get().groups.find((group) => group.id === copiedNode.groupId) : undefined
    emitCanvasGesture([
      { type: 'canvas.node.added', payload: { node: copiedNode } },
      ...copiedEdges.map((edge) => ({ type: 'canvas.edge.added' as const, payload: { edge } })),
      ...(touchedGroup ? [{ type: 'canvas.group.updated' as const, payload: { group: touchedGroup } }] : []),
    ])
    return copiedNode
  },
  duplicateNodesWithConnections: (nodeIds) => {
    const state = get()
    const selectedIds = new Set(nodeIds)
    const sourceNodes = state.nodes.filter((node) => selectedIds.has(node.id))
    if (!sourceNodes.length) return []
    if (sourceNodes.length === 1) {
      const copied = get().duplicateNodeWithConnections(sourceNodes[0].id)
      return copied ? [copied] : []
    }

    const idMap = new Map<string, string>()
    let shotIndex = nextShotIndex(state.nodes)
    const offsetCopies = sourceNodes.map((node) => {
      const copiedId = createNodeId(node.kind)
      idMap.set(node.id, copiedId)
      return {
        ...node,
        id: copiedId,
        position: { x: node.position.x + CLIPBOARD_OFFSET, y: node.position.y + CLIPBOARD_OFFSET },
        size: node.size ? { ...node.size } : node.size,
        references: node.references ? [...node.references] : [],
        history: node.history ? [...node.history] : [],
        meta: node.meta ? { ...node.meta } : {},
        ...detachedNodeRunState(node),
        derivedFrom: node.id,
        ...(isShotNumberedNode(node) ? { shotIndex: shotIndex++ } : {}),
      } satisfies GenerationCanvasNode
    })
    const copiedNodes = positionInsertionBatch(offsetCopies, state.nodes)

    const copiedEdges = state.edges
      .filter((edge) => selectedIds.has(edge.source) || selectedIds.has(edge.target))
      .reduce<typeof state.edges>((acc, edge) => {
        const source = idMap.get(edge.source) ?? edge.source
        const target = idMap.get(edge.target) ?? edge.target
        const order = nextEdgeOrderForTarget([...state.edges, ...acc], target)
        acc.push({ ...edge, id: createEdgeId(source, target, order), source, target, order })
        return acc
      }, [])

    pushUndoSnapshot(state)
    set((current) => {
      current.nodes.push(...copiedNodes)
      current.transientCreatedNodeIds = copiedNodes.map(node => node.id)
      current.edges.push(...copiedEdges)
      copiedNodes.forEach((copiedNode) => {
        if (!copiedNode.groupId) return
        const group = current.groups.find((candidate) => candidate.id === copiedNode.groupId)
        if (!group || group.nodeIds.includes(copiedNode.id)) return
        group.nodeIds.push(copiedNode.id)
        group.updatedAt = Date.now()
      })
      current.selectedNodeIds = copiedNodes.map((node) => node.id)
      bumpPersistRevision(current)
      Object.assign(current, getHistoryFlags())
    })
    const touchedGroups = get().groups.filter((group) => copiedNodes.some((node) => node.groupId === group.id))
    emitCanvasGesture([
      ...copiedNodes.map((node) => ({ type: 'canvas.node.added' as const, payload: { node } })),
      ...copiedEdges.map((edge) => ({ type: 'canvas.edge.added' as const, payload: { edge } })),
      ...touchedGroups.map((group) => ({ type: 'canvas.group.updated' as const, payload: { group } })),
    ])
    return copiedNodes
  },
  reassignNodeCategory: (nodeId, categoryId) => {
    const id = String(categoryId || '').trim()
    if (!isCategoryId(id)) return
    const existing = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!existing || existing.categoryId === id) return
    const willBeShotNumbered = isShotNumberedNode({ kind: existing.kind, categoryId: id })
    const patch: Record<string, unknown> = { categoryId: id }
    if (willBeShotNumbered) {
      patch.shotIndex = nextShotIndex(get().nodes)
    } else if (typeof existing.shotIndex === 'number') {
      patch.shotIndex = null
    }
    set((state) => {
      const node = state.nodes.find((candidate) => candidate.id === nodeId)
      if (!node) return
      node.categoryId = id
      if (willBeShotNumbered) {
        node.shotIndex = patch.shotIndex as number
      } else if (typeof node.shotIndex === 'number') {
        delete node.shotIndex
      }
      bumpPersistRevision(state)
    })
    emitCanvasGesture([{ type: 'canvas.node.updated', payload: { nodeId, patch } }])
  },
  copyNodeToCategory: (nodeId, categoryId) => {
    const id = String(categoryId || '').trim()
    if (!isCategoryId(id)) return null
    const source = get().nodes.find((candidate) => candidate.id === nodeId)
    if (!source) return null
    const { id: _sourceId, categoryId: _sourceCategoryId, groupId: _sourceGroupId, shotIndex: _sourceShotIndex, ...rest } = source
    // 副本落进目标分类：默认 +OFFSET，再拿目标分类已有卡避让（目标分类可能已塞满，
    // 固定偏移会直接压上去）。比同分类——目标分类 id，不是源分类。
    const copySiblings = get().nodes.filter((candidate) => (candidate.categoryId || 'shots') === (id || 'shots'))
    const copyPosition = resolveInsertionPosition(
      source.kind,
      { x: source.position.x + CLIPBOARD_OFFSET, y: source.position.y + CLIPBOARD_OFFSET },
      copySiblings,
      { viewport: getInsertionViewport(id), node: { ...source, categoryId: id } },
    )
    const copiedNode: GenerationCanvasNode = {
      ...rest,
      id: createClipboardNodeId(source.id),
      title: source.title ? i18n.t('generationCommon.whiteboard.copyName', { name: source.title }) : source.title,
      position: copyPosition,
      categoryId: id,
      // 跨分类副本是新身份：落分镜则领新号，不复制原号（编号唯一）。
      ...(isShotNumberedNode({ kind: source.kind, categoryId: id })
        ? { shotIndex: nextShotIndex(get().nodes) }
        : {}),
      derivedFrom: source.id,
      references: source.references ? [...source.references] : undefined,
      history: source.history ? [...source.history] : undefined,
      runs: source.runs ? [...source.runs] : undefined,
      meta: source.meta ? { ...source.meta } : undefined,
      size: source.size ? { ...source.size } : source.size,
    }
    pushUndoSnapshot(get())
    set((state) => {
      state.nodes.push(copiedNode)
      state.transientCreatedNodeIds = [copiedNode.id]
      state.selectedNodeIds = [copiedNode.id]
      bumpPersistRevision(state)
      Object.assign(state, getHistoryFlags())
    })
    emitCanvasGesture([{ type: 'canvas.node.added', payload: { node: copiedNode } }])
    return copiedNode
  },
  deleteNode: (nodeId) => { get().deleteSelectedNodes([nodeId]) },
})
