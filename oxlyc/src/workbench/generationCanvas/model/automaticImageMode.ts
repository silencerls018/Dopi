import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { videoPromptReferenceMedia } from '../../../../electron/shared/drama/videoCardSubmission'
import { archetypeForNode, referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { applyArchetypeModeSwitch, automaticReferenceMode, currentArchetypeMode } from '../nodes/controls/archetypeMeta'

/** Record derived mode changes in the same gesture as the graph mutation.
 * Replay must use the committed metadata rather than rerunning today's model
 * rules against a historical project. */
export function automaticImageModeChangeEvents(before: readonly GenerationCanvasNode[], after: readonly GenerationCanvasNode[]) {
  if (before === after) return []
  const previous = new Map(before.map(node => [node.id, node]))
  return after.flatMap(node => {
    const old = previous.get(node.id)
    if (!old || old.meta === node.meta) return []
    const oldMode = (old.meta?.archetype as { modeId?: unknown } | undefined)?.modeId
    const newMode = (node.meta?.archetype as { modeId?: unknown } | undefined)?.modeId
    return oldMode === newMode ? [] : [{
      type: 'canvas.node.updated' as const,
      payload: { nodeId: node.id, patch: { meta: node.meta } },
    }]
  })
}

function hasUpload(value: unknown) {
  return Array.isArray(value) ? value.some(Boolean) : typeof value === 'string' && !!value.trim()
}

/** Reconcile only on reference/graph mutations, never on selection, zoom or pan. */
export function reconcileAutomaticImageModes(nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]): void {
  const sources = new Map(nodes.map(node => [node.id, referenceAssetKindForNode(node)]))
  const targets = new Set<string>(), mediaTargets = new Set<string>()
  for (const edge of edges) {
    const source = sources.get(edge.source)
    if (source === 'image') targets.add(edge.target)
    if (source === 'video' || source === 'audio') mediaTargets.add(edge.target)
  }
  for (const node of nodes) {
    if (node.kind !== 'image' && node.kind !== 'video') continue
    const archetype = archetypeForNode(node)
    if (!archetype || (node.kind === 'video' && !archetype.automaticReferenceModeId)) continue
    const text = archetype.modes.find(mode => mode.intent === 'text' && mode.slots.length === 0)
    const edit = automaticReferenceMode(archetype) ?? (node.kind === 'image'
      ? archetype.modes.find(mode => mode.slots.some(slot => slot.kind === 'image_ref' || slot.kind === 'first_frame'))
      : undefined)
    // Text-only and edit-only models retain their actual capabilities.
    if (!text || !edit) continue
    const meta = node.meta || {}
    const local = (Array.isArray(meta.referenceImageUrls) && meta.referenceImageUrls.some(Boolean)) || Boolean(meta.firstFrameUrl)
      || (archetype.automaticReferenceModeId && (node.references?.length ||
        [meta.referenceImageUrl, meta.referenceImages, meta.upstreamResultUrls].some(hasUpload)))
      || (node.kind === 'video' && (mediaTargets.has(node.id) || meta.first_frame_url || meta.firstFrameRef ||
        meta.firstFrameReference || (node.prompt?.includes('@[asset:') && videoPromptReferenceMedia(node.prompt).length) ||
        [meta.referenceVideoUrls, meta.referenceAudioUrls].some(hasUpload)))
    const next = targets.has(node.id) || local ? edit : text
    if (currentArchetypeMode(archetype, meta)?.id !== next.id) node.meta = applyArchetypeModeSwitch(meta, archetype, next.id)
  }
}
