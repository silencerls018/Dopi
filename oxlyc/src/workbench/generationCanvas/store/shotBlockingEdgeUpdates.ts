import { videoAssetReferenceRange } from '../../../../electron/shared/assetReferenceName'
import { materializeShotBlockingEdges } from '../../../../electron/shared/shotBlockingAssetEdges'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'

export type CanvasEdgeUpdate = { type: string; payload: Record<string, unknown> }

function referenceTokens(prompt: string): string {
  if (!prompt.includes('@[asset:')) return ''
  const range = videoAssetReferenceRange(prompt)
  return range ? (prompt.slice(range.start, range.end).match(/@\[asset:[^\]\r\n]+\]/gu) ?? []).join('\n') : ''
}

export function changedShotPromptReferences(node: GenerationCanvasNode, patch: Partial<GenerationCanvasNode>): boolean {
  if (node.kind !== 'video') return false
  if (patch.meta && patch.meta.shotBlockingRemovedReferenceUrls !== node.meta?.shotBlockingRemovedReferenceUrls) return true
  return typeof patch.prompt === 'string' && node.prompt !== patch.prompt &&
    referenceTokens(node.prompt ?? '') !== referenceTokens(patch.prompt)
}

/** Apply to the document and journal in the same transaction as the originating edit. */
export function updateShotBlockingAssetEdges(
  nodes: GenerationCanvasNode[],
  edges: GenerationCanvasEdge[],
  targets?: ReadonlySet<string>,
): CanvasEdgeUpdate[] {
  const next = materializeShotBlockingEdges(nodes, edges, targets)
  const events: CanvasEdgeUpdate[] = []
  if (next.nodes !== nodes)
    next.nodes.forEach((node, i) => {
      if (node === nodes[i]) return
      nodes[i].meta = node.meta
      // Journal events leave the Immer producer. Capture plain metadata before its draft is revoked.
      events.push({
        type: 'canvas.node.updated',
        payload: { nodeId: node.id, patch: { meta: JSON.parse(JSON.stringify(node.meta)) } },
      })
    })
  if (next.edges !== edges) {
    const remaining = new Set(next.edges.map((e) => e.id)),
      existing = new Set(edges.map((e) => e.id))
    for (let i = edges.length - 1; i >= 0; i--) {
      if (remaining.has(edges[i].id)) continue
      const edge = { ...edges[i] }
      edges.splice(i, 1)
      events.push({ type: 'canvas.edge.removed', payload: { edge } })
    }
    for (const edge of next.edges)
      if (!existing.has(edge.id)) {
        edges.push(edge)
        events.push({ type: 'canvas.edge.added', payload: { edge } })
      }
  }
  return events
}
