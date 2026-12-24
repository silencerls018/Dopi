import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer'
import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { Modal } from '@mantine/core'
import { getDesktopBridge } from '../../desktop/bridge'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import { toast } from '../../ui/toast'
import type { ElevenVoice, ElevenLabsVoiceLibrary } from '../../../electron/catalog/elevenLabsSchema'
import './elevenLabsVoiceManager.css'

const categoryLabels: Record<string, string> = { cloned: '即时克隆', generated: '声音设计', professional: '专业克隆', premade: '官方预置' }
const errorText = (error: unknown) => error instanceof Error ? error.message.replace(/^Error invoking remote method ['"]oxlyc:music:[\w-]+['"]:\s*(?:Error:\s*)?/, '') : '操作失败，请刷新后重试。'

export function ElevenLabsVoiceManager({ selectedVoiceId, onSelect, disabled = false }: {
  selectedVoiceId?: string
  onSelect?: (voice: ElevenVoice) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const audio = React.useRef<HTMLAudioElement>(null)
  const [level, setLevel] = React.useState(100)
  const [rate, setRate] = React.useState(1)
  const [opened, setOpened] = React.useState(false)
  const [library, setLibrary] = React.useState<ElevenLabsVoiceLibrary | null>(null)
  const [loading, setLoading] = React.useState(false)
  const [error, setError] = React.useState('')
  const [showDefaults, setShowDefaults] = React.useState(false)
  const [preview, setPreview] = React.useState<ElevenVoice | null>(null)
  const [previewError, setPreviewError] = React.useState('')
  const [confirm, setConfirm] = React.useState<ElevenVoice | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  const deleteInFlight = React.useRef(false)
  async function refresh() {
    const list = getDesktopBridge()?.music?.listVoices
    if (!list) { setError('请完整退出并重新打开桌面软件，以启用音色管理。'); return }
    setLoading(true); setError('')
    try { setLibrary(await list()) }
    catch (failure) { setError(errorText(failure)) }
    finally { setLoading(false) }
  }
  function open() { setOpened(true); setConfirm(null); setPreview(null); setPreviewError(''); void refresh() }
  function close() { if (!deleteInFlight.current) { setOpened(false); setPreview(null); setConfirm(null) } }
  async function remove() {
    if (!confirm || deleteInFlight.current) return
    const removeVoice = getDesktopBridge()?.music?.deleteVoice
    if (!removeVoice) { setError('请完整退出并重新打开桌面软件，以启用音色删除。'); return }
    deleteInFlight.current = true; setDeleting(true); setError('')
    try {
      const result = await removeVoice({ voiceId: confirm.id, name: confirm.name, confirmed: true })
      if (preview?.id === result.voiceId) setPreview(null)
      setLibrary(previous => previous ? { ...previous, voices: previous.voices.filter(voice => voice.id !== result.voiceId), slotsUsed: null } : previous)
      setConfirm(null)
      notifyModelOptionsRefresh()
      toast(result.message, 'success')
      await refresh()
    } catch (failure) { const message = errorText(failure); setError(message); toast(message, 'error') }
    finally { deleteInFlight.current = false; setDeleting(false) }
  }
  const personal = library?.voices.filter(voice => voice.category !== 'premade') || []
  const voices = showDefaults ? library?.voices || [] : personal
  return <>
    <button type="button" disabled={disabled} className="eleven-voices-entry" onClick={open}>{uiText('manageVoicesPreviewDelete')}</button>
    <Modal opened={opened} onClose={close} title={uiText('elevenlabsVoiceManagement')} size="lg" centered closeOnEscape={!deleting} closeOnClickOutside={!deleting} withCloseButton={!deleting}>
      <div className="eleven-voices" onPointerDown={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
        <div className="eleven-voices__top"><strong>{library ? uiText('voiceSlots', { value1: library.slotsUsed ?? '未知', value2: library.voiceLimit ?? '未知' }) : uiText('loadingAccountVoices')}</strong><button type="button" disabled={loading || deleting} onClick={() => void refresh()}>{loading ? uiText('refreshing') : uiText('refreshVoiceList')}</button></div>
        <p>{uiText('previewsPlayExistingAccountAudioWithoutGeneratingNew')}</p>
        {library?.warning && <p role="status">{library.warning}</p>}
        {error && <p role="alert" className="eleven-voices__error">{error}</p>}
        {/ElevenLabs HTTP (401|403)\b|\bvoices_(read|write)\b/.test(error) &&
          <a href="https://elevenlabs.io/app/developers/api-keys" target="_blank" rel="noreferrer">{uiText('elevenEditPermissions')}</a>}
        <label className="eleven-voices__filter"><input type="checkbox" checked={showDefaults} onChange={event => setShowDefaults(event.target.checked)} />{uiText('includeOfficialPresetVoices')}</label>
        {preview?.previewUrl && <div className="eleven-voices__preview"><strong>{uiText('previewing')}{preview.name}</strong>
          <AudioWaveformPlayer key={preview.id} title={uiText('voicePreview', { value1: preview.name })}
            url={preview.previewUrl} showTitle={false} autoPlay mediaRef={audio} mediaProps={{
              onLoadedMetadata: ({ currentTarget }) => {
                currentTarget.playbackRate = rate
                currentTarget.volume = level / 100
              },
              onError: () => setPreviewError('试听加载失败，请刷新后重试，或到官网试听。'),
            }} />
          <div className="eleven-voices__listening">
            <label>{t('timelinePreview.volume')}
              <input type="range" min="0" max="100" value={level} onChange={event => {
                const value = event.currentTarget.valueAsNumber
                setLevel(value)
                if (audio.current) {
                  audio.current.volume = value / 100
                  if (value) audio.current.muted = false
                }
              }} />
            </label>
            <label>{t('settings.workAnimation.speed')}
              <select value={rate} onChange={event => {
                const value = Number(event.currentTarget.value)
                setRate(value)
                if (audio.current) audio.current.playbackRate = value
              }}>
                {[0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(value => <option key={value} value={value}>{value}×</option>)}
              </select>
            </label>
          </div>
          {previewError && <p role="alert">{previewError}</p>}</div>}
        {confirm && <div role="alertdialog" aria-label={uiText('confirmDeletionOfVoice', { value1: confirm.name })} className="eleven-voices__confirm">
          <strong>{uiText('confirmDeletionOf')}{confirm.name}」？</strong><p>{uiText('thisRemovesTheVoiceFromYourElevenlabsAccount')}{confirm.id === selectedVoiceId ? uiText('thisIsTheCurrentlySelectedVoiceYouWill') : uiText('projectsUsingItWillNoLongerBeAble')}{uiText('existingAudioFilesArePreserved')}</p>
          <code>{confirm.id}</code><div><button type="button" disabled={deleting} onClick={() => setConfirm(null)}>{uiText('cancel')}</button><button type="button" className="eleven-voices__danger" disabled={deleting} onClick={() => void remove()}>{deleting ? uiText('deleting') : uiText('confirmVoiceDeletion')}</button></div>
        </div>}
        <div className="eleven-voices__list" aria-label={uiText('accountVoices')} aria-busy={loading}>
          {voices.map(voice => <article key={voice.id} data-voice-id={voice.id} className="eleven-voices__row">
            <div className="eleven-voices__identity"><strong>{voice.name}{voice.id === selectedVoiceId ? uiText('selected3') : ''}</strong><span>{categoryLabels[voice.category] || voice.category}</span><code>{voice.id}</code></div>
            <div className="eleven-voices__actions">
              {voice.previewUrl ? <button type="button" aria-label={`${preview?.id === voice.id ? '停止试听' : '试听'} ${voice.name}`} onClick={() => { setPreview(preview?.id === voice.id ? null : voice); setPreviewError('') }}>{preview?.id === voice.id ? uiText('stopPreview') : uiText('preview4')}</button> : <span>{uiText('noExistingPreview')}</span>}
              {onSelect && <button type="button" disabled={deleting || voice.id === selectedVoiceId} onClick={() => { onSelect(voice); close() }}>{uiText('useThisVoice')}</button>}
              {['cloned', 'generated', 'professional'].includes(voice.category) && <button type="button" aria-label={uiText('deleteVoice', { value1: voice.name })} className="eleven-voices__danger" disabled={deleting || loading} onClick={() => { setConfirm(voice); setError('') }}>{uiText('delete')}</button>}
            </div>
          </article>)}
          {library && !voices.length && <p>{uiText('no')}{showDefaults ? '' : uiText('custom')}{uiText('voicesAvailable')}</p>}
        </div>
        <a href="https://elevenlabs.io/app/voice-lab" target="_blank" rel="noreferrer">{uiText('manageOnTheElevenlabsWebsite')}</a>
      </div>
    </Modal>
  </>
}
