import { IconBooks, IconCheck, IconClock, IconInfoCircle, IconLoader2 } from '@tabler/icons-react'
import { breakdownStatus, savedBreakdownProgress } from './breakdownStatus'
import { useEffect, useState } from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { DRAMA_OPEN_EVENT } from '../../../electron/shared/dramaAnalysisTool'
import { getSkillBreakdownTask, useSkillBreakdownTask } from './skillBreakdownTask'

export function DramaAssetsEntry({ projectId }: { projectId: string }) {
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
    idle: idle && savedFor?.projectId === projectId && savedFor.job === idle ? '查看暂存拆解' : '',
    running: breakdownStatus(job) + (draft ? ' · ' + savedBreakdownProgress(draft) : ''),
    pausing: '正在暂停',
    paused: '拆解已暂停',
    error: breakdownStatus(job),
    preview: '查看拆解结果',
  }[job.status]
  const taskLabel = idle || job.status === 'preview' ? taskText : '查看拆解进度'
  const active = job.status === 'running' || job.status === 'pausing'
  const StatusIcon = active ? IconLoader2 : job.status === 'preview' ? IconCheck : job.status === 'error' ? IconInfoCircle : IconClock
  return (
    <>
      <button
        type="button"
        className="drama-entry inline-flex h-8 shrink-0 items-center justify-center gap-1 border-0 border-l border-oxlyc-line bg-transparent px-2 text-caption text-oxlyc-ink-60 hover:bg-workbench-hover"
        title="全剧资产库"
        aria-label="全剧资产库"
        onClick={() => open()}
      >
        <IconBooks size={16} aria-hidden="true" />
        <span className="canvas-scene-switcher__create-label">全剧资产库</span>
      </button>
      {taskText && (
        <button
          type="button"
          className="drama-task-entry inline-flex h-8 shrink-0 items-center justify-center gap-1 whitespace-nowrap border-0 border-l border-oxlyc-line bg-transparent px-2 text-caption text-oxlyc-ink hover:bg-workbench-hover"
          title={job.progress || job.error || taskText}
          aria-label={taskLabel}
          onClick={() => open(true)}
        >
          <StatusIcon size={15} aria-hidden="true" className={active ? 'motion-safe:animate-spin text-oxlyc-accent' : undefined} />
          <span className="canvas-scene-switcher__create-label">{taskText}</span>
        </button>
      )}
    </>
  )
}
