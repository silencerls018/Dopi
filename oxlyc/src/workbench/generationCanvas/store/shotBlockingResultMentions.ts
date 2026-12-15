import { syncShotBlockingMentions } from '../../../../electron/shared/shotBlockingMentions'
import { isBoundShotBlockingImage } from '../../../../electron/shared/shotBlockingLinks'
import { isDeferredShotDrawing } from '../../../../electron/shared/shotBlockingDeferredSync'
import { shotCueWriteBlockReason } from '../../../../electron/shared/shotCueWriteBlockReason'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { updateShotBlockingAssetEdges, type CanvasEdgeUpdate } from './shotBlockingEdgeUpdates'

export type ShotMentionUpdate = CanvasEdgeUpdate

/** Update the prompt and its ordinary image connections in the same result transaction. */
export function updateShotBlockingResultMentions(nodes:GenerationCanvasNode[], edges:GenerationCanvasEdge[], changed:GenerationCanvasNode[]):ShotMentionUpdate[] {
  if (!changed.some(isBoundShotBlockingImage)) {
    const writable = new Set(changed.filter(node => node.kind === 'video' && !shotCueWriteBlockReason(node)).map(node => node.id))
    if (!writable.size || !nodes.some(node => isDeferredShotDrawing(node) && writable.has(String(node.meta?.blockingForVideoNodeId)))) return []
  }
  const synced = syncShotBlockingMentions(nodes)
  const events: ShotMentionUpdate[] = []
  if (synced !== nodes) synced.forEach((node, index) => {
    if (node === nodes[index]) return
    const patch: Partial<GenerationCanvasNode> = {}
    if (node.prompt !== nodes[index].prompt) patch.prompt = node.prompt
    if (node.meta !== nodes[index].meta) patch.meta = JSON.parse(JSON.stringify(node.meta))
    Object.assign(nodes[index], patch)
    events.push({type:'canvas.node.updated', payload:{nodeId:node.id, patch}})
  })
  return [...events, ...updateShotBlockingAssetEdges(nodes, edges)]
}
