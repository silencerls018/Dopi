import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { mediaResultRatio, readFiniteNumber } from './mediaPreviewSize'
import { computeMediaMetaPatch } from './nodeSizing'

export type ImageMeasurements = {
  onNaturalSize?: (width: number, height: number) => void
  onPreviewAspectRatio?: (ratio: number) => boolean
}

/** Use the latest model settings and ignore late decodes after switching results. */
export function nodeMediaMeasurements(node: GenerationCanvasNode, readOnly: boolean) {
  function currentNode() {
    if (readOnly) return
    const current = useGenerationCanvasStore.getState().nodes.find(item => item.id === node.id)
    if (current?.result?.url && current.result.id === node.result?.id && current.result.url === node.result.url) return current
  }

  function onNaturalSize(width: number, height: number, durationSeconds?: number) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return
    const current = currentNode()
    if (!current?.result) return
    const { result } = current
    const patch = computeMediaMetaPatch({
      resultType: result.type, presentation: current, meta: current.meta || {},
      currentSize: current.size, width, height, durationSeconds,
    })
    const changed = result.width !== width || result.height !== height
    if (!patch && !(changed && result.width && result.height)) return
    useGenerationCanvasStore.getState().updateNode(node.id, {
      ...patch,
      ...(changed && { result: { ...result, width, height } }),
    }, { undo: false })
  }

  function onPreviewAspectRatio(ratio: number) {
    const current = currentNode()
    if (!current || !readFiniteNumber(ratio)) return true
    const known = mediaResultRatio(current)
    // A cropped provider thumbnail must never replace the measured original.
    // Switching to the original also resolves stale metadata on older projects.
    if (known && (current.result?.width || current.meta?.imageWidth)) return Math.abs(known / ratio - 1) < 0.01
    if (known !== ratio) {
      useGenerationCanvasStore.getState().updateNode(node.id, {
        meta: { ...current.meta, imageAspectRatio: ratio },
      }, { undo: false })
    }
    return true
  }

  return { onNaturalSize, onPreviewAspectRatio }
}
