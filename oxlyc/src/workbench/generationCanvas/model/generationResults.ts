import type { GenerationCanvasState } from '../store/canvasStoreTypes'
import type { GenerationCanvasNode, GenerationNodeResult } from './generationCanvasTypes'
import { usesAutomaticImageBatchLayout } from './imageBatchLayout'

type DocumentState = Pick<GenerationCanvasState, 'nodes' | 'persistRevision' | 'transientProgressRevision'>
  & Partial<Pick<GenerationCanvasState, 'transientHistoryRevision'>>

type Arrivals = {
  reactions: GenerationCanvasNode[]
  media: GenerationCanvasNode[]
  batches?: Map<string, Set<string>>
}

// A store revision is immutable. Share its single graph walk between the canvas
// and the optional pets, without retaining a chain of previous store states.
const transitions = new WeakMap<DocumentState, Arrivals & { from: GenerationCanvasNode[] }>()
const empty: Arrivals = { reactions: [], media: [] }

export function readyMedia(result: GenerationNodeResult) {
  return (result.type === 'image' || result.type === 'video' || result.type === 'audio')
    && result.downloadStatus !== 'failed' && !!(result.url || result.thumbnailUrl || result.assetId || result.assetRefId)
}

// Automatic layout first delivers to the source, then moves the other fresh
// images into already-successful siblings. Record only those new result IDs.
// Opening an old canvas can also trigger auto-layout, without a new delivery.
function rememberBatch(arrivals: Arrivals, before: GenerationCanvasNode, node: GenerationCanvasNode) {
  if (node.result?.type !== 'image' || !usesAutomaticImageBatchLayout(node) || (node.history?.length ?? 0) < 2) return
  const seen = new Set(before.history?.map(item => item.id))
  if (before.result) seen.add(before.result.id)
  const fresh = new Set<string>()
  for (const item of node.history ?? []) {
    if (item.type === 'image' && item.id !== node.result.id && !seen.has(item.id)) fresh.add(item.id)
  }
  if (!fresh.size) return
  arrivals.batches ??= new Map()
  arrivals.batches.set(node.id, fresh)
}

/** Use committed transitions, not DOM mounts. React can batch an entire fast
 * generation into one paint. View changes, history and progress skip the graph. */
function arrivals(state: DocumentState, previous: DocumentState): Arrivals {
  if (state.nodes === previous.nodes || state.persistRevision === previous.persistRevision ||
    state.transientProgressRevision !== previous.transientProgressRevision ||
    state.transientHistoryRevision !== previous.transientHistoryRevision) return empty
  const cached = transitions.get(state)
  if (cached?.from === previous.nodes) return cached
  const found: Arrivals = { reactions: [], media: [] }
  let byId: Map<string, GenerationCanvasNode> | undefined
  for (let index = 0; index < state.nodes.length; index++) {
    const node = state.nodes[index]
    let before: GenerationCanvasNode | undefined = previous.nodes[index]
    if (node === before || (node.status !== 'success' && node.status !== 'error')) continue
    if (node.id !== before?.id) {
      byId ??= new Map(previous.nodes.map(item => [item.id, item]))
      before = byId.get(node.id)
    }
    const result = node.result
    if (!before) {
      if (node.status === 'success' && node.derivedFrom && result?.type === 'image' && readyMedia(result)
        && transitions.get(previous)?.batches?.get(node.derivedFrom)?.has(result.id)) found.media.push(node)
      continue
    }
    if (before.status === node.status || before.runs?.[0]?.id !== node.runs?.[0]?.id) continue
    const busy = before.status === 'running' || before.status === 'queued'
    if (node.status === 'error') {
      if (busy) found.reactions.push(node)
      continue
    }
    if (!result) continue
    // A failed download was never announced. Only its explicit retry can
    // deliver the same result ID, not a status toggle or a history selection.
    const downloaded = busy && before.progress?.phase === 'downloading' &&
      before.result?.downloadStatus === 'failed' && before.result.id === result.id
    if (!downloaded) {
      const output = !before.result && (node.meta?.comfyuiOutputKey || node.meta?.cthinkParentId ||
        node.meta?.libtvVideoResultJobId || node.meta?.stemResultId)
      if ((!busy && before.status !== 'recoverable' && !output) || result.id === before.result?.id ||
        before.history?.some(item => item.id === result.id)) continue
      rememberBatch(found, before, node)
    }
    if (result.downloadStatus === 'failed') continue
    found.reactions.push(node)
    if (readyMedia(result)) found.media.push(node)
  }
  transitions.set(state, { ...found, from: previous.nodes })
  return found
}

/** Pets can react to errors and non-media outputs, once per split batch. */
export function generationReactions(state: DocumentState, previous: DocumentState): GenerationCanvasNode[] {
  return arrivals(state, previous).reactions
}

export function generationMediaResults(state: DocumentState, previous: DocumentState): GenerationCanvasNode[] {
  return arrivals(state, previous).media
}

/** C-Think and ElevenLabs can mirror their first output on the controller.
 * A retry or replacement before paint invalidates the pending reaction. */
export function visibleGenerationResults(
  pending: ReadonlyMap<string, GenerationCanvasNode>,
  nodes: readonly GenerationCanvasNode[],
  mounted: (id: string) => boolean,
) {
  const visible = new Map<string, GenerationCanvasNode>()
  for (const node of nodes) {
    const expected = pending.get(node.id)
    if (!expected || expected.status !== node.status || expected.result?.id !== node.result?.id ||
      expected.runs?.[0]?.id !== node.runs?.[0]?.id || !mounted(node.id)) continue
    if (node.status === 'success' && node.result?.downloadStatus === 'failed') continue
    const parent = node.meta?.cthinkParentId ?? node.meta?.stemSourceNodeId
    const owner = typeof parent === 'string' && node.result && pending.get(parent)?.result?.id === node.result.id
      ? parent : node.id
    if (owner !== node.id || !visible.has(owner)) visible.set(owner, node)
  }
  return visible.values()
}
