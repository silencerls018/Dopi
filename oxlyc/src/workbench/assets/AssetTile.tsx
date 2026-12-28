import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconPlayerPlayFilled, IconPlus } from '@tabler/icons-react'
import { cn } from '../../utils/cn'
import { OxlycImage } from '../../design/media'
import { AssetVideoCover } from './AssetVideoCover'
import type { AssetRef } from './assetTypes'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { useAssetHoverPreview } from './useAssetHoverPreview'
import type { PreviewProfile } from '../../../electron/media/previewCacheContract'

// 通用素材块(P0.2,样张 v4)。形态自明 > 文字解释:
//   图  → 缩略图铺满
//   视频 → 缩略图(或暗块)+ 暗蒙层 + 居中播放三角
//   音频 → 整块波形(音频无缩略图,波形本身就是它的形态语言)
// 56px 正方形;可选编号徽标(①②③ = prompt 的 character1..N)、删除、点选高亮。token + Tabler,无 emoji。

type AssetTileProps = {
  asset: AssetRef
  /** 1-based 编号徽标;不传 = 不显示。 */
  index?: number
  /** 传了才显示删除「×」。 */
  onRemove?: () => void
  /** 传了则可点(hover 高亮)。 */
  onClick?: () => void
  /** 拖拽重排用:spread 到根 div(draggable + onDragStart/onDragOver/onDrop)。 */
  dragProps?: React.HTMLAttributes<HTMLDivElement> & { draggable?: boolean }
  className?: string
  previewProfile?: PreviewProfile
}

// 音频波形:固定高度图案(我们不分析音频,波形是纯形态符号)。
const WAVE_HEIGHTS = [8, 16, 22, 12, 18, 9]

export function NumberBadge({ index, muted }: { index: number; muted?: boolean }): React.JSX.Element {
  return (
    <span className={cn('absolute -top-[5px] -left-[5px] min-w-[16px] h-[16px] px-[4px] rounded-pill text-micro font-semibold flex items-center justify-center leading-none',
      muted ? 'bg-oxlyc-paper border border-oxlyc-line text-oxlyc-ink-60' : 'bg-oxlyc-accent text-oxlyc-paper')}>
      {index}
    </span>
  )
}

function RemoveButton({ label, onRemove }: { label: string; onRemove: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={t('assetLibrary.removeNamed', { name: label })}
      className={cn('absolute -top-[5px] -right-[5px] w-[16px] h-[16px] rounded-pill bg-oxlyc-paper border border-oxlyc-line text-oxlyc-ink-60 text-micro leading-none flex items-center justify-center cursor-pointer z-[2]')}
      onClick={(event) => { event.stopPropagation(); onRemove() }}
    >×</button>
  )
}

// Shared media rendering for reference tiles and browser previews.
export function AssetThumb({ asset, playSize = 22, imageClassName = 'h-full w-full object-cover', previewProfile = 'thumbnail' }: { asset: AssetRef; playSize?: number; imageClassName?: string; previewProfile?: PreviewProfile }): React.JSX.Element {
  const { t } = useTranslation()
  const local = Boolean(parseOxlycLocalAssetUrl(asset.renderUrl))
  if (asset.kind === 'audio') {
    return (
      <span className={cn('flex items-center gap-[2px] h-[22px]')} aria-hidden>
        {WAVE_HEIGHTS.map((h, i) => (
          <i key={i} className={cn('w-[2px] rounded-oxlyc-sm bg-oxlyc-ink-40')} style={{ height: `${h}px` }} />
        ))}
      </span>
    )
  }
  if (asset.kind === 'video') {
    return (
      <>
        {local
          ? <AssetThumbnail url={asset.renderUrl} kind="video" profile={previewProfile} alt={asset.name} className="h-full w-full object-cover" />
          : <AssetVideoCover asset={asset} />}
        <span className={cn('absolute inset-0 bg-[oklch(0.2_0.01_80/0.28)]')} aria-hidden />
        <span className={cn('absolute inset-0 z-[1] flex items-center justify-center')} aria-hidden>
          <span className={cn('grid size-9 place-items-center rounded-full border border-white/15 bg-black/55 text-white shadow-md backdrop-blur-sm')}>
            <IconPlayerPlayFilled size={playSize} className="translate-x-px drop-shadow-sm" />
          </span>
        </span>
      </>
    )
  }
  if (local) return <AssetThumbnail url={asset.renderUrl} profile={previewProfile} alt={asset.name} className={imageClassName}
    fallbackLabel={t('assetLibrary.expiredReference')}
    fallbackTitle={t('assetLibrary.expiredReferenceDetail', { url: asset.renderUrl })} />
  return (
    <OxlycImage
      className={imageClassName}
      thumbnailSrc={previewProfile === 'thumbnail' ? asset.thumbUrl : undefined}
      src={asset.renderUrl}
      alt={asset.name}
      // 参考语境的失效占位说「怎么办」：泛化的「加载失败」会被当成无害缩略图问题忽略，
      // 而这张图随后就是发不出去（预览与发送同一份 URL 口径）。
      fallbackLabel={t('assetLibrary.expiredReference')}
      fallbackTitle={t('assetLibrary.expiredReferenceDetail', { url: asset.renderUrl })}
    />
  )
}

