import { dramaCardImage } from '../../../electron/shared/drama/imageVersions'
import type { DramaGenerationRecord } from './generation'
import type { DramaAsset } from './model'
import { assetText } from './assetText'

export const boardStatusNames = {
  ready: '已定稿', turnaround: '正式三视图', provisional: '暂用图', running: '生成中', failed: '生成失败',
  recoverable: '待找回', review: '待挑图', identity: '身份待核对', reference: '需参考图', idle: '待生成',
} as const

export function boardAssetStatus(asset: DramaAsset, record?: DramaGenerationRecord, preview = dramaCardImage(record).role): keyof typeof boardStatusNames {
  if (asset.identityReview) return 'identity'
  if (record?.status === 'running' || record?.status === 'recoverable' || record?.status === 'failed') return record.status
  if (preview === 'turnaround' || preview === 'provisional') return preview
  if (preview === 'selected') return 'ready'
  if (preview === 'candidate') return 'review'
  return asset.dependencies.length ? 'reference' : 'idle'
}

export function matchesBoardSearch(asset: DramaAsset, record: DramaGenerationRecord | undefined, query: string): boolean {
  const status = boardStatusNames[boardAssetStatus(asset, record)]
  const terms = [asset.name, asset.canonicalName, asset.subject, asset.variant, asset.scope, asset.identityReview?.originalName,
    status, assetText(status), ...(asset.referenceAliases ?? []),
    ...asset.usages.flatMap(u => [u.sceneId, u.sceneName]), ...(asset.states ?? []).map(state => state.label)]
  return terms.some(term => term?.toLocaleLowerCase().includes(query))
}
