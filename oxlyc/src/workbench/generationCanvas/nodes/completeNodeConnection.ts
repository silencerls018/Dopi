// 完成一次「画布连线」到 targetNode（拖把柄 / 点输入口共用，捷径 B）。
//
// 地基收口（audit 2026-06-16 §1d）：**所有参考连线一律建持久边**——含数组参考槽（image_ref，
// characterIndexed，按序 character1..N）。此前数组槽走 meta-only（写 referenceImageUrls + cancelConnection
// 早退、不画线），是因为 GenerationCanvasEdge 无 order 字段、N 条边无序、丢「谁是 character1」；
// 现在边带 order（connectNodes 按放入顺序赋值），数组参考用**有序的边**表达 → 线画得出、显示=生成
// 同一真相源（resolveReferenceSlots / resolveGenerationReferences 都按 order 落槽），不再分裂。
// 旧的权宜 toast「已作为参考图添加（不画连线）」随 meta-only 路径一并删除（P1：不留并行版）。
//
// 连边能力校验（validateReferenceEdge）仍在 connectToNode 里做总闸——错配参考槽等盲连
// 在创建期就拦；文本→图/视频的通用 reference 边作为 prompt 上下文放行。
// 本函数只负责把校验失败的人话反馈给手动连线的用户。
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { showInfoToast } from '../../../utils/showInfoToast'
import {
  isManualConnectionPairSupported,
  isTextPromptEdge,
  selectConnectionEdgeMode,
  validateReferenceEdge,
} from '../agent/referenceEdgeCapability'
import { connectNodes } from '../model/graphOps'
import { applyArchetypeModeSwitch, currentArchetypeMode } from './controls/archetypeMeta'
import { archetypeForNode, resolveTargetModeForEdge, resolveModeForConnectedReferences } from '../agent/referenceEdgeCapability'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { promptMediaEdgeInputs } from '../../../../electron/shared/promptMediaEdges'
import { isBlockingDiagram } from '../../../../electron/shared/blockingLineArt'
import i18n from '../../../i18n'

type CompleteConnectionResult = { added: boolean; usable: boolean }

type CanvasState = ReturnType<typeof useGenerationCanvasStore.getState>

function hasOrdinaryDiagramEdge(state:CanvasState,sourceId:string,targetId:string) {
  return state.edges.some(e=>e.source===sourceId && e.target===targetId && (!e.mode || e.mode==='reference' || e.mode==='character_ref')) &&
    state.nodes.some(n=>n.id===sourceId && n.kind==='image' && isBlockingDiagram(n.meta)) &&
    state.nodes.some(n=>n.id===targetId && n.kind==='video')
}

function pinnedDiagramEdge(sourceId:string,target:CanvasState['nodes'][number],nodes:CanvasState['nodes'],edges:CanvasState['edges']) {
  const edge = edges.find(e=>e.source===sourceId && e.target===target.id && (!e.mode || e.mode==='reference' || e.mode==='character_ref'))
  if (!edge) return false
  const inputs=promptMediaEdgeInputs(target,nodes,[edge])
  return inputs.diagramEdgeIds.has(edge.id) && inputs.pinnedEdgeIds.has(edge.id)
}

