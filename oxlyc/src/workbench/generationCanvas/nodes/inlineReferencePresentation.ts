import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveReferenceSlots } from '../runner/referenceSlots'

type Thumbnail = { url: string | null; mentionUrl?: string; kind: 'image' | 'video' | 'audio'; label: string }
const EMPTY_EDGES: GenerationCanvasEdge[] = []
const nodeIndexes = new WeakMap<GenerationCanvasNode[], Map<string, GenerationCanvasNode>>()
const edgeIndexes = new WeakMap<GenerationCanvasEdge[], Map<string, GenerationCanvasEdge[]>>()
const presentations = new WeakMap<GenerationCanvasNode, { incoming: GenerationCanvasEdge[]; sources: (GenerationCanvasNode | undefined)[]; thumbnails: Thumbnail[] }>()

/** Share graph indexes, then resolve only this node's inputs. Unrelated progress
 * updates reuse the same thumbnail array and do not repaint inactive editors. */
export function inlineReferencePresentation(node: GenerationCanvasNode, nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]): Thumbnail[] {
  let byId = nodeIndexes.get(nodes)
  if (!byId) { byId = new Map(nodes.map(item => [item.id, item])); nodeIndexes.set(nodes, byId) }
  let byTarget = edgeIndexes.get(edges)
  if (!byTarget) {
    byTarget = new Map()
    for (const edge of edges) {
      const bucket = byTarget.get(edge.target)
      if (bucket) bucket.push(edge)
      else byTarget.set(edge.target, [edge])
    }
    edgeIndexes.set(edges, byTarget)
  }
  const incoming = byTarget.get(node.id) || EMPTY_EDGES
  const previous = presentations.get(node)
  if (previous?.incoming === incoming && incoming.every((edge, index) => byId.get(edge.source) === previous.sources[index])) return previous.thumbnails
  const sources = incoming.map(edge => byId.get(edge.source))
  const sourceNodes = sources.filter((source): source is GenerationCanvasNode => Boolean(source))
  const slots = resolveReferenceSlots(node, sourceNodes, incoming)
  const thumbnails: Thumbnail[] = slots.flatMap(slot => slot.fills.map(fill => ({
    url: fill.url,
    // A first-frame slot accepts video for frame extraction, but its output is an image.
    // Never infer the current media type from the slot's accepted-input union.
    kind: slot.slotKind === 'video_ref' || slot.slotKind === 'source_video' ? 'video' as const : slot.slotKind === 'audio_ref' ? 'audio' as const : 'image' as const,
    label: slot.label,
  })))
  // Models without an archetype still retain their ordinary connected references.
  if (!slots.length) for (const source of sourceNodes) {
    const result = source.result
    if (result && (result.type === 'image' || result.type === 'video' || result.type === 'audio')) thumbnails.push({ url: result.thumbnailUrl || result.url || null, mentionUrl: result.url, kind: result.type, label: source.title || '' })
  }
  presentations.set(node, { incoming, sources, thumbnails })
  return thumbnails
}
