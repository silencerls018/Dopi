import { isCanvasEdgeMode } from '../../../electron/shared/canvasEdgeOrder'
import type { ConnectionSpec } from '../../../electron/capabilityCore/canvasGraph'
import { isManualConnectionPairSupported, validateReferenceEdge } from '../generationCanvas/agent/referenceEdgeCapability'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { isGenerationNodeKind } from '../generationCanvas/model/generationNodeKinds'

/** Stateless for both foreground and background canvases. No store reads or writes. */
export function checkCanvasConnections(data: Record<string, unknown>): (string | null)[] {
  if (!Array.isArray(data.nodes) || !Array.isArray(data.connections)) throw new Error('缺少连线或端点信息。')
  const nodes = new Map((data.nodes as GenerationCanvasNode[]).map(node => [node.id, node]))
  return (data.connections as ConnectionSpec[]).map(({ source, target, mode }) => {
    const start = nodes.get(source), end = nodes.get(target)
    if (!start || !end) return '端点节点不存在'
    if (mode !== undefined && !isCanvasEdgeMode(mode)) return '连线类型无效，请核对 mode'
    if (!isGenerationNodeKind(start.kind) || !isGenerationNodeKind(end.kind)) return '端点节点类型无法识别'
    if (!isManualConnectionPairSupported(start, end)) return '不支持这两个节点之间的连线方向或素材类型'
    const result = validateReferenceEdge(start, end, mode)
    if (result.ok) return null
    return result.reason === 'source_not_referenceable' ? '起点无法提供这类参考素材' : '目标模型不支持这种参考连线'
  })
}
