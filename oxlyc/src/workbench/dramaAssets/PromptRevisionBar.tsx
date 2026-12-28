import { assetText } from './assetText'
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { IconArrowBackUp, IconArrowRight, IconArrowUp, IconSparkles, IconX } from '@tabler/icons-react'
import { DramaExecutionPicker } from './DramaExecutionPicker'
import { dramaExecutionLabel } from './dramaExecutionSelection'
import { cleanDramaErrorText } from './generation'
import { usePromptRevision } from './PromptRevisionContext'
import { revisionDifference } from './promptRevisionDifference'
import { reviseImagePrompt } from './reviseImagePrompt'
import { StudioPickerRow } from './StudioPickerRow'
import './promptRevisionBar.css'

type Editor = {
  field: RefObject<HTMLTextAreaElement | null>
  text: string
  onEdit: (value: string) => void
  disabled?: boolean
}
type Context = NonNullable<ReturnType<typeof usePromptRevision>>
type Change = { before: string; after: string; diff: ReturnType<typeof revisionDifference> }
type Selection = { start: number; end: number; label: string }

export function PromptRevisionBar({ scopeKey, ...editor }: Editor & { scopeKey: string }) {
  const context = usePromptRevision()
  if (!context) return null
  // Changing the image, source, or language must also retire the in-flight edit and undo stack.
  const key = JSON.stringify([context.projectId, context.canvasId, scopeKey])
  return <RevisionEditor key={key} {...editor} context={context} />
}

function RevisionModel({ context, disabled }: { context: Context; disabled: boolean }) {
  const { execution, projectId, preferences, setExecution } = context
  // Discover installed clients and query availability only when this picker opens.
  return <StudioPickerRow label={assetText('改词模型')} disabled={disabled} value={dramaExecutionLabel(execution)}>
    {dismiss => <DramaExecutionPicker purpose="写词" inlineModels projectId={projectId} preferences={preferences}
      disabled={disabled} value={execution} onAvailabilityChange={() => {}} onResolveDefault={setExecution}
      onChange={value => {
        setExecution(value)
        // Keep the model choices open when the user has just switched agents.
        if (value.kind === 'api' || (value.kind === 'hermes' && execution.kind === 'hermes') ||
          (value.kind === 'native' && execution.kind === 'native' && value.agent === execution.agent)) dismiss()
      }} />}
  </StudioPickerRow>
}

