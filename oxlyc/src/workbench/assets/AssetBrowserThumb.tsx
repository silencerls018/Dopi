import React from 'react'
import { IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { OxlycImage } from '../../design/media'
import { enqueueCanvasPreview, useCanvasPerformanceStore } from '../../media/canvasPerformanceStore'
import { AssetThumb } from './AssetTile'
import type { AssetRef } from './assetTypes'
import { AssetThumbnail } from '../../media/AssetThumbnail'
import { parseOxlycLocalAssetUrl } from '../../media/oxlycLocalAssetUrl'
import { assetBrowserPreviewProfile } from './assetBrowserPreviewProfile'
import type { PreviewResult } from '../../../electron/media/previewCacheContract'

/** Both modes reuse existing preview caches; remote sources keep their compatible renderer. */
export function AssetBrowserThumb({ asset, playSize, active, tileSize = 160 }: { asset: AssetRef; playSize: number; active: boolean; tileSize?: number }): React.JSX.Element {
  const enabled = useCanvasPerformanceStore((state) => state.enabled)
  if (asset.kind !== 'audio' && parseOxlycLocalAssetUrl(asset.renderUrl)) {
    return <LocalBrowserPreview key={asset.renderUrl} asset={asset} active={active} playSize={playSize} tileSize={tileSize} />
  }
  if (!enabled || asset.kind === 'audio' || (asset.kind === 'image' && asset.thumbUrl?.trim())) {
    return <AssetThumb asset={asset} playSize={playSize} />
  }
  return <BrowserPreview key={asset.renderUrl} asset={asset} playSize={playSize} active={active} />
}

/** Both modes share the reference/hover cache. VirtualAssetGrid bounds mounted tiles. */
function LocalBrowserPreview({ asset, active, playSize, tileSize }: { asset: AssetRef; active: boolean; playSize: number; tileSize: number }): React.JSX.Element {
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  const [nearby, setNearby] = React.useState(false)
  const [duration, setDuration] = React.useState<number>()
  const onPreview = React.useCallback((preview: PreviewResult) => setDuration(preview.durationSeconds), [])
  React.useEffect(() => {
    if (!active) return
    if (!ref.current || typeof IntersectionObserver === 'undefined') { setNearby(true); return }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      setNearby(true)
      observer.disconnect()
    },
      { root: ref.current.closest('[data-asset-browser-scroll]'), rootMargin: '128px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [active])
  const profile = assetBrowserPreviewProfile(tileSize, typeof window === 'undefined' ? 1 : window.devicePixelRatio)
  return <div ref={ref} data-asset-browser-preview="true" className="relative h-full w-full bg-oxlyc-ink-05">
    {nearby ? <AssetThumbnail url={asset.renderUrl} kind={asset.kind === 'video' ? 'video' : 'image'} active={active}
      profile={profile} onPreview={onPreview} alt={asset.name} className="h-full w-full object-cover text-caption text-oxlyc-ink-60"
      pendingLabel={t('settings.performance.pending')} failureLabel={t(asset.kind === 'video' ? 'settings.performance.coverFailed' : 'settings.performance.imageFailed')} /> : null}
    {asset.kind === 'video' ? <span className="pointer-events-none absolute inset-0 grid place-items-center"><span className="rounded-full bg-black/60 p-2 text-white"><IconPlayerPlayFilled size={playSize} /></span></span> : null}
    {asset.kind === 'video' && typeof duration === 'number' ? <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/70 px-1 text-xs text-white">{Math.floor(duration / 60)}:{String(Math.floor(duration % 60)).padStart(2, '0')}</span> : null}
  </div>
}

function BrowserPreview({ asset, playSize, active }: { asset: AssetRef; playSize: number; active: boolean }): React.JSX.Element {
  const { t } = useTranslation()
  const ref = React.useRef<HTMLDivElement>(null)
  const preview = useCanvasPerformanceStore((state) => state.entries[asset.renderUrl])
  const [imageFailed, setImageFailed] = React.useState(false)
  React.useEffect(() => {
    if (!active) return
    const request = () => enqueueCanvasPreview(asset.renderUrl, asset.kind === 'video' ? 'video' : 'image', true)
    if (!ref.current || typeof IntersectionObserver === 'undefined') { request(); return }
    // Don't queue every asset just because the CSS-skipped cards are mounted.
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return
      request()
      observer.disconnect()
    }, { root: ref.current.closest('[data-asset-browser-scroll]'), rootMargin: '128px' })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [active, asset.renderUrl, asset.kind])
  const failed = preview?.status === 'failed' || imageFailed
  const src = imageFailed ? undefined : preview?.result?.url || asset.thumbUrl
  // Unsupported images retain the existing original-file fallback. Videos never
  // start filmstrip extraction here; the original remains available on opening.
  return <div ref={ref} data-asset-browser-preview="true" className="relative h-full w-full bg-oxlyc-ink-05">
    {failed && asset.kind === 'image' && !parseOxlycLocalAssetUrl(asset.renderUrl) ? <AssetThumb asset={asset} playSize={playSize} />
      : src ? <OxlycImage src={src} alt={asset.name} className="h-full w-full object-cover" onError={() => setImageFailed(true)} />
        : <span className="absolute inset-x-1 top-1 text-center text-caption text-oxlyc-ink-60">{t(failed ? 'settings.performance.coverFailed' : 'settings.performance.pending')}</span>}
    {asset.kind === 'video' ? <>
      <span className="pointer-events-none absolute inset-0 grid place-items-center"><span className="rounded-full bg-black/60 p-2 text-white"><IconPlayerPlayFilled size={playSize} /></span></span>
      {typeof preview?.result?.durationSeconds === 'number' ? <span className="pointer-events-none absolute bottom-1 right-1 rounded bg-black/70 px-1 text-xs text-white">{Math.floor(preview.result.durationSeconds / 60)}:{String(Math.floor(preview.result.durationSeconds % 60)).padStart(2, '0')}</span> : null}
    </> : null}
  </div>
}
