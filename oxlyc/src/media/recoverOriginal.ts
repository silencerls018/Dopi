import { isDramaImageKey } from '../../electron/shared/drama/managedImageKey'
import { getDesktopActiveProjectId } from '../desktop/activeProject'
import { getDesktopBridge } from '../desktop/bridge'
import { assetThumbnailCache } from './assetThumbnailCache'
import { localAssetSource, parseOxlycLocalAssetUrl } from './oxlycLocalAssetUrl'

type Outcome = 'restored' | 'available' | 'not-found'
const listeners = new Set<(source: string) => void>()
const pending = new Map<string, Promise<Outcome>>()

function recoveryTarget(url: string) {
  const target = parseOxlycLocalAssetUrl(url)
  return target && target.projectId === getDesktopActiveProjectId() && isDramaImageKey(target.relativePath)
    ? target : null
}

export function canRecoverOriginal(url: string): boolean {
  return !!recoveryTarget(url) && !!getDesktopBridge()?.dramaAssets?.recoverOriginal
}

export function onOriginalAvailable(notify: (source: string) => void): () => void {
  listeners.add(notify)
  return () => { listeners.delete(notify) }
}

export function subscribeOriginalRecovery(url: string, notify: () => void): () => void {
  const source = localAssetSource(url)
  return onOriginalAvailable(available => { if (available === source) notify() })
}

// A restored original keeps its URL. A normal re-import of the same bytes
// must also release stale errors without rewriting a node or changing a pick.
export function originalAvailable(url: string): void {
  if (!recoveryTarget(url)) return
  const source = localAssetSource(url)
  assetThumbnailCache.invalidateUnavailable(source)
  listeners.forEach(notify => notify(source))
}

export async function recoverOriginal(url: string): Promise<Outcome> {
  const target = recoveryTarget(url)
  const recover = getDesktopBridge()?.dramaAssets?.recoverOriginal
  if (!target || !recover) throw new Error('请在原项目中找回图片。')
  const source = localAssetSource(url)
  const active = pending.get(source)
  if (active) return active
  const request = recover(target.projectId, target.relativePath).then(outcome => {
    if (outcome === 'restored' || outcome === 'available') originalAvailable(url)
    return outcome
  }).finally(() => pending.delete(source))
  pending.set(source, request)
  return request
}
