import { dramaReservedAssetNames, namedDramaImages } from '../../../electron/shared/drama/imageVersions'
import { dramaAuxiliaryImageFiles } from '../../../electron/shared/drama/auxiliaryImageFiles'
import { isDramaImageKey } from '../../../electron/shared/drama/managedImageKey'
import type { LibraryDocument } from './librarySession'

export function listNamedImageFiles(doc: LibraryDocument, projectId: string) {
  const reserved = dramaReservedAssetNames(doc.library.assets)
  const files: { assetId: string; mediaKey: string; name: string }[] = []
  const assets = doc.library.assets.filter(asset => !asset.archived)
  for (const asset of assets) {
    for (const { image, name } of namedDramaImages(asset.name, doc.generation[asset.id], reserved)) {
      if (image.projectId === projectId && isDramaImageKey(image.mediaKey)) {
        files.push({ assetId: asset.id, mediaKey: image.mediaKey, name })
      }
    }
  }
  const included = new Set(files.map(file => file.mediaKey))
  for (const asset of assets) {
    const record = doc.generation[asset.id]
    if (!record) continue
    for (const { mediaKey, name, projectId: owner } of dramaAuxiliaryImageFiles(asset.name, record)) {
      if ((!owner || owner === projectId) && isDramaImageKey(mediaKey) && !included.has(mediaKey)) {
        included.add(mediaKey)
        files.push({ assetId: asset.id, mediaKey, name })
      }
    }
  }
  return files
}
