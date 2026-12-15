import type { OxlycLocalAssetTarget } from '../../../electron/shared/oxlycLocalAssetUrl'
import type { DramaImagePreview } from './dramaImagePreview'
import type { LibraryDocument } from './librarySession'
import { listNamedImageFiles } from './namedImageFiles'

export function dramaImageFileName(doc: LibraryDocument | null, file: OxlycLocalAssetTarget, preview: DramaImagePreview): string {
  const hint = preview.sourceName || preview.label
  if (!doc) return hint
  const versions = listNamedImageFiles(doc, file.projectId).filter(item => item.mediaKey === file.relativePath)
  const owner = doc.library.assets.find(asset => preview.assetId ? asset.id === preview.assetId : asset.name === hint)
  return versions.find(item => item.assetId === owner?.id)?.name
    || versions.find(item => item.name === hint)?.name
    || versions[0]?.name || owner?.name || hint
}
