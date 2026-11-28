import { useCallback, useSyncExternalStore } from 'react'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { canRetryDramaAsset } from './generation'
import { waitingDramaAssets, watchWaitingDramaAssets, stopWaitingDramaAssets } from './generationQueue'
import { useActiveDramaGenerationAssets, type LibraryDocument } from './librarySession'

export function DramaBatchControls({ projectId, doc, assetIds, onRetry }: {
  projectId: string; doc: LibraryDocument; assetIds?: readonly string[]; onRetry: (ids: string[]) => void
}) {
  const subscribe = useCallback((notify: () => void) => watchWaitingDramaAssets(projectId, notify), [projectId])
  const waiting = useSyncExternalStore(subscribe, () => waitingDramaAssets(projectId))
  const active = useActiveDramaGenerationAssets(projectId)
  const scope = assetIds && new Set(assetIds)
  const queued = [...waiting.keys()].filter(id => !scope || scope.has(id))
  const failed = doc.library.assets.filter(asset => (!scope || scope.has(asset.id)) && !active?.has(asset.id) &&
    isProductionAsset(asset) && canRetryDramaAsset(doc.generation[asset.id])).map(asset => asset.id)
  if (!queued.length && !failed.length) return null
  return <div role="group" aria-label="生图批次操作" className="drama-batch-selection-tools">
    {!!queued.length && <button type="button" onClick={() => stopWaitingDramaAssets(projectId, queued)}>停止未开始的资产（{queued.length}）</button>}
    {!!failed.length && <button type="button" onClick={() => onRetry(failed)}>重试失败项（{failed.length}）</button>}
  </div>
}
