import { useSyncExternalStore } from 'react'
import useSWR from 'swr'
import { analysisDeliveryStatus } from '../../../../electron/shared/drama/projectAnalysis'
import { getDesktopBridge } from '../../../desktop/bridge'
import { getLibrarySession } from '../../dramaAssets/librarySession'

/** Older receipts store just the segment counts. Only the project can confirm a later import. */
export function DramaAnalysisDelivery({ projectId, taskId, receipt }: { projectId: string; taskId: string; receipt: string }) {
  const { data } = useSWR(['canvas-drama-deliveries', projectId], ([, id]) => getDesktopBridge()?.dramaAssets?.analyses(id))
  const task = data?.find(item => item.taskId === taskId)
  const session = getLibrarySession(projectId)
  const applied = useSyncExternalStore(session.subscribe,
    () => session.snapshot().document?.appliedAnalysisTasks?.includes(taskId) === true, () => false)
  const current = analysisDeliveryStatus(applied ? 'published' : task?.status)
  const published = applied || task?.status === 'published'
  const summary = published && receipt.includes('已入库，') ? receipt.split(' · ').at(-1) : undefined
  return <section className="canvas-chat__notice" role="note" aria-label="拆解交稿回执">
    <strong>{current ? '全剧资产库当前状态' : '拆解交稿回执'}</strong>
    <p>{summary ?? current ?? receipt}</p>
  </section>
}
