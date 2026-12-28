import { assetText } from './assetText'
import { useCallback, useState, useSyncExternalStore } from 'react'
import { isProductionAsset } from '../../../electron/shared/drama/productionRules'
import { canRetryDramaAsset } from './generation'
import { waitingDramaAssets, watchWaitingDramaAssets, stopWaitingDramaAssets } from './generationQueue'
import { useActiveDramaGenerationAssets, type LibraryDocument, type LibrarySession } from './librarySession'
import { removeDramaBatchItems, resumeDramaImageBatch } from './generationBatchPersistence'

export function DramaBatchControls({ session, doc, assetIds, onRetry }: {
  session: LibrarySession; doc: LibraryDocument; assetIds?: readonly string[]; onRetry: (ids: string[]) => void
}) {
  const { projectId } = session
  const [message, setMessage] = useState('')
  const [action, setAction] = useState('')
  const subscribe = useCallback((notify: () => void) => watchWaitingDramaAssets(projectId, notify), [projectId])
  const waiting = useSyncExternalStore(subscribe, () => waitingDramaAssets(projectId))
  const active = useActiveDramaGenerationAssets(projectId)
  const scope = assetIds && new Set(assetIds)
  const queued = [...waiting.keys()].filter(id => !scope || scope.has(id))
  const batches = Object.values(doc.generationBatches ?? {})
  const covered = new Map(batches.flatMap(batch => batch.remaining.map(id => [id, batch.id] as const)))
  const visible = batches.filter(batch => batch.remaining.some(id => !scope || scope.has(id)))
  const failed = doc.library.assets.filter(asset => (!scope || scope.has(asset.id)) && !active?.has(asset.id) &&
    (!covered.has(asset.id) || doc.generation[asset.id]?.batchId === covered.get(asset.id)) &&
    isProductionAsset(asset) && canRetryDramaAsset(doc.generation[asset.id])).map(asset => asset.id)
  const run = async (id: string, operation: () => Promise<unknown>) => {
    setAction(id)
    setMessage('')
    try { await operation() } catch (error) { setMessage(error instanceof Error ? error.message : String(error)) }
    finally { setAction('') }
  }
  if (!queued.length && !failed.length && !visible.length && !message) return null
  return <div role="group" aria-label={assetText('生图批次操作')} className="drama-batch-selection-tools">
    {visible.map(batch => {
      const running = batch.remaining.some(id => active?.has(id))
      const first = batch.remaining[0]
      const name = doc.library.assets.find(asset => asset.id === first)?.name ?? first
      return <span key={batch.id}>
        <span role="status">{running ? assetText('正在出图') : assetText('生图进度已保存')} {assetText('· 剩余')} {batch.remaining.length}/{batch.total} {assetText('项')}</span>
        <span className="drama-batch-asset-name" title={name}>{name}</span>
        {!running && <>
          <button type="button" disabled={!!action} onClick={() => void run(batch.id, async () => {
            const result = await resumeDramaImageBatch(session, batch.id)
            const issue = result?.blocked[0]?.reason
            if (issue) setMessage(issue)
            else if (result?.failed.length || result?.partial.length) setMessage(assetText('本项出图中断，批次已保存。可查看资产详情后继续。'))
          })}>{assetText('继续本批出图')}</button>
          <button type="button" disabled={!!action} onClick={() => void run(batch.id, () =>
            session.update(current => removeDramaBatchItems(current!, batch.id, new Set(batch.remaining))))}>{assetText('结束此批次')}</button>
        </>}
      </span>
    })}
    {!!queued.length && <button type="button" onClick={() => {
      const stopped = stopWaitingDramaAssets(projectId, queued)
      if (!stopped.size) return
      void run('stop', () => session.update(current => Object.keys(current!.generationBatches ?? {})
        .reduce((next, id) => removeDramaBatchItems(next, id, stopped), current!)))
    }}>{assetText('停止未开始的资产（')}{queued.length}）</button>}
    {!!failed.length && <button type="button" onClick={() => onRetry(failed)}>{assetText('重试失败项（')}{failed.length}）</button>}
    {message && <span role="status">{message}</span>}
  </div>
}