export default function AssetTile({ asset, index, onRemove, onClick, dragProps, className, previewProfile }: AssetTileProps): React.JSX.Element {
  const clickable = Boolean(onClick)
  const zoom = useAssetHoverPreview(asset)
  return (
    <>
      <div
        data-asset-reference-tile
        className={cn(
          'relative rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 overflow-hidden flex items-center justify-center',
          asset.kind === 'audio' ? 'w-36 h-10 gap-2 px-2' : 'w-14 h-14',
          clickable && 'cursor-pointer hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-oxlyc-accent',
          dragProps?.draggable && 'data-[dragover=true]:outline data-[dragover=true]:outline-2 data-[dragover=true]:outline-oxlyc-accent',
          className,
        )}
        role={clickable ? 'button' : undefined}
        tabIndex={clickable ? 0 : undefined}
        aria-label={clickable ? asset.name : undefined}
        onClick={onClick}
        onKeyDown={clickable ? (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); onClick?.() } } : undefined}
        {...dragProps}
        onMouseEnter={zoom.onMouseEnter}
        onMouseLeave={zoom.onMouseLeave}
      >
        <AssetThumb asset={asset} previewProfile={previewProfile} />
        {asset.kind === 'audio' && <span className="min-w-0 truncate text-micro text-oxlyc-ink-60">{asset.name}</span>}
        {typeof index === 'number' ? <NumberBadge index={index} /> : null}
        {onRemove ? <RemoveButton label={asset.name} onRemove={onRemove} /> : null}
      </div>
      {zoom.overlay}
    </>
  )
}

// 空态/添加块:虚线「+」,点开统一选择器(样张 v4 的 .tile.add)。
export function AssetAddTile({ onClick, selected, label, className }: { onClick: React.MouseEventHandler<HTMLButtonElement>; selected?: boolean; label?: string; className?: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={label ?? t('assetLibrary.addReference')}
      data-add-asset="true"
      onClick={onClick}
      className={cn(
        'w-14 h-14 rounded-oxlyc-sm border border-dashed border-oxlyc-ink-20 bg-oxlyc-ink-05 text-oxlyc-ink-40 flex items-center justify-center cursor-pointer hover:border-oxlyc-accent hover:text-oxlyc-accent',
        selected && 'outline outline-2 outline-offset-1 outline-oxlyc-accent',
        className,
      )}
    >
      <IconPlus size={18} stroke={2} />
    </button>
  )
}

/**
 * **空的编号槽位**（虚线框 + 序号徽标）：先占住「第 N 号」的位置，让编号在没放素材时也可见
 * ——对齐 6home 那类「默认 7 格、点加号加到 30 格」的编号槽位网格。
 * 点它 = 往这个槽位放素材（走该槽自己的选择器）。
 */
export function AssetEmptySlotTile({ index, onClick, label, className }: { index?: number; onClick?: (event: React.MouseEvent<HTMLButtonElement>) => void; label?: string; className?: string }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <button
      type="button"
      aria-label={label ?? t('assetLibrary.addReference')}
      data-asset-reference-empty-slot="true"
      onClick={onClick}
      className={cn(
        'relative w-14 h-14 rounded-oxlyc-sm border border-dashed border-oxlyc-ink-20 bg-oxlyc-ink-05 text-oxlyc-ink-40 flex items-center justify-center cursor-pointer hover:border-oxlyc-accent hover:text-oxlyc-accent',
        className,
      )}
    >
      <IconPlus size={18} stroke={2} />
      {typeof index === 'number' ? <NumberBadge index={index} muted /> : null}
    </button>
  )
}
