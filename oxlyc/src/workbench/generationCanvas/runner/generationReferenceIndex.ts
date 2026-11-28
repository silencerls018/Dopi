import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { sortEdgesByOrder } from '../model/graphOps'
import { asUrl, findNodeResultUrl } from './referenceUrl'

type NodeIndex = {
  nodesById: Map<string, GenerationCanvasNode>
  assetKindByUrl: Map<string, 'image' | 'video' | 'audio'>
  firstNodeByResultUrl: Map<string, GenerationCanvasNode>
}

// Store arrays are immutable (Immer). Weak keys share one scan across all cards
// without retaining closed projects. Mutable import/tool inputs are never cached.
const nodeIndexes = new WeakMap<GenerationCanvasNode[], NodeIndex>()
const edgeIndexes = new WeakMap<GenerationCanvasEdge[], Map<string, GenerationCanvasEdge[]>>()
const EMPTY_EDGES: readonly GenerationCanvasEdge[] = []

export function getGenerationReferenceNodeIndex(nodes: GenerationCanvasNode[]): NodeIndex {
  const cached = Object.isFrozen(nodes) ? nodeIndexes.get(nodes) : undefined
  if (cached) return cached
  const nodesById = new Map(nodes.map((node) => [node.id, node]))
  const assetKindByUrl = new Map<string, 'image' | 'video' | 'audio'>()
  const firstNodeByResultUrl = new Map<string, GenerationCanvasNode>()
  for (const node of nodes) {
    const resultType = node.result?.type
    const kind = resultType === 'video' || (!resultType && node.kind === 'video') ? 'video'
      : resultType === 'audio' || (!resultType && node.kind === 'audio') ? 'audio' : 'image'
    for (const value of [node.result?.url, ...(node.history || []).map((result) => result.url)]) {
      const url = asUrl(value)
      if (url && !assetKindByUrl.has(url)) assetKindByUrl.set(url, kind)
    }
    const url = findNodeResultUrl(nodesById, node.id)
    if (url && !firstNodeByResultUrl.has(url)) firstNodeByResultUrl.set(url, node)
  }
  const index = { nodesById, assetKindByUrl, firstNodeByResultUrl }
  if (Object.isFrozen(nodes)) nodeIndexes.set(nodes, index)
  return index
}

export function getOrderedGenerationInputEdges(edges: GenerationCanvasEdge[], nodeId: string): readonly GenerationCanvasEdge[] {
  let index = Object.isFrozen(edges) ? edgeIndexes.get(edges) : undefined
  if (!index) {
    index = new Map()
    for (const edge of edges) {
      const incoming = index.get(edge.target)
      if (incoming) incoming.push(edge)
      else index.set(edge.target, [edge])
    }
    for (const [target, incoming] of index) index.set(target, sortEdgesByOrder(incoming))
    if (Object.isFrozen(edges)) edgeIndexes.set(edges, index)
  }
  return index.get(nodeId) || EMPTY_EDGES
}
