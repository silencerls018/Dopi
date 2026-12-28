import { assetText } from './assetText'
import { useTranslation } from 'react-i18next'
import { IconBooks, IconCheck, IconClock, IconInfoCircle, IconLoader2 } from '@tabler/icons-react'
import { breakdownStatus, savedBreakdownProgress } from './breakdownStatus'
import { useEffect, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { DRAMA_OPEN_EVENT } from '../../../electron/shared/dramaAnalysisTool'
import { getSkillBreakdownTask, useSkillBreakdownTask } from './skillBreakdownTask'

export function DramaAssetsEntry({ projectId }: { projectId: string }) {
  useTranslation()
  const open = (openSkill = false) => window.dispatchEvent(new CustomEvent(DRAMA_OPEN_EVENT, { detail: { projectId, openSkill } }))
  const job = useSkillBreakdownTask(getSkillBreakdownTask(projectId))
  const idle = job.status === 'idle' ? job : null
  const [savedFor, setSavedFor] = useState<{ projectId: string; job: typeof job } | null>(null)
  useEffect(() => {
    if (!idle) return
    let live = true
    void getDesktopBridge()?.dramaAssets?.hasPendingDraft?.(projectId).then(pending => {
      if (live) setSavedFor(pending ? { projectId, job: idle } : null)
    }).catch(() => {})
    return () => { live = false }
  }, [projectId, idle])
  const draft = job.saved?.draft
  const taskText = {
    idle: idle && savedFor?.projectId === projectId && savedFor.job === idle ? assetText('查看暂存拆解') : '',
    running: breakdownStatus(job) + (draft ? ' · ' + savedBreakdownProgress(draft) : ''),
    pausing: assetText('正在暂停'),
    paused: assetText('拆解已暂停'),
    error: breakdownStatus(job),
    preview: assetText('查看拆解结果'),
  }[job.status]
  const taskLabel = idle || job.status === 'preview' ? taskText : assetText('查看拆解进度')
  const active = job.status === 'running' || job.status === 'pausing'
  const StatusIcon = active ? IconLoader2 : job.status === 'preview' ? IconCheck : job.status === 'error' ? IconInfoCircle : IconClock
  return (
    <>
      <button
        type="button"
        className="drama-entry"
        title={assetText('全剧资产库')}
        aria-label={assetText('全剧资产库')}
        onClick={() => open()}
      >
        <IconBooks size={16} aria-hidden="true" />
        <span>{assetText('全剧资产库')}</span>
      </button>
      {taskText && (
        <button
          type="button"
          className="drama-entry-task"
          title={job.progress || job.error || taskText}
          aria-label={taskLabel}
          onClick={() => open(true)}
        >
          <StatusIcon size={15} aria-hidden="true" className={active ? 'motion-safe:animate-spin text-oxlyc-accent' : undefined} />
          <span className="truncate">{taskText}</span>
        </button>
      )}
    </>
  )
}
