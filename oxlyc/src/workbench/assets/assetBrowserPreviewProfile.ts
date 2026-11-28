import { PREVIEW_MAX_EDGE, type PreviewProfile } from '../../../electron/media/previewCacheContract'

/** Discrete sizes avoid a new disk variant for every grid zoom step. */
export function assetBrowserPreviewProfile(tileSize: number, pixelRatio = 1): PreviewProfile {
  const ratio = Number.isFinite(pixelRatio) && pixelRatio > 0 ? pixelRatio : 1
  return (Object.keys(PREVIEW_MAX_EDGE) as PreviewProfile[]).find((profile) => tileSize * ratio <= PREVIEW_MAX_EDGE[profile]) || 'canvas'
}
