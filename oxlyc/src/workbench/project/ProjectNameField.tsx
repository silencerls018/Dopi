import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../utils/cn'
import { usePendingProjectName } from './projectRenameState'

export type RenameProject = (name: string) => void | Promise<void>

export function ProjectNameField({ projectId, name, onRename, library = false }: {
  projectId: string
  name: string
  onRename?: RenameProject
  library?: boolean
}) {
  const { t } = useTranslation()
  const [initialName, setInitialName] = useState<string | null>(null)
  const pending = usePendingProjectName(projectId)
  const displayName = pending ?? name
  const cancel = useRef(false)
  const returnFocus = useRef(false)
  const label = t('library.renameProject', { name: displayName })
  const hint = pending !== undefined ? t('appBar.projectRenamePending')
    : t(library ? 'library.renameHint' : 'appBar.renameProjectFolder')
  const width = library ? 'block w-full text-body-sm font-medium text-oxlyc-ink' : 'max-w-[min(22vw,240px)] text-caption text-workbench-muted'
  if (!onRename) return <span className={cn(width, 'truncate')} title={name}>{name}</span>

  function start() {
    cancel.current = false
    setInitialName(displayName)
  }

  function finish(value: string) {
    setInitialName(null)
    const next = value.trim()
    if (cancel.current || !next || next === initialName || next === displayName) return
    void onRename?.(next)
  }

  return initialName !== null ? <input
    type="text" aria-label={label} defaultValue={initialName} autoFocus spellCheck={false}
    className={cn(width, 'app-no-drag rounded-oxlyc-sm border border-oxlyc-accent bg-oxlyc-paper px-1.5 py-0.5 text-oxlyc-ink outline-none')}
    size={library ? undefined : Math.max(12, initialName.length)}
    onFocus={event => event.currentTarget.select()}
    onClick={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()}
    onKeyDown={event => {
      event.stopPropagation()
      if (event.nativeEvent.isComposing || event.keyCode === 229 || !['Enter', 'Escape'].includes(event.key)) return
      event.preventDefault()
      cancel.current = event.key === 'Escape'
      returnFocus.current = true
      event.currentTarget.blur()
    }}
    onBlur={event => finish(event.currentTarget.value)}
  /> : <button
    type="button" aria-label={label} aria-busy={pending !== undefined} aria-description={pending !== undefined ? hint : undefined}
    title={displayName + ' · ' + hint}
    className={cn(width, 'app-no-drag truncate rounded-oxlyc-sm border-0 bg-transparent text-left font-inherit cursor-text hover:bg-workbench-hover focus-visible:outline-oxlyc-accent', library ? 'p-0' : 'px-1.5 py-1',
      pending !== undefined && 'underline decoration-dotted underline-offset-4')}
    ref={button => {
      if (button && returnFocus.current) {
        returnFocus.current = false
        button.focus({ preventScroll: true })
      }
    }}
    onClick={event => {
      event.stopPropagation()
      if (!library || event.detail === 0) start()
    }}
    onDoubleClick={event => { event.stopPropagation(); start() }}
  >{displayName}</button>
}
