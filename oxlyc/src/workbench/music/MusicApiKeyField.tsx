import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'

export const musicInputClass = 'mt-2 w-full rounded-oxlyc-sm border border-oxlyc-line bg-oxlyc-paper p-2 text-body-sm text-oxlyc-ink'

export function MusicApiKeyField({ label, configured, value, onChange }: {
  label: string
  configured: boolean
  value: string | undefined
  onChange: (value: string | undefined) => void
}): JSX.Element {
  useTranslation()
  return <div>
    <label className="block text-body-sm">
      {label}
      <input type="password" autoComplete="off" spellCheck={false} className={musicInputClass}
        value={value || ''} placeholder={configured ? uiText('savedLeaveBlankToKeepTheExistingKey') : uiText('paste', { value1: label })}
        onChange={(e) => onChange(e.target.value || undefined)} />
    </label>
    <div className="mt-2 flex items-center justify-between gap-2 text-caption text-oxlyc-ink-60">
      <span>{value === '' ? uiText('keyWillBeRemovedOnSave') : value ? uiText('newKeyPendingSave') : configured ? uiText('configured') : uiText('notConfigured')}</span>
      {configured && <button type="button" className="text-oxlyc-accent"
        onClick={() => onChange(value === '' ? undefined : '')}>{value === '' ? uiText('undoClear') : uiText('clear', { value1: label })}</button>}
    </div>
  </div>
}
