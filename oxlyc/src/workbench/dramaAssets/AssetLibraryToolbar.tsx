import type { ReactNode } from 'react'
import { IconLayoutGrid, IconListCheck, IconLayoutBoard, IconPlus } from '@tabler/icons-react'
import { assetText } from './assetText'

type Props = {
  overview: boolean
  empty: boolean
  disabled: boolean
  preview: ReactNode
  onDetail: () => void
  onOverview: () => void
  onBatch: () => void
  onAdd: () => void
}

export function AssetLibraryToolbar({ overview, empty, disabled, preview, onDetail, onOverview, onBatch, onAdd }: Props) {
  return <div className="drama-views">
    {!empty && <div role="group" className="drama-segments" aria-label={assetText('资产视图')}>
      <button type="button" aria-pressed={!overview} onClick={onDetail}>
        <IconLayoutBoard size={16} aria-hidden />{assetText('详情')}
      </button>
      <button type="button" aria-pressed={overview} onClick={onOverview}>
        <IconLayoutGrid size={16} aria-hidden />{assetText('总览')}
      </button>
    </div>}
    {preview && <div className="drama-view-tools">{preview}</div>}
    <div className="drama-view-actions">
      {overview && <button type="button" disabled={disabled} onClick={onAdd}>
        <IconPlus size={16} aria-hidden />{assetText('手动添加资产')}
      </button>}
      {!empty && <button type="button" disabled={disabled} onClick={onBatch}>
        <IconListCheck size={16} aria-hidden />{assetText('批量制作')}
      </button>}
    </div>
  </div>
}
