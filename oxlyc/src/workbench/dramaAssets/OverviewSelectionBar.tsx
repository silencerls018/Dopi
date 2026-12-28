import { IconPhotoPlus, IconPhotoStar, IconWriting } from '@tabler/icons-react'
import { assetText } from './assetText'
import type { DramaAsset } from './model'

type Props = {
  visible: DramaAsset[]
  selected: DramaAsset[]
  onChange: (ids: string[]) => void
  onWrite: () => void
  onGenerate: () => void
  onReview: () => void
  onClose: () => void
  missingCount: number
  hasCandidates: boolean
  wholeProject?: boolean
}

export function OverviewSelectionBar({
  visible,
  selected,
  onChange,
  onWrite,
  onGenerate,
  onReview,
  onClose,
  missingCount,
  hasCandidates,
  wholeProject,
}: Props) {
  const count = selected.length
  const canSelectAll = count < visible.length
  return (
    <section className="drama-overview-selection" aria-label={assetText('批量制作')}>
      <div>
        <strong role="status">{assetText('仅处理已选 {0} 项', count)}</strong>
        {canSelectAll && (
          <button type="button" onClick={() => onChange(visible.map((asset) => asset.id))}>
            {assetText('全选筛选结果')}
          </button>
        )}
        {count > 0 && (
          <button type="button" onClick={() => onChange([])}>
            {assetText('清空选择')}
          </button>
        )}
      </div>
      <div>
        <button type="button" disabled={!count} onClick={onWrite}>
          <IconWriting size={16} aria-hidden />
          {assetText('批量写词')}
        </button>
        <button type="button" disabled={!count || !missingCount} onClick={onGenerate}>
          <IconPhotoPlus size={16} aria-hidden />
          {wholeProject && count ? assetText('生成全剧缺失素材') : assetText('补缺图')} ({missingCount})
        </button>
        <button type="button" disabled={!count || !hasCandidates} onClick={onReview}>
          <IconPhotoStar size={16} aria-hidden />
          {assetText('集中定稿')}
        </button>
        <button type="button" onClick={onClose}>
          {assetText('退出批量')}
        </button>
      </div>
    </section>
  )
}
