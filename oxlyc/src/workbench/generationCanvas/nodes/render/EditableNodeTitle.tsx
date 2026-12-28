/**
 * v0.8: 节点标题 inline 编辑组件。
 *
 * - 默认显示文本（如空显示 placeholder 灰字）。
 * - 单击进入编辑态（autoFocus + selectAll）。
 * - 失焦 / Enter → 保存。Escape → 撤销。
 * - 阻止外层 React Flow 节点拖动事件（pointer / mouse / click）。
 */
import React from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../utils/cn'
import { renameCanvasNode } from '../renameCanvasNode'
import { useProjectCanvasStore } from '../../../project/projectCanvasStore'

type Props = {
  nodeId: string
  value: string
  placeholder?: string
  className?: string
}

export function EditableNodeTitle({ nodeId, value, placeholder, className }: Props): React.JSX.Element {
  const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
  return <InlineEditableTitle value={value} placeholder={placeholder} className={className}
    onSave={title => {
      const current = useProjectCanvasStore.getState()
      if (current.projectId === projectId && current.activeCanvasId === activeCanvasId) {
        renameCanvasNode(nodeId, title)
      }
    }} />
}

type InlineTitleProps = Omit<Props, 'nodeId'> & {
  onSave: (value: string) => void
  beginEditing?: boolean
  onFinish?: () => void
  label?: string
}

export function InlineEditableTitle({ value, placeholder, className, onSave, beginEditing, onFinish, label }: InlineTitleProps): React.JSX.Element {
  const { t } = useTranslation()
  const resolvedPlaceholder = placeholder ?? t('generationCommon.node.unnamed')
  const [editing, setEditing] = React.useState(false)
  React.useEffect(() => { if (beginEditing) setEditing(true) }, [beginEditing])

  const handleStart = React.useCallback((e: React.MouseEvent) => {
    e.stopPropagation()
    setEditing(true)
  }, [])

  if (editing) {
    return <TitleInput value={value} placeholder={resolvedPlaceholder} className={className}
      label={label ?? t('generationCommon.node.editName')} onSave={onSave}
      onFinish={() => { setEditing(false); onFinish?.() }} />
  }

  const isEmpty = !value || value.trim().length === 0
  return (
    <span
      role="button" tabIndex={0} aria-label={label}
      onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setEditing(true) } }}
      onDoubleClick={e => e.stopPropagation()}
      onClick={handleStart}
      onMouseDown={(e) => e.stopPropagation()}
      title={`${isEmpty ? resolvedPlaceholder : value} · ${t('generationCommon.node.editName')}`}
      className={cn(
        'min-w-0 flex-1 whitespace-nowrap cursor-text select-none',
        'text-body-sm font-semibold',
        isEmpty ? 'text-oxlyc-ink-40 italic' : 'text-oxlyc-ink',
        'hover:bg-oxlyc-ink-05 rounded-oxlyc-sm -mx-1 px-1 transition-colors',
        className,
      )}
    >
      {isEmpty ? resolvedPlaceholder : value}
    </span>
  )
}

function focusTitle(input: HTMLInputElement | null) {
  if (!input) return
  input.focus({ preventScroll: true })
  input.select()
}

function TitleInput({ value, placeholder, className, label, onSave, onFinish }: InlineTitleProps) {
  // Keep native selection, IME and undo local to the input while the graph or its media update.
  const session = React.useRef({ initial: value, save: onSave, finished: false }).current
  const finish = (draft?: string) => {
    if (session.finished) return
    session.finished = true
    if (draft !== undefined && draft !== session.initial && draft.trim() !== value) session.save(draft.trim())
    onFinish?.()
  }
  return <input ref={focusTitle} defaultValue={session.initial} aria-label={label} placeholder={placeholder}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onMouseDown={event => event.stopPropagation()} onPointerDown={event => event.stopPropagation()}
    onBlur={event => finish(event.currentTarget.value)}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
      if (event.key === 'Enter' || event.key === 'Escape') {
        event.preventDefault()
        finish(event.key === 'Enter' ? event.currentTarget.value : undefined)
      }
    }}
    className={cn('min-w-0 flex-1 outline-none border-0 bg-transparent p-0', 'text-body-sm font-semibold text-oxlyc-ink', className)} />
}
