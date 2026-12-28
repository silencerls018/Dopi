import { useTranslation } from 'react-i18next'
import { flowLabel } from './assetFlowLabels'
import { useMemo, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { AnalysisDetail } from '../../../electron/shared/drama/projectAnalysis'
import type { AnalysisPublicationMode, AnalysisPublicationReceipt } from '../../../electron/shared/drama/publicationMode'
import type { LibraryDocument, LibrarySession } from './librarySession'
import type { DramaLibrary } from './model'

type Props = {
  task: AnalysisDetail
  session: LibrarySession
  old: LibraryDocument
  incoming: DramaLibrary
  busy: boolean
  perform: (fn: () => Promise<void>) => Promise<void>
  applied: () => void
}

export function ReplaceAnalysis({ task, session, old, incoming, busy, perform, applied }: Props) {
  useTranslation()
  const [mode, setMode] = useState<AnalysisPublicationMode>('append')
  const [receipt, setReceipt] = useState<AnalysisPublicationReceipt>()
  const changes = useMemo(() => {
    const names = new Map(old.library.scenes.map(row => [row.id, row.name]))
    return incoming.scenes.filter(row => names.has(row.id) && names.get(row.id) !== row.name)
      .map(row => ({ id: row.id, before: names.get(row.id), after: row.name }))
  }, [old.library, incoming])
  const before = old.library.assets.filter(a => !a.archived && !a.userDeleted).length
  const after = incoming.assets.filter(a => !a.archived && !a.userDeleted).length
  async function replace() {
    if (mode === 'append' || busy) return
    if (session.snapshot().document !== old || useProjectCanvasStore.getState().projectId !== session.projectId)
      throw new Error(flowLabel('请核对当前项目的最新资产。'))
    const api = getDesktopBridge()?.dramaAssets
    if (!api?.publishAnalysisCards) throw new Error(flowLabel('请重新启动桌面端后再入库。'))
    const result = await api.publishAnalysisCards(session.projectId, task.taskId, task.revision, mode, session.currentRevision())
    setReceipt(result)
    await session.load()
  }
  if (receipt) return <div className="drama-replace">
    <p role="status">{receipt.alreadyPublished ? flowLabel('已采用这份清单，未重复替换。') : flowLabel('整剧已替换。')}
      {flowLabel('现有 ')}{receipt.total}{flowLabel(' 项，保留 ')}{receipt.preservedImages}{flowLabel(' 张图。')}
      {!!receipt.unmatchedCards && flowLabel('有 ') + receipt.unmatchedCards + flowLabel(' 项未匹配，图片可在备份中找回。')}
      {receipt.backupName && <span>{flowLabel('项目备份 · ')}{receipt.backupName}</span>}</p>
    <button onClick={applied} disabled={busy}>{flowLabel('查看资产库')}</button>
  </div>
  return <div className="drama-replace">
    <div className="drama-replace-bar">
      <strong>{flowLabel('整剧替换')}</strong>
      <span>{flowLabel('当前 {0} 项 → 本次 {1} 项', before, after)}</span>
      <button disabled={busy} aria-expanded={mode !== 'append'}
        onClick={() => setMode(mode === 'append' ? 'replace-keep-images' : 'append')}>
        {mode === 'append' ? flowLabel('选择替换方式') : flowLabel('取消替换')}
      </button>
    </div>
    {changes.length > 0 && <details><summary>{changes.length}{flowLabel(' 处同场异名，查看新旧场名')}</summary>
      <div>{changes.map(row => <div key={row.id}>
        {flowLabel('第 ')}{row.id}{flowLabel(' 场　')}{row.before} → {row.after}
      </div>)}</div>
    </details>}
    {mode !== 'append' && <>
      <div className="drama-replace-bar">
        <label><input type="radio" name="drama-replace" checked={mode === 'replace-keep-images'} disabled={busy}
          onChange={() => setMode('replace-keep-images')} /> {flowLabel(' 保留匹配的图片和定稿')}</label>
        <label><input type="radio" name="drama-replace" checked={mode === 'replace'} disabled={busy}
          onChange={() => setMode('replace')} /> {flowLabel(' 全部从新清单开始')}</label>
      </div>
      <p>{flowLabel('先备份，再整体替换原有清单、出场记录和旧提示词。')}
        {mode === 'replace' ? flowLabel('原图留在项目和备份中，新清单不带入任何旧图。') :
          flowLabel('同一资产、同一造型的上传图、候选和定稿将保留。未匹配的图可在备份里找回。')}{flowLabel('本次不生成图片。')}</p>
      <div className="drama-analysis-card-actions">
        <button className="primary" disabled={busy} onClick={() => void perform(replace)}>
          {busy ? flowLabel('正在处理…') : mode === 'replace' ? flowLabel('备份并完全替换') : flowLabel('备份并保图替换')}
        </button>
      </div>
    </>}
  </div>
}
