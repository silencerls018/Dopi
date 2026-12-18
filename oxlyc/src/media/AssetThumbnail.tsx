import React from 'react'
import { useTranslation } from 'react-i18next'
import { subscribeOriginalRecovery } from './recoverOriginal'
import { parseOxlycLocalAssetUrl } from './oxlycLocalAssetUrl'
import { assetThumbnailCache as loader, connectAssetThumbnailCache } from './assetThumbnailCache'
import type { PreviewProfile, PreviewResult } from '../../electron/media/previewCacheContract'
import { OxlycImage } from '../design/media'

/** Small UI previews work in both canvas modes. The original URL stays on the
 * candidate/chip; this component only chooses the image used for display. */
export const AssetThumbnail = React.memo(function AssetThumbnail({ url, className, kind = 'image', profile = 'thumbnail', active = true, onPreview, fallbackUrl, style, alt = '', pendingLabel, failureLabel, fallbackLabel, fallbackTitle }: {
  url: string; className?: string; kind?: 'image' | 'video'; profile?: PreviewProfile
  fallbackUrl?: string; style?: React.CSSProperties; alt?: string
  pendingLabel?: string; failureLabel?: string
  fallbackLabel?: string; fallbackTitle?: string
  active?: boolean
  onPreview?: (preview: PreviewResult) => void
}) {
  const { t } = useTranslation()
  const projectId = parseOxlycLocalAssetUrl(url)?.projectId
  const revision = React.useSyncExternalStore(React.useCallback((listener) => {
    connectAssetThumbnailCache()
    return projectId ? loader.subscribe(projectId, listener) : () => {}
  }, [projectId]), React.useCallback(() => projectId ? loader.version(projectId) : 0, [projectId]))
  const identity = JSON.stringify([url, kind, profile])
  const [loaded, setLoaded] = React.useState<{ source: string; preview: string; unavailable?: boolean } | null>(() => {
    const preview = projectId ? loader.peek(projectId, url, kind, profile) : undefined
    return preview ? { source: identity, preview } : null
  })
  const [failure, setFailure] = React.useState<{ source: string; count: number } | null>(null)
  const [restored, refresh] = React.useReducer(n => n + 1, 0)
  const unavailable = loaded?.source === identity && loaded.unavailable
  React.useEffect(() => unavailable ? subscribeOriginalRecovery(url, refresh) : undefined, [url, unavailable])
  const failureIdentity = JSON.stringify([identity, revision])
  const failures = failure?.source === failureIdentity ? failure.count : 0
  React.useEffect(() => {
    if (!projectId || !active) return
    let subscribed = true
    const request = loader.acquire(projectId, url, kind, profile)
    void request.promise.then((preview) => {
      if (!subscribed) return
      setLoaded({ source: identity, preview: preview || '', unavailable: request.sourceUnavailable() })
      const result = loader.peekResult(projectId, url, kind, profile)
      if (result && preview === result.url) onPreview?.(result)
    })
    return () => { subscribed = false; request.release() }
  }, [projectId, url, failures, kind, profile, identity, active, revision, onPreview, restored])
  const src = projectId ? (loaded?.source === identity ? loaded.preview : undefined) : failures ? undefined : fallbackUrl || (kind === 'image' ? url : undefined)
  if (!src && unavailable) {
    const label = t('settings.performance.sourceUnavailable')
    return <span role="img" aria-label={label} title={label} className={className} style={style}>{fallbackLabel || failureLabel ? label : null}</span>
  }
  if (!src && fallbackLabel && loaded?.source === identity && !loaded.preview) {
    return <OxlycImage className={className} style={style} fallbackLabel={fallbackLabel} fallbackTitle={fallbackTitle} />
  }
  // No full-resolution fallback for local media while a thumbnail is generated.
  return src
    ? <img src={src} alt={alt} style={style} draggable={false} decoding="async" loading="lazy" className={className} onError={() => {
      setLoaded(failures ? { source: identity, preview: '' } : null)
      // Cache can be cleared while a row/chip is mounted. Revalidate once; never
      // fall back to decoding the original, or retry a broken thumbnail forever.
      if (!failures) { loader.invalidate(url); setFailure({ source: failureIdentity, count: 1 }) }
    }} />
    : <span role={alt ? 'img' : undefined} aria-label={alt || undefined} aria-hidden={!alt && !pendingLabel && !failureLabel} className={className} style={style}>
      {(loaded?.source === identity && !loaded.preview) || failures ? failureLabel : pendingLabel}
    </span>
})
