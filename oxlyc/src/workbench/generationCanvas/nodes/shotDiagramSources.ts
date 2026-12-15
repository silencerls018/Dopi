import { isBlockingDiagram } from '../../../../electron/shared/blockingLineArt'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import type { ProjectGenerationCanvasEntry } from '../../project/projectRecordSchema'

/** The tag and draft key establish ownership. A filename or a canvas-local node ID alone cannot. */
export function shotDiagramSources(activeCanvasId: string, currentNodes: readonly GenerationCanvasNode[],
  canvases: readonly ProjectGenerationCanvasEntry[] = []) {
  const urls = new Set<string>()
  const inspect = (nodes: readonly GenerationCanvasNode[]) => {
    for (const node of nodes) {
      if (node.kind !== 'image' || !isBlockingDiagram(node.meta)) continue
      for (const result of [node.result, ...(node.history || [])]) {
        for (const url of [result?.url, result?.providerUrl, result?.thumbnailUrl]) if (url) urls.add(url)
      }
    }
  }
  inspect(currentNodes)
  for (const canvas of canvases) if (canvas.id !== activeCanvasId) inspect(canvas.snapshot.nodes)
  return { urls }
}

