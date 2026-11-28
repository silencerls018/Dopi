import type { AssetRef } from '../../../assets/assetTypes'
import { addAssetToCurrentCanvas } from '../../../assets/addAssetToCurrentCanvas'
import { useGenerationCanvasStore } from '../../store/generationCanvasStore'
import { parseOxlycLocalAssetUrl } from '../../../../media/oxlycLocalAssetUrl'

/** Resolve this record's original file, never a thumbnail or the node's latest result. */
export function orbAssetLocalFile(asset: AssetRef) {
  return asset.origin.source === 'project'
    ? { projectId: asset.origin.projectId, relativePath: asset.origin.relativePath }
    : parseOxlycLocalAssetUrl(asset.renderUrl)
}

/** Existing primary images open in place; history/other canvases get an editable copy. */
export function prepareOrbImageEdit(asset: AssetRef): string | null {
  if (asset.kind !== 'image') return null
  const origin = asset.origin
  const node = origin.source === 'canvas' && !asset.otherCanvas
    ? useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === origin.nodeId)
    : undefined
  if (node?.result?.type === 'image' && node.result.url === asset.renderUrl && node.status !== 'running' && node.status !== 'queued') return node.id
  return addAssetToCurrentCanvas(asset)
}
