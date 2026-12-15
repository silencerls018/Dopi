import { IconAlertCircle, IconCheck, IconClock, IconLoader2 } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { breakdownStatus, savedBreakdownProgress, nextAssetLabel } from './breakdownStatus'
import { dramaExecutionLabel } from './dramaExecutionSelection'
import { getSkillBreakdownTask, useSkillBreakdownTask, type SavedRun, type SkillBreakdownState } from './skillBreakdownTask'

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const hours = Math.floor(seconds / 3600)
  const minutesAndSeconds = [Math.floor(seconds / 60) % 60, seconds % 60]
  return (hours ? [hours, ...minutesAndSeconds] : minutesAndSeconds).map(n => String(n).padStart(2, '0')).join(':')
}

export function BreakdownProgress({ job }: { job: SkillBreakdownState }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const draft = job.saved?.draft
  const unit = draft?.units[draft.completed]
  const writing = draft?.assetWriting
  const quiet = now - (job.progressAt ?? now)
  const waiting = job.status === 'running' && (job.phase === 'waiting' || job.phase === 'receiving')
  const execution = job.input?.execution ?? job.saved?.execution
  const lastEvent = waiting && quiet >= 30_000 ? `距上次状态更新 ${duration(quiet)}。可继续等待，也可手动暂停。`
    : job.progressAt ? '最近状态更新 ' + new Date(job.progressAt).toLocaleTimeString() : '正在启动'
  return <div className="breakdown-progress">
    <div className="breakdown-current">
      <span className="breakdown-activity-icon"><IconLoader2 size={25} aria-hidden="true" /></span>
      <div className="breakdown-current-text">
        <strong role="status">{breakdownStatus(job)}</strong>
        <span>{dramaExecutionLabel(execution)}</span>
      </div>
      <div className="breakdown-elapsed"><small>本次用时</small><time aria-label="本次用时">{duration(now - (job.startedAt ?? now))}</time></div>
    </div>
    <div className="breakdown-readout">
      <span>{job.phase === 'receiving' && job.status === 'running' ? '本次回复' : job.progress}</span>
      {job.replyCharacters !== undefined && <strong>已收到 {job.replyCharacters.toLocaleString()} 字符</strong>}
    </div>
    {draft && <div className="breakdown-segments">
      <div><strong>{writing ? (writing.completed < writing.total ? nextAssetLabel(writing) : '提示词已准备好')
        : unit ? `第 ${draft.completed + 1} 段 · ${unit.label}` : '全部分段已保存'}</strong><span>{savedBreakdownProgress(draft)}</span></div>
      {writing ? writing.total > 0 && <progress aria-label="已保存资产提示词" value={writing.completed} max={writing.total} />
        : <progress aria-label="已保存分段" value={draft.completed} max={draft.units.length} />}
    </div>}
    <div className="breakdown-last-event"><IconClock size={14} aria-hidden="true" />
      {lastEvent}
    </div>
  </div>
}

export function BreakdownTaskNotice({ projectId, open }: { projectId: string; open: () => void }) {
  const job = useSkillBreakdownTask(getSkillBreakdownTask(projectId))
  // A new renderer has no live task. Keep only the small display summary of the disk checkpoint here.
  const [restored, setRestored] = useState<{ projectId: string; job: SkillBreakdownState; message: string }>()
  useEffect(() => {
    if (job.status !== 'idle') return
    let live = true
    void getDesktopBridge()?.dramaAssets?.readDraft?.(projectId).then(({ value }) => {
      const draft = (value as SavedRun | null)?.draft
      if (live && draft?.version === 1 && Array.isArray(draft.units)) {
        const writing = draft.assetWriting
        const next = writing && writing.completed < writing.total ? '，待写' + nextAssetLabel(writing) : ''
        setRestored({ projectId, job, message: savedBreakdownProgress(draft) + next })
      }
    }).catch(() => {})
    return () => { live = false }
  }, [projectId, job])
  const cold = job.status === 'idle' && restored?.projectId === projectId && restored.job === job ? restored : undefined
  if (job.status === 'idle' && !cold) return null
  const active = job.status === 'running' || job.status === 'pausing'
  const Icon = active ? IconLoader2 : job.status === 'preview' ? IconCheck : job.status === 'error' ? IconAlertCircle : IconClock
  const draft = job.saved?.draft
  return <div className="drama-analysis-tasks breakdown-notice">
    <Icon size={17} aria-hidden="true" className={active ? 'motion-safe:animate-spin' : undefined} />
    <strong role="status">{cold ? '上次分析已保存' : breakdownStatus(job)}</strong>
    {cold ? <span>{cold.message}</span> : draft && <span>{savedBreakdownProgress(draft)}</span>}
    <button onClick={open}>{cold || job.status === 'paused' ? '继续上次分析' : job.status === 'preview' ? '查看拆解结果' : job.status === 'error' ? '查看原因' : '查看拆解进度'}</button>
  </div>
}
