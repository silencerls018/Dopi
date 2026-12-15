import { isOrdinaryImageEdge } from '../../../../electron/shared/shotBlockingAssetEdges'
import { shotBlockingReferenceRemoval } from '../../../../electron/shared/shotBlockingMentions'
import { shotBlockingUsagesForNode } from '../../../../electron/shared/shotBlockingUsages'
import { removeMention } from '../../assets/promptMentions'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { referencePanelSlot, resolveReferencePanel } from './referenceNumbering'
import { resolveReferenceUrl } from '../runner/referenceUrl'
import { archetypeForNode } from '../agent/referenceEdgeCapability'

/** Remove the displayed file, whether its tile came from an edge, an upload, a pinned chip or a shot endpoint. */
export function removePanelReference(target: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[],
  key: string, url: string): { patch: Partial<GenerationCanvasNode>; edgeIds: string[] } {
  const panel = resolveReferencePanel(target, nodes, edges)
  const row = referencePanelSlot(panel, key)
  if (!row?.urls.includes(url)) return { patch: {}, edgeIds: [] }
  const edgeIds = new Set<string>()
  for (const fill of row.slot.fills) {
    const origin = fill.origin
    if (fill.url !== url || origin.type !== 'edge') continue
    for (const edge of edges) {
      if (edge.source === origin.sourceNodeId && edge.target === target.id && edge.mode === origin.semantic) edgeIds.add(edge.id)
    }
  }
  const imageSlot = row.slot.slotKind === 'image_ref'
  const shot = imageSlot && target.kind === 'video' ? shotBlockingReferenceRemoval(target, nodes, url) : undefined
  if (imageSlot && target.kind === 'video') {
    const usages = shotBlockingUsagesForNode(target.id, nodes, edges)
    const sources = new Set(usages.filter(usage => usage.fileUrl === url).map(usage => usage.imageId))
    for (const usage of usages) if (usage.fileUrl !== url) sources.delete(usage.imageId)
    for (const edge of edges) {
      if (edge.target === target.id && sources.has(edge.source) && isOrdinaryImageEdge(edge)) edgeIds.add(edge.id)
    }
  }
  const patch: Partial<GenerationCanvasNode> = {}
  const prompt = removeMention(shot?.prompt ?? target.prompt ?? '', url)
  if (prompt !== (target.prompt ?? '')) patch.prompt = prompt
  const meta: Record<string,unknown> = { ...(shot?.meta ?? target.meta) }
  if (shot) patch.meta = meta
  const automaticVideo = target.kind === 'video' && !!archetypeForNode(target)?.automaticReferenceModeId
  if (automaticVideo) {
    const index = new Map(nodes.map(n => [n.id, n]))
    const refs = target.references?.filter(ref => resolveReferenceUrl(index, ref) !== url)
    if (refs && refs.length !== target.references?.length) patch.references = refs
    if (imageSlot) for (const field of ['firstFrameUrl', 'first_frame_url', 'firstFrameRef', 'firstFrameReference', 'referenceImageUrl']) {
      if (resolveReferenceUrl(index, meta[field]) !== url) continue
      delete meta[field]
      patch.meta = meta
    }
  }
  for (const field of imageSlot || automaticVideo ? [key, 'referenceImages', 'upstreamResultUrls'] : [key]) {
    if (automaticVideo && meta[field] === url) {
      delete meta[field]
      patch.meta = meta
    }
    if (Array.isArray(meta[field]) && meta[field].includes(url)) {
      meta[field] = meta[field].filter(value => value !== url)
      patch.meta = meta
    }
  }
  if (!automaticVideo && imageSlot && target.references?.includes(url)) patch.references = target.references.filter(ref => ref !== url)
  return { edgeIds: [...edgeIds], patch }
}
