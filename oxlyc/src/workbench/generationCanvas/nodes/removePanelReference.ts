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
  // Chips and bindings are keyed by file, not slot. The same file may still be the other frame.
  const shared = panel.slots.some(other => other !== row && other.urls.includes(url))
  const before = shot?.prompt ?? target.prompt ?? ''
  const prompt = shared ? before : removeMention(before, url)
  if (prompt !== (target.prompt ?? '')) patch.prompt = prompt
  const meta: Record<string,unknown> = { ...(shot?.meta ?? target.meta) }
  if (shot) patch.meta = meta
  if (!shared) {
    for (const [field, property] of [['magicReferenceBindings', 'url'], ['videoAssetBindings', 'imageUrl']] as const) {
      const bindings = meta[field]
      if (!Array.isArray(bindings)) continue
      const kept = bindings.filter(binding => binding?.[property] !== url)
      if (kept.length === bindings.length) continue
      meta[field] = kept
      patch.meta = meta
    }
  }
  // Clear old single-frame aliases too, or the submission resolver falls back to them after ×.
  const frame = row.slot.slotKind
  if (frame === 'first_frame' || frame === 'last_frame') {
    const prefix = frame === 'first_frame' ? 'firstFrame' : 'lastFrame'
    for (const field of [key, key + '_nodeRef', frame + '_url', prefix + 'Ref', prefix + 'Reference']) {
      if (!(field in meta)) continue
      delete meta[field]
      patch.meta = meta
    }
  }
  const automatic = !!archetypeForNode(target)?.automaticReferenceModeId
  if (automatic) {
    const index = new Map(nodes.map(n => [n.id, n]))
    const refs = target.references?.filter(ref => resolveReferenceUrl(index, ref) !== url)
    if (refs && refs.length !== target.references?.length) patch.references = refs
    if (imageSlot) for (const field of ['firstFrameUrl', 'first_frame_url', 'firstFrameRef', 'firstFrameReference',
      'referenceImageUrl', 'referenceImageRef', 'image_url', 'imageUrl', 'image']) {
      if (resolveReferenceUrl(index, meta[field]) !== url) continue
      delete meta[field]
      patch.meta = meta
    }
  }
  for (const field of imageSlot || automatic ? [key, 'referenceImages', 'upstreamResultUrls'] : [key]) {
    if ((automatic || field === key) && meta[field] === url) {
      delete meta[field]
      patch.meta = meta
    }
    if (Array.isArray(meta[field]) && meta[field].includes(url)) {
      meta[field] = meta[field].filter(value => value !== url)
      patch.meta = meta
    }
  }
  if (!automatic && imageSlot && target.references?.includes(url)) patch.references = target.references.filter(ref => ref !== url)
  return { edgeIds: [...edgeIds], patch }
}
