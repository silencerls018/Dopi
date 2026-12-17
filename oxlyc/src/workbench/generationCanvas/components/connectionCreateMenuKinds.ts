import type { CanvasGenerationDefaults, GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import { categoryAllowsCreation } from '../model/categoryCreationPolicy'
import {
  archetypeForNode,
  isManualConnectionPairSupported,
  referenceAssetKindForNode,
  selectConnectionEdgeMode,
  validateReferenceEdge,
} from '../agent/referenceEdgeCapability'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'
import { mediaResultRatio, sourceMediaAspectRatio } from '../nodes/aspectRatio'
import { applyArchetypeModeSwitch, initialImageInputMode } from '../nodes/controls/archetypeMeta'

/**
 * 空白处派生菜单只列可手动创建、且按当前连线方向确实能接上的节点。
 * 顺序是交互优先级，不是第二份能力表；能不能连仍由连接总闸判断。
 */
const CONNECTION_CREATE_CANDIDATES: readonly GenerationNodeKind[] = [
  'video',
  'image',
  'whiteboard',
  'text',
  'audio',
]

/** An output wire creates a media generator, even on a board whose blank items are asset cards. */
export function connectedMediaInput(
  anchor: GenerationCanvasNode, side: ConnectionAnchorSide, kind: GenerationNodeKind, defaults: CanvasGenerationDefaults,
) {
  if (side !== 'right' || (kind !== 'image' && kind !== 'video') || referenceAssetKindForNode(anchor) !== 'image') return {}
  const ratio = anchor.result?.url ? mediaResultRatio(anchor) : sourceMediaAspectRatio(anchor)
  // Check the actual saved model before inserting a node. The menu only knows the kind.
  const preset = defaults[kind]
  const target = { ...createGenerationNode({ id: 'connection-target', kind }), meta: preset }
  const archetype = archetypeForNode(target)
  if (archetype) {
    const mode = initialImageInputMode(archetype, preset)
    if (!mode) return null
    target.meta = applyArchetypeModeSwitch(preset ?? {}, archetype, mode.id)
    if (!validateReferenceEdge(anchor, target, selectConnectionEdgeMode(anchor, target, [])).ok) return null
  }
  return {
    renderKind: 'shot-frame' as const,
    meta: {
      ...(target.meta?.archetype ? { archetype: target.meta.archetype } : {}),
      linkedImageAspectRatio: ratio ?? 'pending',
      aspect_ratio_user_set: false,
      pendingAspectRatio: undefined,
    },
  }
}

export function availableConnectionCreateKinds(
  anchorNode: GenerationCanvasNode,
  anchorSide: ConnectionAnchorSide,
  edges: readonly GenerationCanvasEdge[],
): GenerationNodeKind[] {
  // 分类限制的是空白创建。图片输出还可以在原画布上直接派生视频。
  const imageOutput = anchorSide === 'right' && referenceAssetKindForNode(anchorNode) === 'image'
    && categoryAllowsCreation(anchorNode.categoryId, 'image')
  return CONNECTION_CREATE_CANDIDATES.filter((kind) => {
    if (!categoryAllowsCreation(anchorNode.categoryId, kind) && !(imageOutput && kind === 'video')) return false
    const candidate = createGenerationNode({
      id: `connection-create-candidate-${kind}`,
      kind,
      x: 0,
      y: 0,
    })
    const source = anchorSide === 'right' ? anchorNode : candidate
    const target = anchorSide === 'right' ? candidate : anchorNode
    if (!isManualConnectionPairSupported(source, target)) return false
    const mode = selectConnectionEdgeMode(
      source,
      target,
      edges.filter((edge) => edge.target === target.id),
    )
    return validateReferenceEdge(source, target, mode).ok
  })
}
