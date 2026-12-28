import { uiText } from '../../../electron/i18n/uiText'
import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

const inputClass = 'w-full min-w-0 rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper p-2 text-body-sm text-oxlyc-ink'
export const musicInputClass = `mt-2 ${inputClass}`

export function MusicApiKeyField({ headingId, title, label, configured, value, onChange, children }: {
  headingId: string
  title: string
  label: string
  configured: boolean
  value: string | undefined
  onChange: (value: string | undefined) => void
  children: ReactNode
}): React.JSX.Element {
  useTranslation()
  const [showHelp, setShowHelp] = useState(false)
  const helpId = useId()
  const clearing = value === ''
  return <>
    <div className="flex flex-wrap items-center gap-2">
      <h2 id={headingId} className="text-body font-medium">{title}</h2>
      <span role="status" className="text-caption text-oxlyc-ink-60">
        {clearing ? uiText('keyWillBeRemovedOnSave') : value ? uiText('newKeyPendingSave') : configured ? uiText('configured') : null}
      </span>
      <button type="button" className="ml-auto text-body-sm text-oxlyc-accent" aria-expanded={showHelp} aria-controls={helpId}
        onClick={() => setShowHelp(!showHelp)}>{showHelp ? uiText('musicHideKeyHelp') : uiText('musicKeyHelp')}</button>
    </div>
    <div id={helpId} hidden={!showHelp} className="text-body-sm leading-relaxed text-oxlyc-ink-60">{children}</div>
    <div className="flex items-center gap-3">
      <input aria-label={label} type="password" autoComplete="off" spellCheck={false} className={inputClass}
        value={value || ''} placeholder={configured && !clearing ? uiText('savedLeaveBlankToKeepTheExistingKey') : uiText('musicPasteKey')}
        onChange={(e) => onChange(e.target.value || undefined)} />
      {configured && <button type="button" className="shrink-0 text-body-sm text-oxlyc-accent"
        aria-label={clearing ? uiText('undoClear') : uiText('clear', { value1: label })}
        onClick={() => onChange(clearing ? undefined : '')}>{clearing ? uiText('undoClear') : uiText('musicClearKey')}</button>}
    </div>
  </>
}
