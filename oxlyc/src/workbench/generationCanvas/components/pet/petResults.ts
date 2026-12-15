import type { GenerationCanvasNode } from '../../model/generationCanvasTypes'
import type { GenerationCanvasState } from '../../store/canvasStoreTypes'

type DocumentState = Pick<GenerationCanvasState, 'nodes' | 'persistRevision' | 'transientProgressRevision'>

/** Read committed transitions, not DOM mounts. React may batch an entire fast
 * generation into one paint. Restoring a scene, viewport updates, transient
 * drags and progress ticks must not walk the graph or replay old results. */
export function petResults(state: DocumentState, previous: DocumentState): GenerationCanvasNode[] {
  if (state.nodes === previous.nodes || state.persistRevision === previous.persistRevision ||
    state.transientProgressRevision !== previous.transientProgressRevision) return []
  const results: GenerationCanvasNode[] = []
  let byId: Map<string, GenerationCanvasNode> | undefined
  for (let index = 0; index < state.nodes.length; index++) {
    const node = state.nodes[index]
    let before: GenerationCanvasNode | undefined = previous.nodes[index]
    if (node === before || (node.status !== 'success' && node.status !== 'error')) continue
    if (node.id !== before?.id) {
      byId ??= new Map(previous.nodes.map(item => [item.id, item]))
      before = byId.get(node.id)
    }
    // A pasted card or newly split sibling can already be successful. Only
    // the original job or an explicitly generated output gets a visit.
    if (!before || before.status === node.status || before.runs?.[0]?.id !== node.runs?.[0]?.id) continue
    const busy = before.status === 'running' || before.status === 'queued'
    if (node.status === 'error') {
      if (busy) results.push(node)
      continue
    }
    const result = node.result
    if (!result || result.id === before.result?.id || result.downloadStatus === 'failed') continue
    // These providers deliver into a new, initially idle output card.
    const output = !before.result && (node.meta?.comfyuiOutputKey || node.meta?.cthinkParentId ||
      node.meta?.libtvVideoResultJobId || node.meta?.stemResultId)
    if ((busy || before.status === 'recoverable' || output) &&
      !before.history?.some(item => item.id === result.id)) results.push(node)
  }
  return results
}

/** Prefer the actual output card over its controller if C-Think created both.
 * A retry or replacement before paint invalidates the pending reaction. */
export function visiblePetResults(
  pending: ReadonlyMap<string, GenerationCanvasNode>,
  nodes: readonly GenerationCanvasNode[],
  mounted: (id: string) => boolean,
) {
  const visible = new Map<string, GenerationCanvasNode>()
  for (const node of nodes) {
    const expected = pending.get(node.id)
    if (!expected || expected.status !== node.status || expected.result?.id !== node.result?.id ||
      expected.runs?.[0]?.id !== node.runs?.[0]?.id || !mounted(node.id)) continue
    const parent = node.meta?.cthinkParentId
    const owner = typeof parent === 'string' && pending.get(parent)?.result?.id === node.result?.id ? parent : node.id
    if (owner !== node.id || !visible.has(owner)) visible.set(owner, node)
  }
  return visible.values()
}
