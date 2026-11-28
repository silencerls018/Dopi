import { useMemo } from 'react'
import { canvasNodeToAssetRefs } from '../assets/assetTypes'
import { mergeAssetRefs, useAllProjectAssets } from '../assets/useAllProjectAssets'
import type { GenerationCanvasNode, GenerationNodeResult } from '../generationCanvas/model/generationCanvasTypes'
import { resultUrl } from '../generationCanvas/runner/referenceUrl'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'

/** A project's older nodes may have retained the provider's full image without a local url. */
function fullImage(result: GenerationNodeResult) {
  if (result.type !== 'image' || result.url?.trim()) return result
  const url = resultUrl(result)
  return url ? { ...result, url } : result
}

export function outfitNodeImages(node: GenerationCanvasNode) {
  return canvasNodeToAssetRefs({ ...node, result: node.result && fullImage(node.result), history: node.history?.map(fullImage) })
    .filter(asset => asset.kind === 'image')
}

export function useOutfitImages(projectId: string | null) {
  const files = useAllProjectAssets(projectId ?? '')
  const liveNodes = useGenerationCanvasStore(state => projectId ? state.nodes : undefined)
  const activeCanvasId = useProjectCanvasStore(state => projectId === state.projectId ? state.activeCanvasId : undefined)
  const canvases = useProjectCanvasStore(state => projectId === state.projectId ? state.canvases : undefined)
  const assets = useMemo(() => {
    if (!projectId) return []
    const projectImages = files.assets.filter(asset => asset.kind === 'image')
    if (!canvases || !liveNodes) return projectImages
    const other = canvases.filter(canvas => canvas.id !== activeCanvasId).flatMap(canvas =>
      canvas.snapshot.nodes.flatMap(outfitNodeImages).map(asset => ({ ...asset, otherCanvas: true, canvasId: canvas.id })))
    return mergeAssetRefs(liveNodes.flatMap(outfitNodeImages), other, projectImages)
  }, [activeCanvasId, canvases, files.assets, liveNodes, projectId])
  return { assets, loading: files.loading }
}
