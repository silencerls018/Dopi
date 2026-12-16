import { dramaVideoAssetDirectory, type DramaVideoAsset } from '../shared/drama/videoAssetDirectory'
import { fileStamp } from '../workspace/fileStamp'
import { dramaDocumentFiles, readDramaDocument } from './libraryStore'

// One derived directory, never a full script or a mutable caller-owned array.
let recent: { root: string; projectId: string; stamp: string; assets: DramaVideoAsset[] } | undefined

/** Read the published project library. Drafts and retired cards cannot become video references. */
export function readDramaVideoAssets(root: string, projectId: string): DramaVideoAsset[] {
  const stamp = fileStamp(...dramaDocumentFiles(root))
  if (stamp === null) return []
  if (stamp && recent?.stamp === stamp && recent.root === root && recent.projectId === projectId) {
    return structuredClone(recent.assets)
  }
  // A transient file lock can force a fallback without changing the primary's stamp.
  let fromBackup = false
  const { document } = readDramaDocument(root, projectId, { readOnly: true, onBackup: () => { fromBackup = true } })
  if (!document) return []
  const doc = document as Partial<Parameters<typeof dramaVideoAssetDirectory>[0]>
  if (!Array.isArray(doc.library?.assets)) throw new Error('无法读取项目已发布的资产名录')
  const assets = dramaVideoAssetDirectory({ ...doc, library: doc.library }, projectId)
  if (stamp && !fromBackup) recent = { root, projectId, stamp, assets: structuredClone(assets) }
  return assets
}
