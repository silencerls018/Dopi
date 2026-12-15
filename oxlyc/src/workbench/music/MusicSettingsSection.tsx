import { uiText, type UiTextKey } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { OxlycSelect } from '../../design/OxlycSelect'
import { MusicApiKeyField } from './MusicApiKeyField'
import { ElevenLabsControls } from './ElevenLabsControls'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import type { MusicSettings, MusicSettingsUpdate, MusicSettingsView } from '../../../electron/music/musicContract'

type KeyDraft = Pick<MusicSettingsUpdate, 'analysisApiKey' | 'elevenLabsApiKey' | 'freesoundApiKey'>
const helpClass = 'text-body-sm leading-relaxed text-oxlyc-ink-60'
const linkClass = 'text-oxlyc-accent underline underline-offset-2'

export function MusicSettingsSection(): JSX.Element {
  useTranslation()
  const [view, setView] = React.useState<MusicSettingsView | null>(null)
  const [keys, setKeys] = React.useState<KeyDraft>({})
  const [status, setStatus] = React.useState<{ key: UiTextKey } | { message: string } | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const load = React.useCallback(async () => {
    setLoading(true)
    setStatus(null)
    try {
      const bridge = getDesktopBridge()?.music
      if (!bridge) { setStatus({ key: 'musicRestartForSettings' }); return }
      setView(await bridge.getSettings())
    } catch (error) {
      setStatus(error instanceof Error ? { message: error.message } : { key: 'musicLoadFailed' })
    } finally { setLoading(false) }
  }, [])
  React.useEffect(() => { void load() }, [load])
  function update<K extends keyof MusicSettings>(key: K, value: MusicSettings[K]) {
    setView((current) => current && { ...current, settings: { ...current.settings, [key]: value } })
    setStatus(null)
  }
  function updateKey(key: keyof KeyDraft, value: string | undefined) {
    setKeys((current) => ({ ...current, [key]: value }))
    setStatus(null)
  }
  async function save() {
    if (!view) return
    const bridge = getDesktopBridge()?.music
    if (!bridge) { setStatus({ key: 'musicRestartBeforeSaving' }); return }
    setSaving(true)
    try {
      const saved = await bridge.setSettings({ ...view.settings, ...keys })
      setView(saved)
      setKeys({})
      notifyModelOptionsRefresh()
      setStatus(saved.catalogMessage ? { message: saved.catalogMessage } : { key: 'musicSettingsSaved' })
    } catch (error) {
      setStatus(error instanceof Error ? { message: error.message } : { key: 'musicSaveFailed' })
    } finally { setSaving(false) }
  }
  return <div className="text-oxlyc-ink">
    <h2 className="mb-3 text-body font-medium">{uiText('musicWorkspace')}</h2>
    <p className={`mb-5 ${helpClass}`}>{uiText('musicAnalysisUsesTheMainAppSClient')}</p>
    {view ? <fieldset disabled={saving} className="grid gap-5 border-0 p-0">
      <section aria-labelledby="music-analysis-heading" className="grid gap-3 rounded-oxlyc border border-oxlyc-line p-4">
        <h3 id="music-analysis-heading" className="text-body font-medium">{uiText('musicAnalysisAndPrompts')}</h3>
        <p className={helpClass}>{uiText('musicToolSource')}</p>
        <p className={helpClass}>{view.analysisLabel || 'Hermes'}</p>
        <button type="button" className={`justify-self-start py-1 ${linkClass}`} onClick={() => { void getDesktopBridge()?.music?.open() }}>{uiText('musicOpenSettings')}</button>
      </section>
      <section aria-labelledby="elevenlabs-heading" className="grid gap-3 rounded-oxlyc border border-oxlyc-line p-4">
        <h3 id="elevenlabs-heading" className="text-body font-medium">{uiText('elevenlabsAiMusicGeneration')}</h3>
        <p className={helpClass}>{uiText('savingSynchronizesToModelApiConnectionsSoCanvas')}</p>
        <ol className={`list-decimal pl-5 ${helpClass}`}>
          <li>{uiText('open')}{' '}<a className={linkClass} href="https://elevenlabs.io/app/developers/api-keys" target="_blank" rel="noreferrer">{uiText('elevenlabsApiKeysPage')}</a>{uiText('thenRegisterOrSignIn')}</li>
          <li>{uiText('openDevelopersApiKeysInTheLeftSidebar')}</li>
          <li>{uiText('copyTheCompleteApiKeyShownAtCreation')}</li>
        </ol>
        <p className={helpClass}>{uiText('musicApiRequiresAPaidAccountSupportingMusic')}<a className={linkClass} href="https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music" target="_blank" rel="noreferrer">{uiText('officialMusicApiDocumentation')}</a>{uiText('sentenceEnd')}</p>
        <MusicApiKeyField label={uiText('elevenlabsApiKey')} configured={view.hasElevenLabsApiKey} value={keys.elevenLabsApiKey}
          onChange={(value) => updateKey('elevenLabsApiKey', value)} />
        <details className="text-body-sm">
          <summary className="cursor-pointer">{uiText('musicModelVersionUsuallyNoChangeNeeded')}</summary>
          <p className={`my-3 ${helpClass}`}>{uiText('thisIsTheModelVersionElevenlabsUsesTo')}</p>
          <OxlycSelect ariaLabel={uiText('elevenlabsMusicModelVersion')} disabled={saving} value={view.settings.musicModel}
            options={[...new Map([{ value: view.settings.musicModel, label: view.settings.musicModel }, ...(view.musicModels || [{ value: 'music_v2', label: uiText('elevenMusicV2Recommended') }, { value: 'music_v1', label: uiText('elevenMusicV1Legacy') }])].map(item => [item.value, item])).values()]}
            onChange={(value) => update('musicModel', String(value))} />
        </details>
        <p className={helpClass}>{view.catalogConnected ? uiText('connectedToTheModelCatalogSelectElevenlabsMusic') : uiText('savingTheElevenlabsKeyConnectsItToThe')}</p>
        <ElevenLabsControls disabled={!view.catalogConnected} onChanged={() => {
          void getDesktopBridge()?.music?.getSettings().then(next => setView(current => current && { ...current, musicModels: next.musicModels, catalogConnected: next.catalogConnected }))
        }} />
      </section>
      <section aria-labelledby="freesound-heading" className="grid gap-3 rounded-oxlyc border border-oxlyc-line p-4">
        <h3 id="freesound-heading" className="text-body font-medium">{uiText('freesoundAudioAssetSearchOptional')}</h3>
        <p className={helpClass}>{uiText('freesoundIsAnExternalSourceForSoundEffects')}</p>
        <ol className={`list-decimal pl-5 ${helpClass}`}>
          <li>{uiText('open')}{' '}<a className={linkClass} href="https://freesound.org/apiv2/apply" target="_blank" rel="noreferrer">{uiText('freesoundApiCredentialsPage')}</a>{uiText('thenRegisterOrSignIn')}</li>
          <li>{uiText('requestApiCredentialsAndCopyTheClientSecret')}</li>
          <li>{uiText('pasteItBelowAndSaveDoNotEnter')}</li>
        </ol>
        <MusicApiKeyField label={uiText('freesoundApiKey')} configured={view.hasFreesoundApiKey} value={keys.freesoundApiKey}
          onChange={(value) => updateKey('freesoundApiKey', value)} />
        <p className={helpClass}>{uiText('usageRightsDependOnTheLicenseOnEach')}</p>
      </section>
      {view.legacyExternalCredentials && <p role="status" className={helpClass}>{uiText('legacyMusicSettingsReferenceAGeneralProviderEnter')}</p>}
      <p className={helpClass}>{uiText('browseQuduoduoOnItsWebsiteThenImportDownloaded')}</p>
      <button type="button" className="rounded-oxlyc border-0 bg-oxlyc-ink p-2 text-oxlyc-paper cursor-pointer" onClick={() => void save()}>
        {saving ? uiText('saving') : uiText('saveMusicSettings')}
      </button>
    </fieldset> : loading ? <p>{uiText('loadingMusicSettings')}</p> : <button type="button" onClick={() => void load()}>{uiText('reloadMusicSettings')}</button>}
    <p role="status" className="mt-3 text-caption">{status && ('key' in status ? uiText(status.key) : status.message)}</p>
  </div>
}