function connectionFits(state: CanvasState, sourceId: string, targetId: string): boolean {
  if (sourceId === targetId) return false
  const source = state.nodes.find(node => node.id === sourceId)
  const target = state.nodes.find(node => node.id === targetId)
  if (!source || !target || !isManualConnectionPairSupported(source, target)) return false
  if (hasOrdinaryDiagramEdge(state,sourceId,targetId)) return true
  const mode = selectConnectionEdgeMode(source, target, state.edges.filter(edge => edge.target === targetId))
  if (!validateReferenceEdge(source, target, mode).ok) return false
  if (isTextPromptEdge(source, target, mode)) return true
  const archetype = archetypeForNode(target)
  const nextMode = resolveTargetModeForEdge(source, target, mode)
  const nextTarget = archetype && nextMode ? { ...target, meta: applyArchetypeModeSwitch(target.meta || {}, archetype, nextMode) } : target
  const before = resolveReferenceSlots(nextTarget, state.nodes, state.edges)
  if (!before.length) return true
  const edges = connectNodes(state.edges, sourceId, targetId, mode)
  const after = resolveReferenceSlots(nextTarget, state.nodes, edges)
  if (after.some(slot => slot.fills.length > slot.max)) return false
  const fills = after.flatMap(slot => slot.fills)
  const landed = fills.some(fill => fill.origin.type === 'edge' && fill.origin.sourceNodeId === sourceId) ||
    pinnedDiagramEdge(sourceId,nextTarget,state.nodes,edges)
  // New edges must not displace uploaded references, which occupy the same capacity.
  const preserved = before.flatMap(slot => slot.fills).every(fill => fills.some(next => JSON.stringify(next.origin) === JSON.stringify(fill.origin) && next.url === fill.url))
  return landed && preserved
}

/** Hover and release share the same capacity and capability check. */
export function canCompleteNodeConnection(connectedNodeId: string): boolean {
  const state = useGenerationCanvasStore.getState()
  const pending = state.pendingConnectionSourceId
  if (!pending || pending === connectedNodeId) return false
  const anchors = state.selectedNodeIds.length > 1 && state.selectedNodeIds.includes(pending) ? state.selectedNodeIds : [pending]
  if (anchors.includes(connectedNodeId)) return false
  return anchors.some(anchor => state.pendingConnectionSourceSide === 'left'
    ? connectionFits(state, connectedNodeId, anchor)
    : connectionFits(state, anchor, connectedNodeId))
}

function completeSingleNodeConnection(connectedNodeId: string, notify = true): CompleteConnectionResult {
  // 连接成功后会清空待连态，先按端口方向算出真正 source/target（用于 D4 槽满检测）。
  const before = useGenerationCanvasStore.getState()
  const pendingNodeId = before.pendingConnectionSourceId
  const sourceNodeId = before.pendingConnectionSourceSide === 'left' ? connectedNodeId : pendingNodeId
  const targetNodeId = before.pendingConnectionSourceSide === 'left' ? pendingNodeId : connectedNodeId
  if (hasOrdinaryDiagramEdge(before,sourceNodeId,targetNodeId)) {
    before.cancelConnection()
    return {added:false,usable:true}
  }
  if (!connectionFits(before, sourceNodeId, targetNodeId)) {
    before.cancelConnection()
    if (notify) {
      const source = before.nodes.find(node => node.id === sourceNodeId)
      const target = before.nodes.find(node => node.id === targetNodeId)
      const supported = source && target && isManualConnectionPairSupported(source, target) && validateReferenceEdge(source, target, selectConnectionEdgeMode(source, target, before.edges.filter(edge => edge.target === targetNodeId))).ok
      showInfoToast(i18n.t(supported ? 'connection.referenceFull' : 'connection.unsupported'))
    }
    return { added: false, usable: false }
  }
  const verdict = before.connectToNode(connectedNodeId)
  // 连边能力校验失败:给手动连线的用户即时反馈,而非静默不连(或落库后到生成期才被丢)。
  if (!verdict.ok && verdict.reason === 'source_not_referenceable') {
    if (notify) showInfoToast(i18n.t('connection.sourceUnavailable'))
    return { added: false, usable: false }
  }
  if (!verdict.ok && verdict.reason === 'unsupported_reference') {
    if (notify) showInfoToast(i18n.t('connection.unsupported'))
    return { added: false, usable: false }
  }
  // D4：边建了，但目标参考槽已满 → placeAt 把它丢弃（显示/发送都不含它）= 连了等于没连。
  // 用 resolveReferenceSlots(单源)判断这条新边有没有落进任一槽 fill；没落=槽满，明着提示而非静默。
  if (verdict.ok && sourceNodeId) {
    const { nodes, edges } = useGenerationCanvasStore.getState()
    const source = nodes.find((n) => n.id === sourceNodeId)
    const target = nodes.find((n) => n.id === targetNodeId)
    const hasPromptEdge = source && target && edges.some(
      (edge) => edge.source === sourceNodeId && edge.target === targetNodeId && isTextPromptEdge(source, target, edge.mode),
    )
    if (hasPromptEdge) {
      const added = before.edges !== edges
      return { added, usable: true }
    }
    if (target) {
      const slots = resolveReferenceSlots(target, nodes, edges)
      const landed = slots.some((s) => s.fills.some((f) => f.origin.type === 'edge' && f.origin.sourceNodeId === sourceNodeId)) ||
        pinnedDiagramEdge(sourceNodeId,target,nodes,edges)
      const hasEdge = edges.some((e) => e.source === sourceNodeId && e.target === targetNodeId)
      // 无档案/非生成容器（文本、画板）没有模型参考槽，连接本身就是有效的结构或编辑交接；
      // 只有目标确实声明了槽、但新边没落进去时，才属于“槽已满”。
      if (hasEdge && slots.length > 0 && !landed) {
        const maxOfSlots = slots.reduce((m, s) => Math.max(m, s.max), 0)
        if (notify) {
          showInfoToast(
            maxOfSlots > 0
              ? i18n.t('connection.slotsFull', { max: maxOfSlots })
              : i18n.t('connection.referenceFull'),
          )
        }
        return { added: before.edges !== edges, usable: false }
      }
    }
  }
  const after = useGenerationCanvasStore.getState()
  return { added: before.edges !== after.edges, usable: verdict.ok }
}