function RevisionEditor({ field, text, onEdit, disabled = false, context }: Editor & { context: Context }) {
  const { projectId, canvasId, preferences, execution, setBlocked } = context
  const [instruction, setInstruction] = useState('')
  const [selection, setSelection] = useState<Selection>()
  const [history, setHistory] = useState<Change[]>([])
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController>(undefined)
  const last = history.at(-1)
  const pending = running || !!instruction.trim()
  const model = JSON.stringify(execution)

  useLayoutEffect(() => {
    if (!pending) return
    setBlocked(true)
    return () => setBlocked(false)
  }, [pending, setBlocked])

  // Capture before focus moves to the instruction field in the independent library window.
  useLayoutEffect(() => {
    const area = field.current
    setSelection(undefined)
    if (!area) return
    const capture = () => {
      const start = area.selectionStart, end = area.selectionEnd
      setSelection(start < end ? { start, end, label: area.value.slice(start, end) } : undefined)
    }
    const events = ['selectionchange', 'select', 'keyup', 'pointerup', 'blur']
    for (const name of events) area.addEventListener(name, capture)
    return () => { for (const name of events) area.removeEventListener(name, capture) }
  }, [field, text])

  useLayoutEffect(() => {
    // A manual edit after a revision becomes a new baseline, not something undo may overwrite.
    if (last && last.after !== text) setHistory([])
  }, [last, text])

  useLayoutEffect(() => {
    if (active.current) {
      active.current = undefined
      setRunning(false)
    }
    setError('')
    return () => active.current?.abort()
  }, [text, model, disabled])

  const cancel = () => {
    active.current?.abort()
    active.current = undefined
    setRunning(false)
    input.current?.focus()
  }
  const clear = () => {
    setError('')
    setInstruction('')
    input.current?.focus()
  }
  const request = async () => {
    if (active.current || disabled || !instruction.trim() || !text.trim()) return
    input.current?.focus()
    const run = new AbortController()
    active.current = run
    setRunning(true)
    setError('')
    try {
      const range = selection && { start: selection.start, end: selection.end }
      const next = await reviseImagePrompt({ projectId, canvasId, preferences, execution, text,
        instruction, range, signal: run.signal })
      if (run.signal.aborted) return
      if (text === next) { setError(assetText('提示词没有变化。')); return }
      setHistory(previous => [...previous.slice(-9), { before: text, after: next, diff: revisionDifference(text, next, range) }])
      onEdit(next)
      setInstruction('')
    } catch (cause) {
      if (!run.signal.aborted) setError(cleanDramaErrorText(cause instanceof Error ? cause.message : String(cause)))
    } finally {
      if (active.current === run) {
        active.current = undefined
        setRunning(false)
      }
    }
  }

  return <div className="prompt-revision" role="group" aria-label={assetText('画布助手改词')} aria-busy={running}
    onKeyDown={event => {
      // The history editor uses a form. Searching the model picker must not submit it.
      if (event.key === 'Enter' && !event.nativeEvent.isComposing && (event.target as Element).matches('input[type=search]')) {
        event.preventDefault()
      }
    }}>
    {last && last.after === text && <div className="prompt-revision-change" role="status">
      <del title={last.diff.removed}>{last.diff.removed || assetText('新增')}</del>
      <IconArrowRight size={14} aria-hidden="true" />
      <ins title={last.diff.inserted}>{last.diff.inserted || assetText('已删除')}</ins>
      <button type="button" disabled={running || disabled} aria-label={assetText('撤销改词')} onClick={() => {
        setHistory(previous => previous.slice(0, -1))
        onEdit(last.before)
      }}><IconArrowBackUp size={15} aria-hidden="true" />{assetText('撤销')}</button>
    </div>}
    <div className="prompt-revision-compose">
      <div className="prompt-revision-line">
        <input ref={input} aria-label={assetText('改词要求')} type="text" value={instruction} autoComplete="off"
          placeholder={selection ? assetText('想怎么改选中的文字？') : assetText('告诉助手怎么改，可先选中文字')}
          disabled={disabled} readOnly={running} onChange={event => { setInstruction(event.target.value); setError('') }}
          onKeyDown={event => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return
            if (event.key === 'Escape' && running) {
              event.preventDefault()
              event.stopPropagation()
              cancel()
              return
            }
            if (event.key !== 'Enter') return
            event.preventDefault()
            event.stopPropagation()
            if (!event.repeat) void request()
          }} />
        {instruction && !running && <button type="button" disabled={disabled} onClick={clear} aria-label={assetText('清空改词要求')}>
          <IconX size={15} aria-hidden="true" />
        </button>}
      </div>
      <div className="prompt-revision-tools">
        {selection ? <button type="button" className="prompt-revision-selection" aria-label={assetText('取消选区')}
          title={selection.label} disabled={disabled || running} onClick={() => {
            field.current?.setSelectionRange(selection.end, selection.end)
            setSelection(undefined)
            input.current?.focus()
          }}>{assetText('仅改选区')}<IconX size={13} aria-hidden="true" /></button>
          : <span><IconSparkles size={16} aria-hidden="true" />{assetText('画布助手')}</span>}
        <RevisionModel context={context} disabled={disabled || running} />
        {running ? <button type="button" className="prompt-revision-submit" onClick={cancel}>{assetText('取消改词')}</button>
          : <button type="button" className="prompt-revision-submit" onClick={() => void request()}
            disabled={disabled || !pending || !text.trim()}>{assetText('改词')}<IconArrowUp size={15} aria-hidden="true" /></button>}
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
  </div>
}
