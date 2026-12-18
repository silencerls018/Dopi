import { encodeMention } from '../../assets/promptMentions'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { magicBindings, releaseDeletedVideoBindings, restoreMagicReferenceNames, type LostReference } from '../model/magicReferenceBindings'
import { referenceSlotStorage } from './controls/archetypeMeta'
import { shotDiagramSources } from './shotDiagramSources'

const uploadKeys = (['audio_ref', 'image_ref', 'video_ref', 'first_frame', 'last_frame', 'source_video'] as const)
  .map(kind => referenceSlotStorage({ kind })!.metaKey)

export function hasReferenceUpload(target: GenerationCanvasNode, url: string): boolean {
  return uploadKeys.some(key => {
    const value = target.meta?.[key]
    return Array.isArray(value) ? value.includes(url) : value === url
  })
}

export function withoutUpload(target: GenerationCanvasNode, url: string): GenerationCanvasNode {
  const meta = { ...target.meta }
  let changed = false
  for (const key of uploadKeys) {
    const value = meta[key]
    if (Array.isArray(value) && value.includes(url)) {
      meta[key] = value.filter(item => item !== url)
      changed = true
    } else if (value === url) {
      delete meta[key]
      changed = true
    }
  }
  return changed ? { ...target, meta } : target
}

/** A project file can outlive its canvas node. Only the owning canvas establishes
 * whether a saved node reference is still valid. Index each board on first use. */
export function referenceSourceLookup(activeCanvasId: string, nodes: readonly GenerationCanvasNode[],
  canvases: readonly ProjectGenerationCanvasEntry[], diagramUrls?: ReadonlySet<string>) {
  const sources = new Map<string, Map<string, GenerationCanvasNode>>()
  const complete = canvases.some(canvas => canvas.id === activeCanvasId)
  function board(canvasId: string) {
    if (!canvasId || canvasId === 'project-assets') return
    let index = sources.get(canvasId)
    if (!index) {
      const rows = canvasId === activeCanvasId ? nodes : canvases.find(c => c.id === canvasId)?.snapshot.nodes
      if (!rows) return
      index = new Map(rows.map(row => [row.id, row]))
      sources.set(canvasId, index)
    }
    return index
  }
  const get = (owner: { canvasId: string; nodeId: string }) => board(owner.canvasId)?.get(owner.nodeId)
  function clean(target: GenerationCanvasNode) {
    let node = releaseDeletedVideoBindings(target, row => {
      if (!row.canvasId || row.canvasId === 'project-assets') return false
      const owner = board(row.canvasId)
      // A complete, loaded project can also confirm deletion of the entire source canvas.
      return owner ? !owner.has(row.nodeId) : complete
    })
    // A click can arrive before background reconciliation. Project the exact
    // same prompt and slots for matching, applying an edit and background work.
    if (!activeCanvasId || target.kind !== 'video') return node
    const lost = new Map<string, LostReference>()
    for (const binding of magicBindings(node)) {
      const { canvasId, nodeId, url, name } = binding
      if (!canvasId || canvasId === activeCanvasId || canvasId === 'project-assets') continue
      if (!complete && !board(canvasId)) continue
      const source = get(binding)
      if (source?.result?.url === url) continue
      diagramUrls ??= shotDiagramSources(activeCanvasId, nodes, canvases).urls
      if (diagramUrls.has(url)) continue
      const includes = (value: unknown) => Array.isArray(value) && value.includes(url)
      lost.set(url, { name, removedCanvasId: canvasId, removedNodeId: nodeId,
        ...(!source && { removedKind: includes(node.meta?.referenceAudioUrls) ? 'audio' :
          includes(node.meta?.referenceVideoUrls) || node.meta?.sourceVideoUrl === url ? 'video' : 'image' }),
      })
    }
    if (!lost.size) return node
    node = restoreMagicReferenceNames(node, lost, nodes)
    for (const url of lost.keys()) {
      if (!node.prompt?.includes(encodeMention(url)) && !magicBindings(node).some(binding => binding.url === url)) {
        node = withoutUpload(node, url)
      }
    }
    return node
  }
  return { get, clean }
}
