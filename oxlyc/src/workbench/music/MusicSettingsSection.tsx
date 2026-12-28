import { uiText, type UiTextKey } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { OxlycSelect } from '../../design/OxlycSelect'
import { MusicApiKeyField } from './MusicApiKeyField'
import { ElevenLabsControls } from './ElevenLabsControls'
import { ElevenConnectionPanel } from './ElevenConnectionPanel'
import { useElevenConnection } from './useElevenConnection'
import { notifyNativeMediaRefresh } from '../../config/modelCatalogCache'
import type { MusicSettings, MusicSettingsUpdate, MusicSettingsView } from '../../../electron/music/musicContract'

type KeyDraft = Pick<MusicSettingsUpdate, 'analysisApiKey' | 'elevenLabsApiKey' | 'freesoundApiKey'>
const helpClass = 'text-body-sm leading-relaxed text-oxlyc-ink-60'
const linkClass = 'text-oxlyc-accent underline underline-offset-2'
const sectionClass = 'grid min-w-0 gap-3 rounded-oxlyc border border-oxlyc-line p-4'

export function MusicSettingsSection(): React.JSX.Element {
  const { t } = useTranslation()
  const [view, setView] = React.useState<MusicSettingsView | null>(null)
  const [keys, setKeys] = React.useState<KeyDraft>({})
  const [status, setStatus] = React.useState<{ key: UiTextKey } | { message: string } | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [saving, setSaving] = React.useState(false)
  const connection = useElevenConnection()
  const canSignIn = Boolean(getDesktopBridge()?.music?.elevenConnection)
  function refreshCatalog() {
    void getDesktopBridge()?.music?.getSettings().then(next => setView(current => current && {
      ...current, musicModels: next.musicModels, catalogConnected: next.catalogConnected, hasElevenLabsApiKey: next.hasElevenLabsApiKey,
    })).catch(error => setStatus(error instanceof Error ? { message: error.message } : { key: 'musicLoadFailed' }))
  }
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
      notifyNativeMediaRefresh()
      setStatus(saved.catalogMessage ? { message: saved.catalogMessage } : { key: 'musicSettingsSaved' })
    } catch (error) {
      setStatus(error instanceof Error ? { message: error.message } : { key: 'musicSaveFailed' })
    } finally { setSaving(false) }
  }
  return <div className="text-oxlyc-ink">
    {view ? <fieldset disabled={saving} className="grid min-w-0 gap-4 border-0 p-0">
      <section aria-labelledby="music-analysis-heading" className={sectionClass}>
        <h2 id="music-analysis-heading" className="text-body font-medium">{uiText('musicAnalysisAndPrompts')}</h2>
        <p className={helpClass}>{view.analysisLabel || 'Hermes'}</p>
        <button type="button" className={`justify-self-start py-1 ${linkClass}`} onClick={() => { void getDesktopBridge()?.music?.open() }}>{uiText('musicOpenSettings')}</button>
      </section>
      <section aria-labelledby="elevenlabs-heading" className={sectionClass}>
        {canSignIn && <h2 id="elevenlabs-heading" className="text-body font-medium">{uiText('elevenlabsAiMusicGeneration')}</h2>}
        <div className={canSignIn ? 'eleven-settings-methods grid min-w-0 items-start gap-4' : undefined}>
          {canSignIn && <ElevenConnectionPanel onChanged={() => {
            setStatus(null)
            refreshCatalog()
            notifyNativeMediaRefresh()
          }} />}
          <div className="grid min-w-0 gap-3">
            <MusicApiKeyField headingId={canSignIn ? 'elevenlabs-key-heading' : 'elevenlabs-heading'} title={canSignIn ? 'API Key' : uiText('elevenlabsAiMusicGeneration')} label={uiText('elevenlabsApiKey')}
              configured={view.hasElevenLabsApiKey} value={keys.elevenLabsApiKey} onChange={(value) => updateKey('elevenLabsApiKey', value)}>
              <a className={linkClass} href="https://elevenlabs.io/app/developers/api-keys" target="_blank" rel="noreferrer">{uiText('elevenlabsApiKeysPage')}</a>{' '}
              {uiText('musicElevenLabsKeyGuide')}{' '}
              <a className={linkClass} href="https://elevenlabs.io/docs/eleven-api/guides/cookbooks/music" target="_blank" rel="noreferrer">{uiText('officialMusicApiDocumentation')}</a>
            </MusicApiKeyField>
            {connection.view?.hasApiKey && !view.hasElevenLabsApiKey && <p className={helpClass}>{t('settings.eleven.catalogKey')}</p>}
          </div>
        </div>
        <p className="text-caption text-oxlyc-ink-60">
          {canSignIn ? t('settings.eleven.plan') : uiText('musicPaidPlan')}{keys.elevenLabsApiKey && <> {uiText('musicKeySyncHint')}</>}
        </p>
        <details className="text-body-sm">
          <summary className="cursor-pointer">{uiText('musicModelsAndVoices')}</summary>
          <div className="mt-3 grid min-w-0 justify-items-start gap-3">
            <OxlycSelect ariaLabel={uiText('elevenlabsMusicModelVersion')} leadingLabel={uiText('musicModelVersion')} disabled={saving} value={view.settings.musicModel}
              options={[...new Map([{ value: view.settings.musicModel, label: view.settings.musicModel }, ...(view.musicModels || [{ value: 'music_v2', label: uiText('elevenMusicV2Recommended') }, { value: 'music_v1', label: uiText('elevenMusicV1Legacy') }])].map(item => [item.value, item])).values()]}
              onChange={(value) => update('musicModel', String(value))} />
            {view.catalogConnected ? <ElevenLabsControls key={connection.view?.mode} disabled={Boolean(connection.busy)} onChanged={refreshCatalog} />
              : <p className={helpClass}>{uiText('musicVoiceSetup')}</p>}
          </div>
        </details>
      </section>
      <section aria-labelledby="freesound-heading" className={sectionClass}>
        <MusicApiKeyField headingId="freesound-heading" title={uiText('freesoundAudioAssetSearchOptional')} label={uiText('freesoundApiKey')}
          configured={view.hasFreesoundApiKey} value={keys.freesoundApiKey} onChange={(value) => updateKey('freesoundApiKey', value)}>
          <a className={linkClass} href="https://freesound.org/apiv2/apply" target="_blank" rel="noreferrer">{uiText('freesoundApiCredentialsPage')}</a>{' '}
          {uiText('musicFreesoundKeyGuide')}
        </MusicApiKeyField>
        <p className="text-caption text-oxlyc-ink-60">{uiText('usageRightsDependOnTheLicenseOnEach')}</p>
      </section>
      {view.legacyExternalCredentials && <p role="status" className={helpClass}>{uiText('legacyMusicSettingsReferenceAGeneralProviderEnter')}</p>}
      <button type="button" disabled={Boolean(connection.busy)} className="rounded-oxlyc border-0 bg-oxlyc-ink p-2 text-oxlyc-paper cursor-pointer disabled:opacity-50" onClick={() => void save()}>
        {saving ? uiText('saving') : uiText('saveMusicSettings')}
      </button>
    </fieldset> : loading ? <p>{uiText('loadingMusicSettings')}</p> : <button type="button" onClick={() => void load()}>{uiText('reloadMusicSettings')}</button>}
    <p role="status" className="mt-3 text-caption">{status && ('key' in status ? uiText(status.key) : status.message)}</p>
  </div>
}