export function completeNodeConnection(connectedNodeId: string): void {
  const before = useGenerationCanvasStore.getState()
  if (!before.pendingConnectionSourceId) return
  const side = before.pendingConnectionSourceSide
  const selectedSources = before.selectedNodeIds.length > 1 && before.selectedNodeIds.includes(before.pendingConnectionSourceId)
    ? [...new Set(before.selectedNodeIds)] : []
  if (selectedSources.includes(connectedNodeId)) { before.cancelConnection(); return }

  if (selectedSources.length <= 1) {
    completeSingleNodeConnection(connectedNodeId)
    return
  }

  // A text-only current mode has no reference choice to preserve. Pick once for
  // the complete batch, rather than promoting to single-image on the first item.
  if (side === 'right') {
    const target = before.nodes.find(node => node.id === connectedNodeId)
    const archetype = target ? archetypeForNode(target) : null
    if (target && archetype && currentArchetypeMode(archetype, target.meta).slots.length === 0) {
      let planned = before.edges
      for (const id of selectedSources) {
        const source = before.nodes.find(node => node.id === id)
        if (source && isManualConnectionPairSupported(source, target)) planned = connectNodes(planned, id, target.id, selectConnectionEdgeMode(source, target, planned.filter(edge => edge.target === target.id)))
      }
      const modeId = resolveModeForConnectedReferences(target, before.nodes, planned)
      if (modeId) before.updateNode(target.id, { meta: applyArchetypeModeSwitch(target.meta || {}, archetype, modeId) })
    }
  }
  before.cancelConnection()
  let connected = 0
  let skipped = 0
  for (const sourceNodeId of selectedSources) {
    const store = useGenerationCanvasStore.getState()
    const from = side === 'left' ? connectedNodeId : sourceNodeId
    const to = side === 'left' ? sourceNodeId : connectedNodeId
    if (store.edges.some(edge => edge.source === from && edge.target === to)) { skipped++; continue }
    store.startConnection(sourceNodeId, side)
    const outcome = completeSingleNodeConnection(connectedNodeId, false)
    if (outcome.added && outcome.usable) connected += 1
    else skipped += 1
  }
  showInfoToast(
    skipped > 0
      ? i18n.t('connection.batchPartial', { connected, skipped })
      : i18n.t('connection.batchConnected', { count: connected }),
  )
}
