import type { GenerationCanvasEdge, GenerationCanvasNode, GenerationNodeKind } from '../model/generationCanvasTypes'
import { createGenerationNode } from '../model/graphOps'
import {
  isManualConnectionPairSupported,
  selectConnectionEdgeMode,
  validateReferenceEdge,
} from '../agent/referenceEdgeCapability'
import type { ConnectionAnchorSide } from '../store/canvasStoreTypes'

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

export function availableConnectionCreateKinds(
  anchorNode: GenerationCanvasNode,
  anchorSide: ConnectionAnchorSide,
  edges: readonly GenerationCanvasEdge[],
): GenerationNodeKind[] {
  return CONNECTION_CREATE_CANDIDATES.filter((kind) => {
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
