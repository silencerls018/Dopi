import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveReferencePanel } from './referenceNumbering'

type Thumbnail = { url: string | null; mentionUrl?: string; kind: 'image' | 'video' | 'audio'; label: string }
const EMPTY_EDGES: GenerationCanvasEdge[] = []
const nodeIndexes = new WeakMap<GenerationCanvasNode[], Map<string, GenerationCanvasNode>>()
const edgeIndexes = new WeakMap<GenerationCanvasEdge[], Map<string, GenerationCanvasEdge[]>>()
const presentations = new WeakMap<GenerationCanvasNode, { incoming: GenerationCanvasEdge[]; sources: (GenerationCanvasNode | undefined)[]; shotNodes?: GenerationCanvasNode[]; thumbnails: Thumbnail[] }>()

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
  // An assigned endpoint can point at a different shot's historical image, outside the directly connected nodes.
  const shotNodes = node.kind === 'video' && (node.prompt?.includes('@[asset:') || incoming.some(edge => edge.viaPromptReference)) ? nodes : undefined
  const previous = presentations.get(node)
  if (previous?.incoming === incoming && previous.shotNodes === shotNodes && incoming.every((edge, index) => byId.get(edge.source) === previous.sources[index])) return previous.thumbnails
  const sources = incoming.map(edge => byId.get(edge.source))
  const sourceNodes = sources.filter((source): source is GenerationCanvasNode => Boolean(source))
  const { slots } = resolveReferencePanel(node, shotNodes ?? sourceNodes, incoming)
  const thumbnails: Thumbnail[] = slots.flatMap(({ slot, kind, urls, pending }) => {
    if (!kind) return []
    const filled = slot.fills.flatMap(fill => fill.url ? [fill.url] : [])
    const ordered = filled.length === urls.length && filled.every((url, i) => url === urls[i])
      ? slot.fills.map(fill => fill.url) : [...urls, ...Array<null>(pending).fill(null)]
    return ordered.map(url => ({ url, kind, label: slot.label }))
  })
  // Models without an archetype still retain their ordinary connected references.
  if (!slots.length) for (const source of sourceNodes) {
    const result = source.result
    if (result && (result.type === 'image' || result.type === 'video' || result.type === 'audio')) thumbnails.push({ url: result.thumbnailUrl || result.url || null, mentionUrl: result.url, kind: result.type, label: source.title || '' })
  }
  const same = previous?.thumbnails.length === thumbnails.length && thumbnails.every((item, i) => {
    const old = previous.thumbnails[i]
    return old.kind === item.kind && old.url === item.url && old.mentionUrl === item.mentionUrl && old.label === item.label
  })
  const result = same ? previous.thumbnails : thumbnails
  presentations.set(node, { incoming, sources, shotNodes, thumbnails: result })
  return result
}
