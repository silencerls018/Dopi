import type { GenerationCanvasSnapshot } from './generationCanvas/model/generationCanvasTypes'

export { normalizeWorkbenchDocument } from './workbenchTypes'

function isGenerationCanvasSnapshot(input: unknown): input is GenerationCanvasSnapshot {
  if (!input || typeof input !== 'object') return false
  const raw = input as Record<string, unknown>
  return Array.isArray(raw.nodes) && Array.isArray(raw.edges) && Array.isArray(raw.selectedNodeIds)
}

export function normalizeGenerationCanvasSnapshot(input: unknown): GenerationCanvasSnapshot {
  if (!isGenerationCanvasSnapshot(input)) {
    return {
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    }
  }
  return {
    ...input,
    groups: Array.isArray(input.groups) ? input.groups : [],
  }
}
