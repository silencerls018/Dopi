import { useTranslation } from 'react-i18next'
import { flowLabel, flowLocale, flowSource } from './assetFlowLabels'
import { useId, useLayoutEffect, useRef, useState } from 'react'
import { IconChevronRight, IconHistory, IconX } from '@tabler/icons-react'
import type { ProjectAnalysisSummary } from '../../../electron/shared/drama/projectAnalysis'
import { taskStatus, taskTitle } from './analysisTaskText'
import './analysisTaskMenu.css'

export type ResumeAnalysis = (id: string) => Promise<void>
export function ContinueAnalysisButton({ id, resume }: { id: string; resume: ResumeAnalysis }) {
  useTranslation()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function openAssistant() {
    setBusy(true)
    setError('')
    try { await resume(id) }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  return <>
    <button type="button" disabled={busy} onClick={() => void openAssistant()}>{flowLabel('在画布助手继续')}</button>
    {error && <span role="alert">{error}</span>}
  </>
}

const taskDateFormat = (locale: string) => new Intl.DateTimeFormat(locale, {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})

type Props = {
  tasks: ProjectAnalysisSummary[]
  error: string
  open: (id: string) => void
  resume: ResumeAnalysis
  emptyLibrary?: boolean
  hidden?: boolean
}

export function AnalysisTaskMenu({ tasks, error, open, resume, emptyLibrary, hidden }: Props) {
  useTranslation()
  const trigger = useRef<HTMLButtonElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const returning = useRef(false)
  const [expanded, setExpanded] = useState(false)
  const description = useId()
  useLayoutEffect(() => {
    if (hidden) dialog.current?.close()
    else if (returning.current) {
      returning.current = false
      trigger.current?.focus({ preventScroll: true })
    }
  }, [hidden])
  if (!tasks.length && !error) return null

  const dateFormat = taskDateFormat(flowLocale())
  const pending = tasks.filter(t => t.status !== 'published' && !t.supersededByTaskId)
  const ready = pending.filter(t => t.status === 'ready')
  const published = tasks.filter(t => t.status === 'published')
  const older = tasks.filter(t => t.supersededByTaskId)
  const hint = error ? flowLabel('读取失败') : !pending.length ? '' : pending.length === 1
    ? taskStatus(pending[0]) : pending.length + flowLabel(' 待处理')
  function showTask(id: string) {
    returning.current = true
    dialog.current?.close()
    open(id)
  }
  function row(task: ProjectAnalysisSummary) {
    const title = taskTitle(task)
    const state = taskStatus(task)
    return <div key={task.taskId} className="drama-task-entry" role="group" aria-label={title}>
      <button type="button" className="drama-task-open" onClick={() => showTask(task.taskId)}>
        <span className="drama-task-text">
          <strong title={title}>{title}</strong>
          <span data-status={task.supersededByTaskId ? 'history' : task.status}>
            {state} · {task.completed}/{task.total}{task.status === 'ready' && flowLabel(' · 审核工作稿')}
          </span>
          <small>{flowSource(task.promptSource)}{Number.isFinite(task.updatedAt) && ' · ' + dateFormat.format(task.updatedAt)}</small>
        </span>
        <IconChevronRight size={16} aria-hidden="true" />
      </button>
      {task.status === 'collecting' && <ContinueAnalysisButton id={task.taskId} resume={async id => {
        await resume(id)
        dialog.current?.close()
      }} />}
    </div>
  }
  return <>
    <button type="button" className="drama-analysis-trigger" ref={trigger} aria-label={flowLabel('分析任务')} hidden={hidden}
      aria-haspopup="dialog" aria-expanded={expanded} aria-describedby={hint ? description : undefined}
      data-priority={emptyLibrary && !!pending.length || undefined}
      onClick={() => { setExpanded(true); dialog.current?.showModal() }}>
      <IconHistory size={16} aria-hidden="true" />{flowLabel('分析任务')}
      {hint && <span id={description} data-alert={!!error || undefined}>{hint}</span>}
    </button>
    <dialog ref={dialog} className="drama-task-drawer" aria-label={flowLabel('分析任务列表')}
      onCancel={e => { e.preventDefault(); dialog.current?.close() }}
      onClose={() => setExpanded(false)}
      onClick={e => {
        if (e.target === e.currentTarget && e.clientX < e.currentTarget.getBoundingClientRect().left) e.currentTarget.close()
      }}>
      <header>
        <h2>{flowLabel('分析任务')}</h2>
        <button type="button" aria-label={flowLabel('关闭分析任务')} onClick={() => dialog.current?.close()}><IconX size={16} aria-hidden="true" /></button>
      </header>
      {expanded && <div role="navigation" aria-label={flowLabel('对话分析任务')} className="drama-task-entries">
        {error && <p role="alert">{error}</p>}
        {!!pending.length && <section>
          <h3>{flowLabel('待处理 · ')}{pending.length}</h3>
          {ready.map(row)}
          {pending.filter(t => t.status !== 'ready').map(row)}
        </section>}
        {!!published.length && <section><h3>{flowLabel('已入库 · ')}{published.length}</h3>{published.map(row)}</section>}
        {!!older.length && <details>
          <summary>{flowLabel('更早的尝试（')}{older.length}{flowLabel('）')}</summary>
          <p>{flowLabel('同一剧本已有更新的入库结果。这些旧记录仍可查看或继续。')}</p>
          {older.map(row)}
        </details>}
      </div>}
    </dialog>
  </>
}
