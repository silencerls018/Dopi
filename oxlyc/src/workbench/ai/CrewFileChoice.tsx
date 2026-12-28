import { uiText } from '../../../electron/i18n/uiText'
import React from 'react'
import { useTranslation } from 'react-i18next'
import { WorkbenchButton } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import type { CrewFileAnswer, CrewFileQuestion } from '../../desktop/crewFileChoiceBridgeTypes'

export function CrewFileChoiceCard({ question, onAnswer }: {
  question: CrewFileQuestion
  onAnswer: (answer: CrewFileAnswer) => Promise<{ ok: boolean; error?: string }>
}): React.JSX.Element {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const [location, setLocation] = React.useState('')
  const [enterLocation, setEnterLocation] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [answered, setAnswered] = React.useState(false)
  const [error, setError] = React.useState('')
  const locked = React.useRef(false)
  const submit = async (choice: CrewFileAnswer['choice']) => {
    if (locked.current || answered || (choice === 'have' && !location.trim())) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const result = await onAnswer({ id: question.id, projectId: question.projectId, choice, location })
      if (result.ok) setAnswered(true)
      else setError(result.error || (zh ? '提交失败，请重试' : 'Could not submit. Please retry.'))
    } catch { setError(zh ? '提交失败，请重试' : 'Could not submit. Please retry.') }
    finally { locked.current = false; setBusy(false) }
  }
  const style = 'rounded-oxlyc border border-oxlyc-line px-3 py-2 text-body-sm hover:bg-oxlyc-ink-05 disabled:opacity-45'
  return <fieldset disabled={busy || answered} className="m-2 min-w-0 rounded-oxlyc border border-oxlyc-line p-3 text-oxlyc-ink" data-crew-file-choice={question.id}>
    <legend className="px-1 text-body-sm">{zh ? uiText('theDirectorNeedsYourChoice') : uiText('theDirectorNeedsYourChoice2')}</legend>
    <p className="break-words text-body-sm">{question.purpose}</p>
    <div className="mt-2 flex flex-wrap gap-2">
      <WorkbenchButton className={style} onClick={() => setEnterLocation(true)}>{zh ? uiText('availableEnterLocation') : uiText('availableEnterLocation2')}</WorkbenchButton>
      <WorkbenchButton className={style} onClick={() => void submit('missing')}>{zh ? uiText('notAvailable') : uiText('notAvailable2')}</WorkbenchButton>
      <WorkbenchButton className={style} onClick={() => void submit('skip')}>{zh ? uiText('skipThisStep') : uiText('skipThisStep2')}</WorkbenchButton>
    </div>
    {enterLocation ? <form className="mt-2 flex gap-2" onSubmit={event => { event.preventDefault(); void submit('have') }}>
      <input autoFocus aria-label={zh ? uiText('fileOrFolderLocation') : uiText('fileOrFolderLocation2')} value={location} maxLength={2000}
        onChange={event => setLocation(event.target.value)} placeholder={zh ? uiText('pasteAFileOrFolderPath') : uiText('pasteAFileOrFolderPath2')}
        className="min-w-0 flex-1 rounded-oxlyc border border-oxlyc-line bg-oxlyc-paper p-2 text-body-sm" />
      <WorkbenchButton type="submit" className={style} disabled={!location.trim() || busy || answered}>{zh ? uiText('continue') : uiText('continue2')}</WorkbenchButton>
    </form> : null}
    <p className="mt-2 text-micro text-oxlyc-ink-60">{answered ? (zh ? '已回答，导演将继续处理' : 'Answered. The director will continue.')
      : (zh ? '等待你的选择，当前任务不会继续请求模型。' : 'Waiting for your choice. This task will make no further model requests.')}</p>
    {error ? <p role="alert" className="mt-2 break-words text-body-sm">{error}</p> : null}
  </fieldset>
}

export function CrewFileChoices({ projectId }: { projectId: string }): React.JSX.Element | null {
  const [snapshot, setSnapshot] = React.useState<{ projectId: string; questions: CrewFileQuestion[] } | null>(null)
  React.useEffect(() => {
    const api = getDesktopBridge()?.crewFileChoice
    if (!api || !projectId) return
    let cancelled = false
    let polling = false
    const poll = async () => {
      if (cancelled || polling) return
      polling = true
      try {
        const result = await api.list(projectId)
        if (!cancelled) setSnapshot({ projectId, questions: result.ok ? result.questions : [] })
      } catch { if (!cancelled) setSnapshot({ projectId, questions: [] }) }
      finally { polling = false }
    }
    void poll()
    const timer = window.setInterval(poll, 2000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [projectId])
  if (snapshot?.projectId !== projectId || !snapshot.questions.length) return null
  return <div className="max-h-72 overflow-y-auto" aria-live="polite">
    {snapshot.questions.map(question => <CrewFileChoiceCard key={`${projectId}:${question.id}`} question={question}
      onAnswer={async answer => {
        const api = getDesktopBridge()?.crewFileChoice
        return api ? api.answer(answer) : { ok: false, error: 'Desktop connection unavailable' }
      }} />)}
  </div>
}
