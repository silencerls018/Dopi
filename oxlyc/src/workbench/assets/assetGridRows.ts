import type { AssetRef } from './assetTypes'
/** Audio spans a row; visual thumbnails retain their grid and input order. */
export function assetGridRows(assets: readonly AssetRef[], columns: number) {
  const rows: { assets: AssetRef[]; audio: boolean }[] = []
  for (const asset of assets) {
    const last = rows[rows.length - 1]
    if (asset.kind === 'audio') rows.push({ assets: [asset], audio: true })
    else if (last && !last.audio && last.assets.length < columns) last.assets.push(asset)
    else rows.push({ assets: [asset], audio: false })
  }
  return rows
}
