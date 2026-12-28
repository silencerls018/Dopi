import React from 'react'
import type { ModelOption } from '../../../config/models'
import i18n from '../../../i18n'
import { showInfoToast } from '../../../utils/showInfoToast'
import { showUndoToast } from '../../../utils/showUndoToast'
import { findModelOptionByIdentifier } from '../adapters/modelOptionsAdapter'
import { getGenerationNodeExecutionKind } from '../model/generationNodeKinds'
import { buildNodeModelChange } from '../nodes/buildNodeModelChangePatch'
import { videoAdjustmentMessage } from '../nodes/videoAdjustmentMessage'
import { rememberNodeGenerationChoice } from '../nodes/nodeGenerationMemory'
import { buildDependencyWaves } from '../runner/dependencyWaves'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { confirmAndRunPlan } from './batchPlanPreview'
import {
  eligibleGenerationNodeIds,
  groupGenerationNodesByExecutionKind,
} from './canvasProductionScope'

export function useCanvasProductionActions(params: {
  activeCategoryId: string
  selectedNodeIds: readonly string[]
}) {
  const { activeCategoryId, selectedNodeIds } = params
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const edges = useGenerationCanvasStore((state) => state.edges)
  const updateNodes = useGenerationCanvasStore((state) => state.updateNodes)
  const undo = useGenerationCanvasStore((state) => state.undo)
  const selectedSet = React.useMemo(() => new Set(selectedNodeIds), [selectedNodeIds])
  const selectedNodes = React.useMemo(
    () => nodes.filter((node) => selectedSet.has(node.id)),
    [nodes, selectedSet],
  )
  const eligibleIds = React.useMemo(
    () => eligibleGenerationNodeIds(
      nodes,
      selectedNodeIds.length > 0 ? { nodeIds: selectedNodeIds } : { categoryId: activeCategoryId },
    ),
    [activeCategoryId, nodes, selectedNodeIds],
  )
  const executionGroups = React.useMemo(
    () => groupGenerationNodesByExecutionKind(selectedNodes.filter((node) => !node.locked)),
    [selectedNodes],
  )
  const eligibleCount = React.useMemo(() => {
    if (!selectedNodes.some(node => node.meta?.shotBlockingPending) && selectedNodeIds.length) return eligibleIds.length
    if (!nodes.some(node => node.meta?.shotBlockingPending)) return eligibleIds.length
    const plan = buildDependencyWaves(eligibleIds,{nodes,edges})
    return plan.waves.flat().length + plan.blocked.length
  }, [nodes,edges,eligibleIds,selectedNodes,selectedNodeIds.length])

  const generate = React.useCallback(() => {
    if (eligibleIds.length === 0) return
    const state = useGenerationCanvasStore.getState()
    void confirmAndRunPlan(
      buildDependencyWaves(eligibleIds, { nodes: state.nodes, edges: state.edges }),
    )
  }, [eligibleIds])

  const applyModel = React.useCallback((input: {
    executionKind: string
    value: string
    vendor?: string
    modelOptions: readonly ModelOption[]
  }) => {
    const state = useGenerationCanvasStore.getState()
    const selectedIds = new Set(selectedNodeIds)
    const targets = state.nodes.filter((node) =>
      selectedIds.has(node.id)
      && !node.locked
      && getGenerationNodeExecutionKind(node.kind) === input.executionKind)
    if (targets.length === 0) {
      showInfoToast(i18n.t('generationCommon.production.lockedModelChange'))
      return
    }
    const changes = targets.map(node => buildNodeModelChange({
      node, nodes: state.nodes, edges: state.edges, modelOptions: input.modelOptions,
      value: input.value, vendor: input.vendor,
    }))
    updateNodes(changes.map(({ meta }, index) => ({ nodeId: targets[index].id, patch: { meta } })))
    // 一次统一选型只记一次。选中节点共享同一生成类型，原有参数仍各自保留。
    const selected = useGenerationCanvasStore.getState().nodes.find(node => node.id === targets[0].id)
    if (selected?.meta) rememberNodeGenerationChoice(selected.kind, selected.meta, input.modelOptions)
    const option = findModelOptionByIdentifier(input.modelOptions, input.value, input.vendor)
    const summary = i18n.t('generationCommon.production.modelChanged', {
      count: changes.length, model: option?.label || input.value,
    })
    showUndoToast({
      message: [summary, videoAdjustmentMessage(changes.map(change => change.adjustments))].filter(Boolean).join(' · '),
      onUndo: undo,
    })
  }, [selectedNodeIds, undo, updateNodes])

  return {
    eligibleIds,
    eligibleCount,
    executionGroups,
    generate,
    applyModel,
  }
}
