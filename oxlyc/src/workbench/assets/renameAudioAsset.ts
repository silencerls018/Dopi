import { getDesktopBridge } from '../../desktop/bridge'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { audioDisplayName, type AssetRef } from './assetTypes'
import { organizeMediaFile } from './organizeMediaFile'

export async function renameManagedAudioAsset(projectId: string, canvasId: string, asset: AssetRef, value: string) {
  const organize = getDesktopBridge()?.assets?.organize
  const target = parseOxlycLocalAssetUrl(asset.renderUrl)
  const name = audioDisplayName(value)
  if (!name || !target || !organize || target.projectId !== projectId) {
    renameAudioAsset(projectId, canvasId, asset, value)
    return
  }
  const updated = await organizeMediaFile(organize, { ...target, title: name })
  renameAudioAsset(projectId, canvasId, asset, asset.origin.source === 'canvas' ? name : updated?.title || name)
}

export function renameAudioAsset(projectId: string, canvasId: string, asset: AssetRef, value: string): void {
  const project = useProjectCanvasStore.getState()
  const name = audioDisplayName(value)
  if (!name || asset.kind !== 'audio' || project.projectId !== projectId) return
  const origin = asset.origin
  const ownsCurrentAudio = (node: GenerationCanvasNode) => origin.source === 'canvas' && node.id === origin.nodeId
    && node.result?.type === 'audio' && (node.result.url || node.result.thumbnailUrl) === asset.renderUrl
  if (canvasId === project.activeCanvasId && origin.source === 'canvas') {
    const canvas = useGenerationCanvasStore.getState()
    if (canvas.nodes.some(ownsCurrentAudio)) canvas.updateNode(origin.nodeId, { title: name })
  }
  useProjectCanvasStore.setState(state => ({
    audioAssetNames: { ...state.audioAssetNames, [asset.renderUrl]: name },
    canvases: origin.source === 'canvas' && canvasId !== state.activeCanvasId
      ? state.canvases.map(entry => entry.id !== canvasId ? entry : { ...entry, updatedAt: Date.now(),
          snapshot: { ...entry.snapshot, nodes: entry.snapshot.nodes.map(node => ownsCurrentAudio(node) ? { ...node, title: name } : node) } })
      : state.canvases,
  }))
  useGenerationCanvasStore.getState().commitPersistedChange()
}
