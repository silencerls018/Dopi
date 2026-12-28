import React from 'react'
import { IconPlayerPlayFilled } from '@tabler/icons-react'
import { useTranslation } from 'react-i18next'
import { enqueueCanvasPreview, useCanvasPerformanceStore } from './canvasPerformanceStore'
import { CanvasBitmapImage } from '../workbench/generationCanvas/nodes/CanvasBitmapImage'

export function PerformanceVideoCover({ url, duration, onDimensions }: { url: string; duration?: number; onDimensions: (width: number, height: number, duration?: number) => void }): React.JSX.Element {
  const { t } = useTranslation()
  const preview = useCanvasPerformanceStore((state) => state.entries[url])
  React.useEffect(() => enqueueCanvasPreview(url, 'video', true), [url])
  const result = preview?.result
  const [nativeFallbackSrc, setNativeFallbackSrc] = React.useState('')
  const dimensionsRef = React.useRef(onDimensions)
  dimensionsRef.current = onDimensions
  React.useEffect(() => {
    if (result?.width && result.height) dimensionsRef.current(result.width, result.height, result.durationSeconds)
  }, [result])
  if (preview?.sourceUnavailable) {
    return <div className="grid h-full w-full place-items-center bg-oxlyc-ink-05 p-2 text-center text-body-sm text-oxlyc-ink-60">
      {t('settings.performance.sourceUnavailable')}
    </div>
  }
  const seconds = result?.durationSeconds ?? duration
  const time = typeof seconds === 'number' && Number.isFinite(seconds) ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}` : '--:--'
  return <div className="relative h-full w-full bg-oxlyc-ink-05" aria-label={t('settings.performance.video')}>
    {result ? nativeFallbackSrc === result.url
      ? <img src={result.url} alt="" draggable={false} decoding="async" className="h-full w-full object-contain" />
      : <CanvasBitmapImage src={result.url} displayWidth={Math.min(result.width || 320, 512)} className="h-full w-full object-contain" onReady={() => {}} onFallback={() => setNativeFallbackSrc(result.url)} />
      : <span className="absolute inset-x-2 top-2 text-center text-body-sm text-oxlyc-ink-60">{t(preview?.status === 'failed' ? 'settings.performance.coverFailed' : 'settings.performance.pending')}</span>}
    <span className="pointer-events-none absolute inset-0 flex items-center justify-center"><span className="rounded-full bg-black/60 p-3 text-white"><IconPlayerPlayFilled size={28} /></span></span>
    <span className="pointer-events-none absolute bottom-2 right-2 rounded bg-black/70 px-2 py-1 text-xs text-white">{time}</span>
  </div>
}
