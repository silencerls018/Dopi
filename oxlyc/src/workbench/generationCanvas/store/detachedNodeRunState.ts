import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

/** A copy keeps its content and result provenance, but never owns the source's live task. */
export function detachedNodeRunState(node: Pick<GenerationCanvasNode, 'result'>): Pick<GenerationCanvasNode, 'status' | 'progress' | 'error' | 'runs'> {
  return { status: node.result ? 'success' : 'idle', progress: undefined, error: undefined, runs: [] }
}
