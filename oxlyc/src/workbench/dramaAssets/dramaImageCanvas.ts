import { mediaKindFromExtension } from '../../../electron/assets/mediaTypes'
import { dramaReservedAssetNames, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { dramaImageVersionId, dramaReferenceAliases, dramaVideoAssetDirectory } from '../../../electron/shared/drama/videoAssetDirectory'
import { parseOxlycLocalAssetUrl } from '../../../electron/shared/oxlycLocalAssetUrl'
import { addAssetToCurrentCanvas, focusAssetCanvasNode } from '../assets/addAssetToCurrentCanvas'
import { isCreationProjectReady } from '../creation/creationBackgroundTurn'
import { withCanvasGestureContext } from '../generationCanvas/events/canvasGestureContext'
import { useCanvasOpeningStore } from '../generationCanvas/loading/canvasOpeningStore'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { categoryForAsset } from '../assets/categorySource'
import { belongsToCategory, compareCategoryFiles, sameImage } from './classifiedDramaAssets'
import type { LibraryDocument } from './librarySession'
import type { DramaImageRef } from './persistence'

type Placement = { projectId: string; canvasId: string; assetId: string; image: DramaImageRef }

export async function comparePlacedImages({ projectId, assetId, image }: Placement, doc: LibraryDocument | null) {
  const asset = doc?.library.assets.find(row => row.id === assetId)
  if (!asset) return
  const card = { ...asset, aliases: dramaReferenceAliases(asset) }
  const urls = useGenerationCanvasStore.getState().nodes.flatMap(node =>
    node.result?.type === 'image' && node.result.url && belongsToCategory(node, card) ? [node.result.url] : [])
  return compareCategoryFiles(projectId, [[image.url, ...urls]])
}

export function addDramaImageToCurrentCanvas({ projectId, canvasId, assetId, image }: Placement, doc: LibraryDocument | null,
  copies?: ReadonlyMap<string, string>) {
  const project = useProjectCanvasStore.getState()
  if (!projectId || !isCreationProjectReady(projectId) || project.projectId !== projectId || project.activeCanvasId !== canvasId) {
    throw Error('当前项目或画布已切换，请重新选择。')
  }
  const canvas = project.canvases.find(entry => entry.id === canvasId)
  const graph = useGenerationCanvasStore.getState()
  if (!canvas || !graph.isReady || useCanvasOpeningStore.getState().reading) throw Error('当前画布尚未就绪。')
  const asset = doc?.library.assets.find(entry => entry.id === assetId && !entry.archived)
  if (!doc || !asset) throw Error('资产已归档或移除，请重新选择。')
  const file = parseOxlycLocalAssetUrl(image.url)
  if (image.projectId !== projectId || file?.projectId !== projectId || !image.mediaKey || mediaKindFromExtension(file.relativePath) !== 'image')
    throw Error('该图片不属于当前项目或文件无效。')
  const choice = namedDramaImages(asset.name, doc.generation[assetId], dramaReservedAssetNames(doc.library.assets))
    .find(row => row.image.projectId === projectId && row.image.mediaKey === image.mediaKey && row.image.url === image.url)
  if (!choice) throw Error('图片版本已移除或发生变化，请重新选择。')
  const versionId = dramaImageVersionId(assetId, image)
  const workbench = useWorkbenchStore.getState()
  const identity = { ...asset, name: choice.name, aliases: choice.current ? dramaReferenceAliases(asset) : [] }
  const category = graph.nodes.find(node => belongsToCategory(node, identity) && node.result?.type === 'image' &&
    !!node.result.url && sameImage(node.result.url, image.url, copies))
  const existing = graph.nodes.filter(node => {
    if (node.meta?.projectReferenceProxy || node.result?.type !== 'image' || node.result.url !== image.url) return false
    const id = node.meta?.dramaAssetId || node.meta?.assetId
    const pinned = node.meta?.dramaImageVersionId
    return (!pinned || pinned === versionId) && (id === assetId || id === versionId || !id && pinned === versionId)
  })
  const previous = category ?? existing.find(node => node.categoryId === categoryForAsset[asset.category]) ??
    existing.find(node => node.categoryId === workbench.activeCategoryId) ?? existing.find(node => !node.meta?.classificationMirrorOf) ?? existing[0]
  if (previous) {
    workbench.setActiveCategoryId(previous.categoryId || 'shots')
    focusAssetCanvasNode(previous.id)
    return { status: 'located' as const, nodeId: previous.id, canvasName: canvas.name }
  }
  const card = dramaVideoAssetDirectory(doc, projectId).find(row =>
    (row.sourceAssetId || row.id) === assetId && row.imageUrl === image.url && (!row.imageVersionId || row.imageVersionId === versionId))
  const aliases = card?.aliases ?? (choice.current ? dramaReferenceAliases(asset) : [])
  const nodeId = withCanvasGestureContext({ source: 'user', txnId: crypto.randomUUID() }, () => addAssetToCurrentCanvas({
    id: image.mediaKey, kind: 'image', name: choice.image.name, renderUrl: image.url, source: 'project', semanticTag: asset.category,
    origin: { source: 'project', projectId, relativePath: file.relativePath },
  }, {
    id: card?.id ?? (choice.current ? assetId : versionId), imageVersionId: versionId, name: choice.name, category: asset.category,
    aliases: [...new Set([...(card ? [card.name] : []), ...aliases])].filter(name => name !== choice.name),
  }))
  return { status: 'added' as const, nodeId, canvasName: canvas.name }
}
