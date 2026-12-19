import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { DesignSearchInput } from '../../design'
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { createPortal } from 'react-dom'
import { IconCheck, IconPhoto, IconRefresh, IconX } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { AssetPreviewButton } from './AssetPreviewButton'
import { AssetBrowserThumb } from './AssetBrowserThumb'
import { VirtualAssetGrid } from './VirtualAssetGrid'
import { useAssetBrowserPool } from './useAssetBrowserPool'
import { useDramaVideoReferences, withDramaVideoReferences } from './useDramaVideoReferences'
import { audioAssetPaletteKey, type AssetKind, type AssetRef } from './assetTypes'
import { acceptedKindsForBrowserTab, filterAndSortBrowserAssets, type AssetBrowserTab } from './assetBrowserModel'
import { AssetBrowserCategoryNav } from './AssetBrowserCategoryNav'
import { AssetBrowserUploadButton } from './AssetBrowserUploadButton'

const SIZE_STORAGE_KEY = 'oxlyc.assetBrowser.tileSize'

export function AssetBrowserDialog({
  projectId,
  videoReferences,
  accept,
  atLimitKinds,
  remainingByKind,
  layer = 'canvas',
  portalHost,
  onConfirm,
  onClose,
}: {
  projectId: string | null
  videoReferences?: boolean
  accept?: AssetKind[]
  atLimitKinds?: AssetKind[]
  /** 每类素材本次还能添加几个；不传则不限制该类。 */
  remainingByKind?: Partial<Record<AssetKind, number>>
  /** 画布内默认层；全屏工作台调用时挂到 document.body，避免被工作台遮挡。 */
  layer?: 'canvas' | 'app'
  portalHost?: HTMLElement
  onConfirm: (assets: AssetRef[]) => void
  onClose: () => void
}): React.ReactPortal | null {
  const { t } = useTranslation()
  const pool = useAssetBrowserPool(projectId)
  const { canvasName, projectAssets, refresh } = pool
  const directory = useDramaVideoReferences(videoReferences && (!accept?.length || accept.includes('image')) ? projectId : null)
  const assets = React.useMemo(() => withDramaVideoReferences(pool.assets, directory.assets), [pool.assets, directory.assets])
  const canvasAssets = directory.assets.length ? assets.filter(asset => asset.source === 'canvas' && !asset.otherCanvas) : pool.canvasAssets
  const loading = pool.loading || directory.loading
  const [canvasOnly, setCanvasOnly] = React.useState(false)
  const [host, setHost] = React.useState<HTMLElement | null>(null)
  const [scrollElement, setScrollElement] = React.useState<HTMLDivElement | null>(null)
  const [tab, setTab] = React.useState<AssetBrowserTab>('all')
  const [query, setQuery] = React.useState('')
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(() => new Set())
  const [tileSize, setTileSize] = React.useState(() => {
    if (typeof window === 'undefined') return 160
    const stored = Number(window.localStorage.getItem(SIZE_STORAGE_KEY))
    return Number.isFinite(stored) && stored >= 72 && stored <= 320 ? stored : 160
  })

  React.useLayoutEffect(() => {
    setHost(portalHost || document.body)
  }, [layer, portalHost])

  React.useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopImmediatePropagation()
      onClose()
    }
    const owner = portalHost?.ownerDocument || document
    owner.addEventListener('keydown', handleKeyDown, true)
    return () => owner.removeEventListener('keydown', handleKeyDown, true)
  }, [onClose, portalHost])

  const filtered = React.useMemo(
    () => filterAndSortBrowserAssets(canvasOnly ? canvasAssets : assets, { tab, query, accept }),
    [accept, assets, canvasAssets, canvasOnly, query, tab],
  )
  const acceptedKinds = React.useMemo(
    () => new Set<AssetKind>(accept?.length ? accept : ['image', 'video', 'audio']),
    [accept],
  )
  const atLimit = React.useMemo(() => new Set(atLimitKinds || []), [atLimitKinds])
  // “项目素材”页可能包含一个与画布素材同 URL、但 id 不同的条目；两份源都要建索引，
  // 否则它虽能打勾，底部却会因为在去重后的 assets 里找不到 id 而仍显示 0 个。
  const assetById = React.useMemo(
    () => new Map([...assets, ...projectAssets].map((asset) => [asset.id, asset])),
    [assets, projectAssets],
  )
  const selectedAssets = React.useMemo(
    () => Array.from(selectedIds, (id) => assetById.get(id)).filter((asset): asset is AssetRef => Boolean(asset)),
    [assetById, selectedIds],
  )
  const selectedCountByKind = React.useMemo(() => {
    const counts: Partial<Record<AssetKind, number>> = {}
    for (const asset of selectedAssets) counts[asset.kind] = (counts[asset.kind] ?? 0) + 1
    return counts
  }, [selectedAssets])
  const isTabDisabled = React.useCallback((item: AssetBrowserTab) => (
    !acceptedKindsForBrowserTab(item).some((kind) => acceptedKinds.has(kind))
  ), [acceptedKinds])

  React.useEffect(() => {
    if (scrollElement) scrollElement.scrollTop = 0
  }, [query, tab, canvasOnly, scrollElement])

  if (!host) return null
  return createPortal(
    <div
      data-canvas-wheel-lock="true"
      data-canvas-pointer-lock="true"
      className="fixed inset-0 z-[340] bg-black/45"
      onPointerDown={(event) => {
        event.stopPropagation()
      }}
      onContextMenu={(event) => { event.preventDefault(); event.stopPropagation() }}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      // React 的冒泡监听晚于 stage 上的原生 wheel 监听；捕获阶段截断才能保证画布收不到。
      onWheelCapture={(event) => event.stopPropagation()}
    >
      <section
        role="dialog"
        data-asset-browser-dialog
        aria-modal="true"
        aria-label={t('assetLibrary.picker.browserTitle')}
        className={cn(
          'absolute inset-[2%] flex min-h-0 flex-col overflow-hidden rounded-oxlyc-lg',
          'border border-oxlyc-line bg-oxlyc-paper shadow-oxlyc-lg',
        )}
      >
        <header className="studio-toolbar flex shrink-0 flex-wrap items-center gap-3 px-4 py-3">
          <div>
            <h2 className="text-body font-semibold text-oxlyc-ink">{t('assetLibrary.picker.browserTitle')}</h2>
            <div className="mt-0.5 text-micro text-oxlyc-ink-40">{t('assetLibrary.assetCount', { count: filtered.length })}</div>
          </div>
          <DesignSearchInput autoFocus value={query} onChange={setQuery} size="md" className="w-full sm:w-auto sm:min-w-[180px] sm:max-w-[420px] sm:flex-1"
            placeholder={t('assetLibrary.picker.searchPlaceholder')} ariaLabel={t('assetLibrary.picker.searchAria')} />
          <button type="button" onClick={() => refresh()} aria-label={t('canvasDefaults.refreshAssets')} title={t('canvasDefaults.refreshAssets')} className="grid size-9 place-items-center rounded-oxlyc-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
            <IconRefresh size={17} aria-hidden="true" />
          </button>
          <AssetBrowserUploadButton tab={tab} projectId={projectId} projectAssets={projectAssets} refresh={refresh} allowedKinds={accept} />
          <label className="ml-auto flex items-center gap-2 text-caption text-oxlyc-ink-60">
            <span>{t('assetLibrary.picker.thumbnailSize')}</span>
            <input
              type="range"
              min={72}
              max={320}
              step={8}
              value={tileSize}
              aria-label={t('assetLibrary.picker.thumbnailSize')}
              onChange={(event) => {
                const value = Number(event.currentTarget.value)
                setTileSize(value)
                window.localStorage.setItem(SIZE_STORAGE_KEY, String(value))
              }}
              className="w-36 accent-oxlyc-accent"
            />
          </label>
          <button type="button" onClick={onClose} aria-label={t('assetLibrary.picker.closeBrowser')} className="grid size-9 place-items-center rounded-oxlyc-sm text-oxlyc-ink-60 hover:bg-oxlyc-ink-05 hover:text-oxlyc-ink">
            <IconX size={18} aria-hidden="true" />
          </button>
        </header>

        <AssetBrowserCategoryNav tab={tab} onChange={setTab} isDisabled={isTabDisabled} canvasOnly={canvasOnly} onScopeChange={setCanvasOnly} canvasName={canvasName} />

        <div ref={setScrollElement} data-asset-browser-scroll className="studio-grid min-h-0 flex-1 overflow-y-auto overscroll-contain p-5">
          {loading && !filtered.length ? (
            <div className="grid h-full place-items-center text-body-sm text-oxlyc-ink-40">{t('assetLibrary.picker.loading')}</div>
          ) : filtered.length ? (
            <VirtualAssetGrid assets={filtered} tileSize={tileSize} scrollElement={scrollElement} renderAsset={(asset) => {
                const selected = selectedIds.has(asset.id)
                const remaining = remainingByKind?.[asset.kind]
                const dimmed = !selected && (
                  atLimit.has(asset.kind) || (remaining != null && (selectedCountByKind[asset.kind] ?? 0) >= remaining)
                )
                if (asset.kind === 'audio') return <div key={asset.id} data-audio-asset-row="true" className={cn('flex items-center gap-3', dimmed && 'opacity-40')} style={{ height: 96 }}>
                  <AudioWaveformPlayer url={asset.renderUrl} title={asset.name} paletteKey={audioAssetPaletteKey(asset)} />
                  <button type="button" aria-label={uiText('select', { value1: asset.name })} aria-pressed={selected} disabled={dimmed}
                    className={cn('shrink-0 rounded-oxlyc border border-oxlyc-line px-3 py-2 text-caption', selected && 'bg-oxlyc-accent text-white')}
                    onClick={() => setSelectedIds(current => { const next = new Set(current); if (next.has(asset.id)) next.delete(asset.id); else next.add(asset.id); return next })}>
                    {selected ? uiText('selected') : uiText('select2')}</button>
                </div>
                return (
                  <AssetPreviewButton
                    key={asset.id}
                    media={asset}
                    title={dimmed ? t('assetLibrary.picker.typeLimitReached') : asset.name}
                    onClick={() => {
                      if (dimmed) return
                      setSelectedIds((current) => {
                        const next = new Set(current)
                        if (next.has(asset.id)) next.delete(asset.id)
                        else next.add(asset.id)
                        return next
                      })
                    }}
                    aria-pressed={selected}
                    className={cn(
                      'studio-card group min-w-0 overflow-hidden text-left',
                      'hover:border-oxlyc-accent hover:shadow-oxlyc-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-oxlyc-accent',
                      selected && 'border-oxlyc-accent ring-2 ring-oxlyc-accent/25',
                      dimmed && 'opacity-40',
                    )}
                    style={{ contentVisibility: 'auto', containIntrinsicSize: `${tileSize}px ${Math.round(tileSize * 0.82)}px` } as React.CSSProperties}
                  >
                    <span className="relative block w-full overflow-hidden bg-oxlyc-ink-10" style={{ height: Math.max(64, Math.round(tileSize * 0.72)) }}>
                      <AssetBrowserThumb asset={asset} active tileSize={tileSize} playSize={Math.max(20, Math.min(42, Math.round(tileSize / 5)))} />
                      <span className={cn(
                        'absolute right-2 top-2 grid size-6 place-items-center rounded-full border transition-colors',
                        selected
                          ? 'border-oxlyc-accent bg-oxlyc-accent text-white shadow-oxlyc-sm'
                          : 'border-white/70 bg-black/25 text-transparent backdrop-blur-sm',
                      )} aria-hidden="true">
                        <IconCheck size={15} stroke={2.4} />
                      </span>
                    </span>
                    <span className="flex min-w-0 items-center gap-2 px-2.5 py-2">
                      <span className="min-w-0 flex-1 truncate text-caption text-oxlyc-ink">{asset.name}</span>
                      <span className="shrink-0 text-micro text-oxlyc-ink-40">{t(`assetLibrary.${asset.kind}`)}</span>
                    </span>
                  </AssetPreviewButton>
                )
              }} />
          ) : (
            <div className="grid h-full place-items-center">
              <div className="flex flex-col items-center gap-2 text-oxlyc-ink-40">
                <IconPhoto size={32} stroke={1.4} aria-hidden="true" />
                <span className="text-body-sm">{query ? t('assetLibrary.picker.noMatches') : t('assetLibrary.picker.emptyCategory')}</span>
              </div>
            </div>
          )}
        </div>
        <footer className="flex shrink-0 items-center justify-end gap-3 border-t border-oxlyc-line px-5 py-3">
          <span className="text-caption text-oxlyc-ink-60">
            {t('assetLibrary.picker.selectedCount', { count: selectedAssets.length })}
          </span>
          <button
            type="button"
            disabled={selectedAssets.length === 0}
            onClick={() => {
              if (!selectedAssets.length) return
              onConfirm(selectedAssets)
              onClose()
            }}
            className={cn(
              'h-9 min-w-24 rounded-oxlyc-sm px-5 text-body-sm font-semibold transition-[background,color,box-shadow,transform]',
              selectedAssets.length
                ? 'bg-oxlyc-accent text-white shadow-oxlyc-sm hover:-translate-y-0.5 hover:shadow-oxlyc-md'
                : 'cursor-not-allowed bg-oxlyc-ink-10 text-oxlyc-ink-35',
            )}
          >
            {t('assetLibrary.picker.confirmSelection')}
          </button>
        </footer>
      </section>
    </div>,
    host,
  )
}
