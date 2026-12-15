import { attachDroppedMedia } from '../generationCanvas/adapters/attachDroppedMedia'
import { getGenerationNodeDefaultSize } from '../generationCanvas/model/generationNodeKinds'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import type { AssetRef } from './assetTypes'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'

type CanvasViewport = {
  width: number
  height: number
  zoom: number
  offset: { x: number; y: number }
}

export function resolveAssetCanvasCenterPosition(
  kind: 'asset' | 'audio',
  viewport: CanvasViewport,
): { x: number; y: number } {
  const zoom = Math.max(0.01, viewport.zoom || 1)
  const size = getGenerationNodeDefaultSize(kind)
  return {
    x: (viewport.width / 2 - viewport.offset.x) / zoom - size.width / 2,
    y: (viewport.height / 2 - viewport.offset.y) / zoom - size.height / 2,
  }
}

function visibleCanvasViewport(): CanvasViewport {
  const canvas = useGenerationCanvasStore.getState()
  const stages = typeof document === 'undefined'
    ? []
    : Array.from(document.querySelectorAll<HTMLElement>('.generation-canvas-v2__stage'))
  const rect = stages.map((stage) => stage.getBoundingClientRect()).find((candidate) => candidate.width > 0 && candidate.height > 0)
  return {
    width: rect?.width ?? (typeof window === 'undefined' ? 1200 : window.innerWidth),
    height: rect?.height ?? (typeof window === 'undefined' ? 800 : window.innerHeight),
    zoom: canvas.canvasZoom,
    offset: canvas.canvasOffset,
  }
}

export function focusAssetCanvasNode(nodeId: string): void {
  useGenerationCanvasStore.getState().selectNode(nodeId)
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId } }))
}

type ProjectImageVersion = Pick<DramaVideoAsset, 'id' | 'name' | 'category' | 'aliases'> & { imageVersionId: string }

export function addAssetToCurrentCanvas(asset: AssetRef, projectImageVersion?: ProjectImageVersion): string {
  const store = useGenerationCanvasStore.getState()
  const kind = asset.kind === 'audio' ? 'audio' : 'asset'
  const originMeta = asset.origin.source === 'project'
    ? { source: 'workspace-file', fileName: asset.name, workspaceRelativePath: asset.origin.relativePath }
    : { source: 'asset-library', fileName: asset.name, referencedNodeId: asset.origin.nodeId }
  const node = store.addNode({
    kind,
    title: projectImageVersion?.name ?? (asset.name.replace(/\.[^.]+$/, '') || asset.name),
    prompt: '',
    position: resolveAssetCanvasCenterPosition(kind, visibleCanvasViewport()),
    categoryId: useWorkbenchStore.getState().activeCategoryId,
    select: true,
    meta: {
      ...originMeta,
      ...(asset.semanticTag ? { visualTag: asset.semanticTag } : {}),
      ...(asset.audioTag ? { audioTag: asset.audioTag } : {}),
      ...(projectImageVersion && { assetId: projectImageVersion.id, dramaAssetId: projectImageVersion.id,
        dramaImageVersionId: projectImageVersion.imageVersionId, dramaDisplayName: projectImageVersion.name,
        assetType: projectImageVersion.category, referenceTag: '@' + projectImageVersion.name, referenceAliases: projectImageVersion.aliases }),
    },
  })
  const createdAt = Date.now()
  const result = {
    id: `asset-browser-double-click-${node.id}-${createdAt}`,
    type: asset.kind,
    url: asset.renderUrl,
    createdAt,
  }
  // Library versions already point at project media. Importing them again would replace the stable file URL asynchronously.
  if (projectImageVersion) store.updateNode(node.id, { result, history: [result], status: 'success' }, { undo: false })
  else attachDroppedMedia(node, result, originMeta)
  focusAssetCanvasNode(node.id)
  return node.id
}
