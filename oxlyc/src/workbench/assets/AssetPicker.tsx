import React from 'react'
import { useTranslation } from 'react-i18next'
import { IconLayoutGrid, IconSearch, IconUpload } from '@tabler/icons-react'
import { OxlycLoadingMark } from '../../design'
import { cn } from '../../utils/cn'
import { AssetPreviewButton } from './AssetPreviewButton'
import { AssetBrowserThumb } from './AssetBrowserThumb'
import { useAssetPool } from './useAssetPool'
import { useDramaVideoReferences, withDramaVideoReferences } from './useDramaVideoReferences'
import { filterAssets, type AssetKind, type AssetRef } from './assetTypes'
import './assetPicker.css'

// 统一选择器(P0.3,样张 v4 态④)。定位 = **快速取**(搜索 + 最近),不是全量浏览器。
// 画布行和项目素材共用纵向滚动区，搜索和上传固定在两端。
// 想翻全部 → 打开画布内大型素材浏览器。消费 useAssetPool(一处真相源),不自存素材。

type AssetPickerProps = {
  projectId: string | null
  videoReferences?: boolean
  /** 限定可选种类(如单图槽传 ['image']);不传 = 图/视频/音频都可。 */
  accept?: AssetKind[]
  onPick: (asset: AssetRef) => void
  onUpload: (file: File) => void
  /** 传了才显示与上传按钮同级的「浏览全部素材」。 */
  onBrowseAll?: () => void
  /** 已到上限的类型:这些类型的项灰显(点击仍由 onPick→handleArrayAdd 出「最多 N 个」toast)。 */
  atLimitKinds?: AssetKind[]
  uploading?: boolean
  className?: string
}

const ACCEPT_ATTR: Record<AssetKind, string> = { image: 'image/*', video: 'video/*', audio: 'audio/*' }

function CanvasAssetRow({ children }: { children: React.ReactNode }): JSX.Element {
  const ref = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    const row = ref.current
    if (!row) return
    const onWheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey) return
      const { deltaX, deltaY } = event
      if (!deltaY || Math.abs(deltaX) > Math.abs(deltaY)) return
      // At either end, let the picker scroll vertically to the other sections.
      const remaining = deltaY > 0 ? row.scrollWidth - row.clientWidth - row.scrollLeft : row.scrollLeft
      if (remaining < 1) return
      event.preventDefault()
      event.stopPropagation()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1
      row.scrollLeft += deltaY * unit
    }
    row.addEventListener('wheel', onWheel, { passive: false })
    return () => row.removeEventListener('wheel', onWheel)
  }, [])
  return <div ref={ref} data-asset-picker-canvas-row className="flex gap-[6px] overflow-x-auto overflow-y-hidden pb-[2px]">
    {children}
  </div>
}

function PickerItem({ asset, onPick, dimmed }: { asset: AssetRef; onPick: (asset: AssetRef) => void; dimmed?: boolean }): JSX.Element {
  const { t } = useTranslation()
  // Legacy remote thumb URLs can be tiny. Local assets still use the browser's
  // density-aware cache; the original asset identity remains on the pick action.
  const previewAsset = asset.kind === 'image' && asset.thumbUrl ? { ...asset, thumbUrl: undefined } : asset
  return (
    <AssetPreviewButton
      media={asset}
      data-asset-picker-item
      aria-label={asset.name}
      onClick={() => onPick(asset)}
      title={dimmed ? t('assetLibrary.picker.typeLimitReached') : asset.name}
      className={cn(
        'asset-picker__item relative rounded-oxlyc-sm overflow-hidden border border-oxlyc-line bg-oxlyc-ink-05 flex items-center justify-center cursor-pointer hover:outline hover:outline-2 hover:outline-offset-1 hover:outline-oxlyc-accent',
        dimmed && 'opacity-40',
      )}
    >
      <AssetBrowserThumb asset={previewAsset} playSize={24} active tileSize={96} />
    </AssetPreviewButton>
  )
}

