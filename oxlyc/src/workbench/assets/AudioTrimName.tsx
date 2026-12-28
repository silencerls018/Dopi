import React from 'react'
import { useTranslation } from 'react-i18next'
import { DesignTextInput, OxlycSelect } from '../../design'
import { getDesktopBridge } from '../../desktop/bridge'
import { getLibrarySession, useLibraryState } from '../dramaAssets/librarySession'
import { AUDIO_NAME_LIMIT, audioTrimCharacters, characterVoiceName } from './audioTrimCharacters'

function useCharacterNames(projectId: string) {
  const session = getLibrarySession(projectId)
  const { document, error } = useLibraryState(session)
  React.useEffect(() => {
    if (projectId && getDesktopBridge()?.dramaAssets?.read) void session.load('publication')
  }, [session, projectId])
  return React.useMemo(() => {
    if (!document || error) return []
    // An incomplete legacy character record must never prevent manual trimming.
    try { return audioTrimCharacters(document) } catch { return [] }
  }, [document, error])
}

export function AudioTrimName({ projectId, name, onChange, disabled }: {
  projectId: string; name: string; onChange: (value: string) => void; disabled: boolean
}) {
  const { t } = useTranslation()
  const characters = useCharacterNames(projectId)
  const [host, setHost] = React.useState<HTMLDivElement | null>(null)
  const [selection, select] = React.useState('')
  const [suggestion, suggest] = React.useState('')
  const manual = React.useRef<string>(undefined)
  const options = React.useMemo(() => [
    { value: 'manual', label: t('assetLibrary.trim.manual') },
    ...characters.map(label => ({ value: 'role:' + label, label })),
  ], [characters, t])
  const voiceName = (character: string) => characterVoiceName(character, t('assetLibrary.trim.voiceSuffix'))
  const apply = (character: string) => {
    select('role:' + character)
    suggest('')
    onChange(voiceName(character))
  }
  const choose = (value: string) => {
    if (value === 'manual') {
      select('manual')
      suggest('')
      if (manual.current !== undefined) onChange(manual.current)
      host?.querySelector('input')?.focus()
      return
    }
    const character = value.slice('role:'.length)
    if (selection === 'manual' && manual.current?.trim() && name !== voiceName(character)) {
      suggest(character)
    } else apply(character)
  }
  const pending = suggestion && characters.includes(suggestion) ? voiceName(suggestion) : ''
  return <div className="audio-trim-output" ref={setHost}>
    <DesignTextInput label={t('assetLibrary.trim.name')} value={name} maxLength={AUDIO_NAME_LIMIT} disabled={disabled}
      onChange={event => {
        manual.current = event.currentTarget.value
        select('manual')
        suggest('')
        onChange(manual.current)
      }}
      rightSection={<span className="audio-trim-extension">.wav</span>} rightSectionWidth={52} />
    {characters.length > 0 && <OxlycSelect
      className="audio-trim-role" ariaLabel={t('assetLibrary.trim.pickRole')} placeholder={t('assetLibrary.trim.pickRole')}
      title={t('assetLibrary.trim.roleHint')} disabled={disabled} options={options} value={selection}
      onChange={choose} searchable={characters.length > 8} position="top-end" portalTarget={host}
    />}
    {pending && <div className="audio-trim-suggestion">
      <span>{t('assetLibrary.trim.keepManual')}</span>
      <button type="button" disabled={disabled} title={pending} onClick={() => apply(suggestion)}>
        {t('assetLibrary.trim.useVoiceName', { name: pending })}
      </button>
    </div>}
  </div>
}
