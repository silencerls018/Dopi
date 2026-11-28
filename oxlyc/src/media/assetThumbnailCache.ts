import { getDesktopBridge } from '../desktop/bridge'
import { createAssetThumbnailLoader } from './assetThumbnailLoader'

export const assetThumbnailCache = createAssetThumbnailLoader(() => getDesktopBridge()?.previewCache)
let connected: ReturnType<typeof getDesktopBridge>
let disconnect: Array<() => void> = []

/** One pair of IPC subscriptions for the renderer, not one pair per tile.
 * Keep listening while all consumers are hidden so idle cache records stay valid. */
export function connectAssetThumbnailCache(): void {
  const bridge = getDesktopBridge()
  if (!bridge || bridge === connected) return
  disconnect.forEach(stop => stop())
  connected = bridge
  disconnect = [
    bridge.assets?.onUpdated?.(({ projectId }) => assetThumbnailCache.invalidateProject(projectId)),
    bridge.previewCache?.onInvalidated?.(({ projectId }) => assetThumbnailCache.invalidateProject(projectId)),
  ].filter((stop): stop is () => void => Boolean(stop))
}

if (import.meta.hot) import.meta.hot.dispose(() => disconnect.forEach(stop => stop()))