export default function AssetPicker({ projectId, videoReferences, accept, onPick, onUpload, onBrowseAll, atLimitKinds, uploading, className }: AssetPickerProps): JSX.Element {
  const { t } = useTranslation()
  const isDimmed = (kind: AssetKind) => Boolean(atLimitKinds?.includes(kind))
  const pool = useAssetPool(projectId)
  const directory = useDramaVideoReferences(videoReferences && (!accept?.length || accept.includes('image')) ? projectId : null)
  const assets = React.useMemo(() => withDramaVideoReferences(pool.assets, directory.assets), [pool.assets, directory.assets])
  const loading = pool.loading || directory.loading
  const [query, setQuery] = React.useState('')

  const filtered = React.useMemo(() => filterAssets(assets, { query, accept }), [assets, query, accept])
  const canvasAssets = filtered.filter((a) => a.source === 'canvas')
  const projectAssets = filtered.filter((a) => a.source === 'project')

  const acceptAttr = (accept && accept.length ? accept : (['image', 'video', 'audio'] as AssetKind[]))
    .map((kind) => ACCEPT_ATTR[kind])
    .join(',')

  return (
    <div
      data-testid="asset-picker"
      className={cn('asset-picker flex flex-col gap-[10px] overflow-hidden rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-[10px] shadow-oxlyc-md', className)}
      style={{ maxHeight: 'var(--asset-picker-max-height, 70vh)' }}
      // picker 自己接管拖入：否则 drop 冒泡到画布 stage → importLocalMediaFilesToGenerationCanvas 另建独立节点，
      // 而不是填进当前节点的输入槽（提示语已写「或把文件拖进来」却无 onDrop = bug）。
      onDragOver={(event) => { event.preventDefault(); event.stopPropagation() }}
      onDrop={(event) => {
        event.preventDefault()
        event.stopPropagation()
        const file = event.dataTransfer.files?.[0]
        if (file) onUpload(file)
      }}
    >
      <label className={cn('flex h-[30px] shrink-0 items-center gap-[6px] rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-ink-05 px-[8px]')}>
        <IconSearch size={13} stroke={2} className={cn('text-oxlyc-ink-40 shrink-0')} />
        <input
          type="text"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('assetLibrary.picker.searchPlaceholder')}
          aria-label={t('assetLibrary.picker.searchAria')}
          className={cn('flex-1 min-w-0 bg-transparent border-0 outline-none text-xs text-oxlyc-ink placeholder:text-oxlyc-ink-40')}
        />
      </label>

      <div data-asset-browser-scroll className="flex min-h-0 max-h-[352px] flex-1 flex-col gap-[10px] overflow-y-auto overscroll-contain">
        {canvasAssets.length ? (
          <div className={cn('flex flex-col gap-[6px]')}>
            <span className={cn('text-oxlyc-ink-40 text-micro')}>{t('assetLibrary.picker.canvas')}</span>
            {/* 画布:单行横滚(样张 .pkRow),不换行——否则几十张图堆叠把 picker 撑到溢出视口 */}
            <CanvasAssetRow>
              {canvasAssets.map((asset) => <div key={asset.id} className={cn('shrink-0')}><PickerItem asset={asset} onPick={onPick} dimmed={isDimmed(asset.kind)} /></div>)}
            </CanvasAssetRow>
          </div>
        ) : null}

        {projectAssets.length ? (
          <div className={cn('flex flex-col gap-[6px]')}>
            <span className={cn('text-oxlyc-ink-40 text-micro')}>{t('assetLibrary.picker.recentProjectAssets')}</span>
            <div className="asset-picker__grid pb-[2px]">
              {projectAssets.map((asset) => <PickerItem key={asset.id} asset={asset} onPick={onPick} dimmed={isDimmed(asset.kind)} />)}
            </div>
          </div>
        ) : null}

        {/* pending 规范 #3:素材异步加载期给 skeleton,不再直接显示空态文字「还没有素材」 */}
        {loading && !canvasAssets.length && !projectAssets.length ? (
          <div className="asset-picker__grid py-[6px]" aria-label={t('assetLibrary.picker.loading')}>
            {Array.from({ length: 3 }).map((_, index) => (
              <div key={index} className="asset-picker__item rounded-oxlyc-sm bg-oxlyc-ink-10 animate-pulse motion-reduce:animate-none" />
            ))}
          </div>
        ) : !canvasAssets.length && !projectAssets.length ? (
          <div className={cn('text-oxlyc-ink-40 text-micro text-center py-[6px]')}>
            {query ? t('assetLibrary.picker.noMatches') : t('assetLibrary.picker.empty')}
          </div>
        ) : null}
      </div>

      <label className={cn('relative flex h-[34px] shrink-0 items-center justify-center gap-[6px] rounded-oxlyc-sm border border-dashed border-oxlyc-ink-20 bg-oxlyc-paper text-oxlyc-ink-60 text-xs cursor-pointer hover:border-oxlyc-accent hover:text-oxlyc-accent')}>
        {/* pending 规范 #1:上传中统一品牌转圈(对齐 AttachmentRail),不再纯文字 */}
        {uploading ? <OxlycLoadingMark size={15} label={t('assetLibrary.picker.uploading')} /> : <IconUpload size={15} stroke={2} />}
        {uploading ? t('assetLibrary.picker.uploadingEllipsis') : t('assetLibrary.picker.uploadLocal')}
        <input
          type="file"
          accept={acceptAttr}
          aria-label={t('assetLibrary.picker.uploadLocal')}
          disabled={uploading}
          className={cn('absolute w-px h-px opacity-0 overflow-hidden')}
          onChange={(event) => { const file = event.currentTarget.files?.[0]; if (file) onUpload(file); event.currentTarget.value = '' }}
        />
      </label>
      {onBrowseAll ? (
        <button
          type="button"
          onClick={onBrowseAll}
          className={cn('flex h-[34px] shrink-0 items-center justify-center gap-[6px] rounded-oxlyc-sm border border-dashed border-oxlyc-ink-20 bg-oxlyc-paper text-xs text-oxlyc-ink-60 hover:border-oxlyc-accent hover:text-oxlyc-accent')}
        >
          <IconLayoutGrid size={15} stroke={2} aria-hidden="true" />
          {t('assetLibrary.picker.browseAllAssets')}
        </button>
      ) : null}
    </div>
  )
}
