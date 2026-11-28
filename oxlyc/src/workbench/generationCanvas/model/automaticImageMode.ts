import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import { archetypeForNode, referenceAssetKindForNode } from '../agent/referenceEdgeCapability'
import { applyArchetypeModeSwitch, currentArchetypeMode } from '../nodes/controls/archetypeMeta'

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

/** Reconcile only on reference/graph mutations, never on selection, zoom or pan. */
export function reconcileAutomaticImageModes(nodes: GenerationCanvasNode[], edges: GenerationCanvasEdge[]): void {
  const imageSources = new Set(nodes.filter(node => referenceAssetKindForNode(node) === 'image').map(node => node.id))
  const targets = new Set(edges.filter(edge => imageSources.has(edge.source)).map(edge => edge.target))
  for (const node of nodes) {
    if (node.kind !== 'image') continue
    const archetype = archetypeForNode(node)
    if (!archetype) continue
    const text = archetype.modes.find(mode => mode.intent === 'text' && mode.slots.length === 0)
    const edit = archetype.modes.find(mode => mode.slots.some(slot => slot.kind === 'image_ref' || slot.kind === 'first_frame'))
    // Text-only and edit-only models retain their actual capabilities.
    if (!text || !edit) continue
    const meta = node.meta || {}
    const local = (Array.isArray(meta.referenceImageUrls) && meta.referenceImageUrls.some(Boolean)) || Boolean(meta.firstFrameUrl)
    const next = targets.has(node.id) || local ? edit : text
    if (currentArchetypeMode(archetype, meta)?.id !== next.id) node.meta = applyArchetypeModeSwitch(meta, archetype, next.id)
  }
}
