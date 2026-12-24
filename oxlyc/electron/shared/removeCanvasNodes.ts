import { magicBindings, nodeMedia, restoreMagicReferenceNames, type LostReference, type ReferenceNode } from './magicReferenceBindings'

function lostSource(source: ReferenceNode, kind: unknown): LostReference {
  return { name: source.title, removedNodeId: source.id,
    mirrorOf: typeof source.meta?.classificationMirrorOf === 'string' ? source.meta.classificationMirrorOf : undefined,
    removedKind: kind === 'image' || kind === 'video' || kind === 'audio' ? kind : undefined }
}

/** Dropping the last edge to a file restores the editable name. Other live
 * sources of the very same file continue to own their references. */
export function removeCanvasNodes<N extends ReferenceNode, E extends { source: string; target: string }>(
  nodes: N[],
  edges: E[],
  nodeIds: string[],
  canvasId?: string,
): { nodes: N[]; edges: E[] } {
  const idSet = new Set(nodeIds)
  const remaining = nodes.filter(node => !idSet.has(node.id))
  const keptEdges = edges.filter(edge => !idSet.has(edge.source) && !idSet.has(edge.target))
  const byId = new Map(nodes.map(node => [node.id, node]))
  const keptUrls = new Map<string, Set<string>>()
  for (const edge of keptEdges) {
    const url = nodeMedia(byId.get(edge.source))?.url
    if (!url) continue
    const urls = keptUrls.get(edge.target) ?? new Set<string>()
    urls.add(url)
    keptUrls.set(edge.target, urls)
  }
  const lostByTarget = new Map<string, Map<string, LostReference>>()
  for (const edge of edges) {
    if (!idSet.has(edge.source) || idSet.has(edge.target)) continue
    const source = byId.get(edge.source)
    const media = nodeMedia(source)
    const url = media?.url
    if (!url || !source || keptUrls.get(edge.target)?.has(url)) continue
    const lost = lostByTarget.get(edge.target) ?? new Map<string, LostReference>()
    lost.set(url, lostSource(source, media.type))
    lostByTarget.set(edge.target, lost)
  }
  function restore(node: N) {
    const lost = lostByTarget.get(node.id)
    // Explicitly owned chips may share one file with another canvas or a
    // manual upload. Restore just those occurrences, even on a legacy graph
    // whose wire is already missing. Keep URL fallback for unbound old files.
    if (canvasId) for (const binding of magicBindings(node)) {
      if (!binding.canvasId || !binding.nodeId) continue
      lost?.delete(binding.url)
      if (binding.canvasId !== canvasId || !idSet.has(binding.nodeId) || keptUrls.get(node.id)?.has(binding.url)) continue
      const source = byId.get(binding.nodeId)
      if (!source) continue
      const owner = { ...lostSource(source, nodeMedia(source)?.type), removedCanvasId: canvasId }
      node = restoreMagicReferenceNames(node, new Map([[binding.url, owner]]), remaining, canvasId)
    }
    return lost?.size ? restoreMagicReferenceNames(node, lost, remaining) : node
  }
  return {
    nodes: remaining.map(restore),
    edges: keptEdges,
  }
}
