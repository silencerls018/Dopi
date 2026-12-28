import { uiText } from '../../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import type { DesktopMediaAssetInfo } from '../../../desktop/bridgeMedia'
import { getDesktopBridge } from '../../../desktop/bridge'
import { cn } from '../../../utils/cn'
import { formatMediaDuration } from './mediaInfoFormat'

type LoadState =
  | { status: 'loading' }
  | { status: 'ready'; info: DesktopMediaAssetInfo }
  | { status: 'error' }

const infoCache = new Map<string, Promise<DesktopMediaAssetInfo>>()

function loadInfo(url: string): Promise<DesktopMediaAssetInfo> {
  const existing = infoCache.get(url)
  if (existing) return existing
  const bridge = getDesktopBridge()?.media?.assetInfo
  const pending = bridge
    ? bridge({ url })
    : Promise.reject(new Error('desktop media probe unavailable'))
  infoCache.set(url, pending)
  pending.catch(() => infoCache.delete(url))
  return pending
}

function gcd(a: number, b: number): number {
  let x = Math.max(1, Math.round(a))
  let y = Math.max(1, Math.round(b))
  while (y) [x, y] = [y, x % y]
  return x
}

function aspectRatio(width?: number, height?: number): string {
  if (!width || !height) return '—'
  const divisor = gcd(width, height)
  const exactWidth = width / divisor
  const exactHeight = height / divisor
  if (exactWidth <= 30 && exactHeight <= 30) return `${exactWidth}:${exactHeight}`
  const ratio = width / height
  const common = [
    [16, 9], [21, 9], [4, 3], [3, 2], [1, 1], [9, 16], [2, 1],
  ]
  const nearest = common.find(([w, h]) => Math.abs(ratio - w / h) < 0.025)
  return nearest ? `${nearest[0]}:${nearest[1]}` : `${ratio.toFixed(2)}:1`
}

function fileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function bitRate(bitsPerSecond?: number): string {
  if (!bitsPerSecond) return '—'
  return `${(bitsPerSecond / 1_000_000).toFixed(1)} Mbps`
}

function colorDescription(info: DesktopMediaAssetInfo, bitsPerChannel: string): string {
  return [...new Set([
    info.bitDepth ? `${info.bitDepth} ${bitsPerChannel}` : '',
    info.colorSpace,
    info.colorTransfer,
    info.colorPrimaries,
  ].filter(Boolean))].join(' · ') || '—'
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }): React.JSX.Element {
  return (
    <div className="grid grid-cols-[88px_minmax(0,1fr)] items-baseline gap-4">
      <dt className="text-white/60">{label}</dt>
      <dd className="min-w-0 break-words font-medium tabular-nums text-white/95">{value}</dd>
    </div>
  )
}

export function MediaTechnicalInfoOverlay({ url, mediaType, className }: {
  url: string
  mediaType: 'image' | 'video'
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const [state, setState] = React.useState<LoadState>({ status: 'loading' })

  React.useEffect(() => {
    let active = true
    setState({ status: 'loading' })
    void loadInfo(url).then(
      (info) => { if (active) setState({ status: 'ready', info }) },
      () => { if (active) setState({ status: 'error' }) },
    )
    return () => { active = false }
  }, [url])

  return (
    <aside
      className={cn(
        'pointer-events-none absolute left-5 top-16 z-[8] w-[390px] max-w-[calc(100%-40px)]',
        'overflow-hidden rounded-oxlyc border border-white/20 bg-black/80 text-title leading-6 text-white shadow-oxlyc-lg backdrop-blur-md',
        className,
      )}
      aria-live="polite"
      aria-label={t('generationCommon.imagePreview.mediaInfoTitle')}
    >
      <div className="px-5 pb-4 pt-4">
        <div className="mb-3 border-b border-white/15 pb-3 text-title font-semibold tracking-wide text-white">
          {t('generationCommon.imagePreview.mediaInfoTitle')}
        </div>
        {state.status === 'loading' ? (
          <div className="py-2 text-white/70">{t('generationCommon.imagePreview.mediaInfoLoading')}</div>
        ) : state.status === 'error' ? (
          <div className="py-2 text-white/70">{t('generationCommon.imagePreview.mediaInfoUnavailable')}</div>
        ) : (
          <dl className="space-y-1.5">
          <InfoRow label={t('generationCommon.imagePreview.format')} value={state.info.format} />
          <InfoRow
            label={t('generationCommon.imagePreview.resolution')}
            value={state.info.width && state.info.height ? `${state.info.width} × ${state.info.height}` : '—'}
          />
          <InfoRow label={t('generationCommon.imagePreview.aspectRatio')} value={aspectRatio(state.info.width, state.info.height)} />
          {mediaType === 'video' ? (
            <>
              <InfoRow label={t('generationCommon.imagePreview.duration')} value={formatMediaDuration(state.info.durationSeconds)} />
              <InfoRow label={t('generationCommon.imagePreview.frameRate')} value={state.info.fps ? `${state.info.fps.toFixed(3).replace(/\.?0+$/, '')} fps` : '—'} />
              <InfoRow
                label={t('generationCommon.imagePreview.frameCount')}
                value={state.info.frameCount ? `${state.info.frameCountEstimated ? '≈ ' : ''}${state.info.frameCount}` : '—'}
              />
              <InfoRow label={t('generationCommon.imagePreview.codec')} value={(state.info.videoCodec || '—').toUpperCase()} />
              <InfoRow label={t('generationCommon.imagePreview.bitRate')} value={bitRate(state.info.bitRate)} />
            </>
          ) : null}
          <InfoRow
            label={t('generationCommon.imagePreview.colorDepth')}
            value={colorDescription(state.info, t('generationCommon.imagePreview.bitsPerChannel'))}
          />
          <InfoRow label={t('generationCommon.imagePreview.fileSize')} value={fileSize(state.info.fileSizeBytes)} />
          </dl>
        )}
      </div>
      <div className="flex items-center justify-center gap-2 border-t border-white/15 bg-white/[0.08] px-4 py-3 text-body font-medium text-white/90">
        <kbd className="rounded-oxlyc-sm border border-white/30 bg-white/10 px-2 py-0.5 font-sans text-body-sm font-semibold text-white shadow-sm">{uiText('tab')}</kbd>
        <span>{t('generationCommon.imagePreview.mediaInfoHideAction')}</span>
      </div>
    </aside>
  )
}
