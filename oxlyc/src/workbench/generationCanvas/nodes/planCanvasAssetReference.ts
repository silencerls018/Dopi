import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import {
  selectConnectionEdgeMode,
  validateReferenceEdge,
  type EdgeSkipReason,
} from '../agent/referenceEdgeCapability'
import { referenceSlotStorage } from './controls/archetypeMeta'
import { resolveReferenceSlots } from '../runner/referenceSlots'

export type CanvasAssetReferencePlan =
  | {
      ok: true
      mode: GenerationCanvasEdge['mode']
      existingEdgeId?: string
      alreadyInSlot: boolean
    }
  | { ok: false; reason: EdgeSkipReason | 'self_reference' | 'slot_missing' | 'slot_full' }

/**
 * “参考槽 + → 画布素材”必须落成真实边，而不是把画布 URL 伪装成一次上传。
 * 这个纯规划器把跨分类和同分类视为同一种项目图关系；categoryId 只负责显示分屏，不参与能力判断。
 */
export function planCanvasAssetReference(params: {
  sourceNodeId: string
  targetNodeId: string
  slotMetaKey: string
  slotMax: number
  nodes: readonly GenerationCanvasNode[]
  edges: readonly GenerationCanvasEdge[]
}): CanvasAssetReferencePlan {
  const { sourceNodeId, targetNodeId, slotMetaKey, slotMax, nodes, edges } = params
  if (sourceNodeId === targetNodeId) return { ok: false, reason: 'self_reference' }

  const source = nodes.find((candidate) => candidate.id === sourceNodeId)
  const target = nodes.find((candidate) => candidate.id === targetNodeId)
  if (!source || !target) return { ok: false, reason: 'dangling' }

  const slot = resolveReferenceSlots(target, nodes as GenerationCanvasNode[], edges as GenerationCanvasEdge[]).find(
    (candidate) => referenceSlotStorage({ kind: candidate.slotKind })?.metaKey === slotMetaKey,
  )
  if (!slot) return { ok: false, reason: 'slot_missing' }

  const existingEdge = edges.find((edge) => edge.source === sourceNodeId && edge.target === targetNodeId)
  const alreadyInSlot = slot.fills.some(
    (fill) => fill.origin.type === 'edge' && fill.origin.sourceNodeId === sourceNodeId,
  )
  const effectiveMax = Math.max(0, Math.min(slot.max, slotMax))
  if (!alreadyInSlot && slot.fills.length >= effectiveMax) return { ok: false, reason: 'slot_full' }

  const mode = selectConnectionEdgeMode(
    source,
    target,
    edges.filter((edge) => edge.target === targetNodeId),
  )
  const verdict = validateReferenceEdge(source, target, mode)
  if (!verdict.ok) return verdict

  return {
    ok: true,
    mode,
    ...(existingEdge ? { existingEdgeId: existingEdge.id } : {}),
    alreadyInSlot,
  }
}
