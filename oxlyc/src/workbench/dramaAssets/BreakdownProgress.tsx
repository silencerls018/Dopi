import { IconAlertCircle, IconCheck, IconClock, IconLoader2 } from '@tabler/icons-react'
import { useEffect, useState } from 'react'
import { dramaExecutionLabel } from './dramaExecutionSelection'
import { getSkillBreakdownTask, useSkillBreakdownTask, type BreakdownPhase, type SkillBreakdownState } from './skillBreakdownTask'

const phases: Record<BreakdownPhase, string> = {
  preparing: '准备剧本与规则', waiting: '等待模型回复', receiving: '正在接收正文',
  checking: '正在核对回复', saving: '正在保存工作稿', validating: '正在校核全剧总表',
}

export function breakdownStatus(job: SkillBreakdownState) {
  switch (job.status) {
    case 'running': return phases[job.phase ?? 'preparing']
    case 'pausing': return '正在暂停'
    case 'paused': return '拆解已暂停'
    case 'preview': return '拆解完成，待核对'
    case 'error': return job.saved?.draft.rejectedReply ? '工作稿已收到，需修正' : '拆解需处理'
    default: return ''
  }
}

function duration(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function BreakdownProgress({ job }: { job: SkillBreakdownState }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  const draft = job.saved?.draft
  const unit = draft?.units[draft.completed]
  const quiet = now - (job.progressAt ?? now)
  const waiting = job.status === 'running' && (job.phase === 'waiting' || job.phase === 'receiving')
  return <div className="breakdown-progress">
    <div className="breakdown-current">
      <span className="breakdown-activity-icon"><IconLoader2 size={25} aria-hidden="true" /></span>
      <div className="breakdown-current-text">
        <strong role="status">{breakdownStatus(job)}</strong>
        <span>{dramaExecutionLabel(job.saved?.execution ?? job.input?.execution)}</span>
      </div>
      <div className="breakdown-elapsed"><small>本次用时</small><time aria-label="本次用时">{duration(now - (job.startedAt ?? now))}</time></div>
    </div>
    <div className="breakdown-readout">
      <span>{job.phase === 'receiving' && job.status === 'running' ? '本次回复' : job.progress}</span>
      {job.replyCharacters !== undefined && <strong>已收到 {job.replyCharacters.toLocaleString()} 字符</strong>}
    </div>
    {draft && <div className="breakdown-segments">
      <div><strong>{unit ? `第 ${draft.completed + 1} 段 · ${unit.label}` : '全部分段已保存'}</strong><span>已保存 {draft.completed} / {draft.units.length} 段</span></div>
      <progress aria-label="已保存分段" value={draft.completed} max={draft.units.length} />
    </div>}
    <div className="breakdown-last-event"><IconClock size={14} aria-hidden="true" />
      {waiting && quiet >= 30_000 ? `已连续 ${Math.floor(quiet / 1000)} 秒未收到新进展，可在后台继续等待。`
        : job.progressAt ? '最近状态更新 ' + new Date(job.progressAt).toLocaleTimeString() : '正在启动'}
    </div>
  </div>
}

export function BreakdownTaskNotice({ projectId, open }: { projectId: string; open: () => void }) {
  const job = useSkillBreakdownTask(getSkillBreakdownTask(projectId))
  if (job.status === 'idle') return null
  const active = job.status === 'running' || job.status === 'pausing'
  const Icon = active ? IconLoader2 : job.status === 'preview' ? IconCheck : job.status === 'error' ? IconAlertCircle : IconClock
  const draft = job.saved?.draft
  return <div className="drama-analysis-tasks breakdown-notice">
    <Icon size={17} aria-hidden="true" className={active ? 'motion-safe:animate-spin' : undefined} />
    <strong role="status">{breakdownStatus(job)}</strong>
    {draft && <span>已保存 {draft.completed} / {draft.units.length} 段</span>}
    <button onClick={open}>{job.status === 'preview' ? '查看拆解结果' : job.status === 'error' ? '查看原因' : '查看拆解进度'}</button>
  </div>
}
