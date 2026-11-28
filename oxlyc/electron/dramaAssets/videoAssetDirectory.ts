import { dramaVideoAssetDirectory, type DramaVideoAsset } from '../shared/drama/videoAssetDirectory'
import { readDramaDocument } from './libraryStore'

/** Read the published project library. Drafts and retired cards cannot become video references. */
export function readDramaVideoAssets(root: string, projectId: string): DramaVideoAsset[] {
  const { document } = readDramaDocument(root, projectId, { readOnly: true })
  if (!document) return []
  const doc = document as Partial<Parameters<typeof dramaVideoAssetDirectory>[0]>
  if (!Array.isArray(doc.library?.assets)) throw new Error('无法读取项目已发布的资产名录')
  return dramaVideoAssetDirectory({ ...doc, library: doc.library }, projectId)
}
