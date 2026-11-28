import { uiText } from '../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { getDesktopBridge } from '../../desktop/bridge'
import { readAudioDurationSeconds } from '../../media/audioDurationProbe'
import { notifyModelOptionsRefresh } from '../../config/modelCatalogCache'
import type { ElevenLabsCloneResult } from '../../../electron/catalog/elevenLabsSchema'
import { readVoiceCloneSample, voiceCloneDurationAdvice, type VoiceCloneSample } from './voiceCloneSamples'
import { musicInputClass } from './MusicApiKeyField'
import { useToastStore } from '../../ui/toast'

const EMPTY_SAMPLES: VoiceCloneSample[] = []
export type VoiceCloneHandle = { prepare: () => Promise<boolean> }
export const VoiceCloneForm = React.forwardRef<VoiceCloneHandle, {
  connectedSamples?: VoiceCloneSample[]
  onCreated?: (result: ElevenLabsCloneResult, name: string) => boolean | void
  disabled?: boolean
  generateAction?: boolean
  defaultName?: string
  onReadyChange?: (ready: boolean) => void
}>(function VoiceCloneForm({ connectedSamples = EMPTY_SAMPLES, onCreated, disabled = false, generateAction = false, defaultName = '', onReadyChange }, ref) {
  useTranslation()
  const [name, setName] = React.useState(defaultName)
  const [files, setFiles] = React.useState<VoiceCloneSample[]>([])
  const [durations, setDurations] = React.useState<(number | null)[] | null>(null)
  const [consent, setConsent] = React.useState(false)
  const [noiseRemoval, setNoiseRemoval] = React.useState(generateAction)
  const [busy, setBusy] = React.useState(false)
  const inFlight = React.useRef(false)
  const [status, setStatus] = React.useState('')
  const [failed, setFailed] = React.useState(false)
  const [created, setCreated] = React.useState(false)
  const feedbackId = React.useId()
  const statusId = React.useId()
  const hintId = React.useId()
  const inputRef = React.useRef<HTMLInputElement>(null)
  const samples = React.useMemo(() => [...connectedSamples, ...files], [connectedSamples, files])
  const sampleKey = samples.map(s => s.url).join('\n')
  React.useEffect(() => () => { files.forEach(s => URL.revokeObjectURL(s.url)) }, [files])
  React.useEffect(() => {
    let alive = true
    setDurations(null)
    setCreated(false)
    const urls = sampleKey ? sampleKey.split('\n') : []
    void Promise.all(urls.map(readAudioDurationSeconds)).then(values => { if (alive) setDurations(values) })
    return () => { alive = false }
  }, [sampleKey])
  const advice = durations?.length ? voiceCloneDurationAdvice(durations) : null
  const requirements = [!name.trim() && '填写音色名称', !samples.length && '上传或连接声音样本', !generateAction && !consent && '勾选声音授权确认', samples.length > 0 && !durations && '等待样本时长检测'].filter(Boolean)
  const ready = requirements.length === 0 && !created && !busy && !disabled
  React.useEffect(() => { onReadyChange?.(ready); return () => onReadyChange?.(false) }, [onReadyChange, ready])
  React.useImperativeHandle(ref, () => ({ prepare: clone }))
  function feedback(message: string, type: 'info' | 'success' | 'error' | 'warning') {
    setStatus(message)
    setFailed(type === 'error')
    useToastStore.getState().push({ id: `voice-clone:${feedbackId}`, message, type, ttl: type === 'info' ? false : 10000, dismissible: true })
  }
  async function clone(): Promise<boolean> {
    if (inFlight.current || !ready) return false
    if (samples.length > 20) { feedback('当前接入每次最多 20 个样本，请减少样本数量。', 'error'); return false }
    const createVoice = getDesktopBridge()?.music?.createVoice
    if (!createVoice) { feedback('请重启桌面软件以启用声音克隆。', 'error'); return false }
    inFlight.current = true
    setBusy(true)
    feedback('正在读取样本、检查账号并创建音色，请勿重复提交…', 'info')
    try {
      const payload = []
      let size = 0
      for (const sample of samples) {
        const item = await readVoiceCloneSample(sample)
        size += item.bytes.byteLength
        if (size > 50 * 1024 * 1024) throw new Error('当前接入每次样本总大小不能超过 50 MB。')
        payload.push(item)
      }
      const result = await createVoice({ name: name.trim(), removeBackgroundNoise: noiseRemoval, samples: payload })
      feedback(result.message, result.requiresVerification ? 'warning' : 'success')
      setCreated(true)
      notifyModelOptionsRefresh()
      const accepted = onCreated?.(result, name.trim())
      return accepted !== false && !result.requiresVerification
    } catch (error) {
      const message = error instanceof Error ? error.message.replace(/^Error invoking remote method ['"]oxlyc:music:voice-create['"]:\s*(?:Error:\s*)?/, '') : '创建结果未确认，请先到官网核对，避免重复创建。'
      feedback(message, 'error')
      return false
    }
    finally { inFlight.current = false; setBusy(false) }
  }
  return <fieldset disabled={disabled || busy} aria-busy={busy} className="voice-clone-form grid min-w-0 gap-3 border-0 p-0 text-body-sm">
    {!generateAction && <p className="text-caption text-oxlyc-ink-60">{uiText('instantCloningUse12MinutesOfClear')}</p>}
    <label className={generateAction ? 'eleven-audio-panel__name' : undefined}>{uiText('voiceName')}<input className={musicInputClass} value={name} maxLength={100} onChange={e => setName(e.target.value)} /></label>
    {(generateAction ? samples : connectedSamples).length > 0 && <div className="grid gap-1 text-caption" aria-label={uiText('connectedCloneSamples')}>{(generateAction ? samples : connectedSamples).map((s, i) => <div key={s.id} className="min-w-0 truncate" title={s.name}>{generateAction ? '♪' : uiText('connectedSample', { value1: i + 1 })} · {s.name}</div>)}</div>}
    <label className={generateAction ? 'eleven-audio-panel__upload' : undefined}>{generateAction ? uiText('addAudioSample') : uiText('audioSamples')}<input ref={inputRef} className={generateAction ? 'sr-only' : 'mt-1 block w-full min-w-0 text-caption'} type="file" accept="audio/*,.mp3,.wav,.m4a,.aac,.flac,.ogg,.opus,.aif,.aiff" multiple onChange={e => setFiles(Array.from(e.target.files || []).map((file, i) => ({ id: `file-${i}`, name: file.name, url: URL.createObjectURL(file), file })))} /></label>
    {samples.length > 0 && <p role="status" className="text-caption" data-clone-duration title={advice?.message}>{!generateAction ? advice?.message || '正在检测样本时长…' : !advice ? uiText('checkingSampleDuration') : uiText('samplesSeconds', { value1: samples.length, value2: advice.total.toFixed(1), value3: advice.warning ? ' · 建议使用 1–2 分钟清晰人声' : '' })}</p>}
    <label className="flex items-start gap-2 text-caption" title={uiText('forCleanRecordingsTurnOffNoiseRemovalTo')}><input type="checkbox" checked={noiseRemoval} onChange={e => setNoiseRemoval(e.target.checked)} />{generateAction ? uiText('removeBackgroundNoise2') : uiText('removeBackgroundNoiseUseOnlyWhenNoiseIs')}</label>
    {generateAction ? <p className="eleven-audio-panel__consent">{uiText('clickingGenerateSpeechConfirmsYourVoiceCloningAuthorization')}</p> : <label className="flex items-start gap-2 text-caption"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} />{uiText('iHavePermissionToCloneThisVoiceAnd')}</label>}
    {!busy && !created && requirements.length > 0 && <p id={hintId} className="text-caption">{uiText('beforeCreating')}{requirements.join('、')}。</p>}
    {!generateAction && <button type="button" disabled={!ready} aria-describedby={`${hintId} ${statusId}`} className="justify-self-start rounded-oxlyc border border-oxlyc-line px-3 py-2 disabled:opacity-40" onClick={() => void clone()}>{busy ? uiText('creatingVoice') : created ? uiText('voiceCreated2') : advice?.warning ? uiText('uploadAndCreateVoiceAnyway') : uiText('uploadAndCreateVoice')}</button>}
    {status && <p id={statusId} role={failed ? 'alert' : 'status'} aria-live={failed ? 'assertive' : 'polite'} className="text-caption break-words" style={{ color: failed ? 'var(--oxlyc-danger)' : undefined }}>{status}</p>}
    {failed && <a href="https://elevenlabs.io/app/voice-lab" target="_blank" rel="noreferrer" className="text-caption underline">{uiText('checkVoicesAndAccountOnTheElevenlabsWebsite')}</a>}
    {!generateAction && <p className="text-caption text-oxlyc-ink-45">{uiText('afterCreatingTheVoiceSelectItAndEnter')}<a href="https://elevenlabs.io/docs/eleven-creative/voices/voice-cloning/instant-voice-cloning" target="_blank" rel="noreferrer" className="underline">{uiText('officialSampleRequirements')}</a></p>}
  </fieldset>
})
