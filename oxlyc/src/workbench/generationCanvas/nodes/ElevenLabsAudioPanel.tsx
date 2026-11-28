import { uiText } from '../../../../electron/i18n/uiText'
import { useTranslation } from 'react-i18next'
import React from 'react'
import { elevenLabsModelLabel, elevenLabsPurpose, record } from '../../../../electron/catalog/elevenLabsSchema'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { connectedVoiceSamples, cloneResultMeta, needsElevenLabsClone, voiceSamplesKey } from '../model/elevenLabsVoiceSamples'
import { VoiceCloneForm, type VoiceCloneHandle } from '../../music/VoiceCloneForm'
import { elevenAudioMode } from '../../../../electron/catalog/elevenLabsMusicPlan'
import { ElevenLabsAudioSource } from './ElevenLabsAudioSource'
import { ElevenLabsVoiceManager } from '../../music/ElevenLabsVoiceManager'
import './elevenLabsAudioPanel.css'

export function ElevenLabsAudioPanel({ node, cloneRef, onCloneReady, onCloneModeChange, busy = false }: {
  node: GenerationCanvasNode
  cloneRef?: React.Ref<VoiceCloneHandle>
  onCloneReady?: (ready: boolean) => void
  onCloneModeChange?: (active: boolean) => void
  busy?: boolean
}) {
  useTranslation()
  const nodes = useGenerationCanvasStore(s => s.nodes)
  const edges = useGenerationCanvasStore(s => s.edges)
  const purpose = elevenLabsPurpose(node.meta)
  const mode = elevenAudioMode(node.meta, purpose || '')
  const samples = React.useMemo(() => connectedVoiceSamples(node, nodes, edges), [node, nodes, edges])
  const sampleKey = voiceSamplesKey(samples)
  const needsClone = needsElevenLabsClone(node, nodes, edges)
  const [cloneOpen, setCloneOpen] = React.useState(false)
  React.useEffect(() => { setCloneOpen(needsClone) }, [needsClone, sampleKey, node.id])
  React.useEffect(() => { if (node.meta?.elevenLabsVoiceMode === 'existing') setCloneOpen(false) }, [node.meta?.elevenLabsVoiceMode])
  React.useEffect(() => { onCloneModeChange?.(cloneOpen); return () => onCloneModeChange?.(false) }, [cloneOpen, onCloneModeChange])
  if (!purpose) return null
  const spec = record(node.meta?.elevenLabs), modelKey = String(node.meta?.modelKey || spec.id || '')
  const clone = record(node.meta?.elevenLabsClone)
  const verificationPending = clone.requiresVerification === true && clone.sampleKey === sampleKey
  const disabled = busy || node.status === 'running' || node.status === 'queued'
  const setMode = (value: string) => {
    const state = useGenerationCanvasStore.getState(), latest = state.nodes.find(n => n.id === node.id)
    if (latest) state.updateNode(node.id, { meta: { ...latest.meta, elevenLabsVoiceMode: value } })
  }
  return <section className="eleven-audio-panel" aria-label={purpose === 'music' ? uiText('musicGenerationGuide') : mode === 'conversion' ? uiText('voiceConversionGuide') : purpose === 'stems' ? uiText('stemSeparationGuide') : uiText('speechAndVoiceCloning')}>
    <div className="eleven-audio-panel__header"><span className="eleven-audio-panel__heading">{purpose === 'speech' && mode !== 'conversion' ? uiText('audio3') : elevenLabsModelLabel(modelKey, String(spec.name || modelKey), purpose)}</span>
    {(purpose === 'speech' || mode === 'conversion') && <ElevenLabsVoiceManager selectedVoiceId={String(node.meta?.voice_id || '')} disabled={disabled} onSelect={voice => {
      const state = useGenerationCanvasStore.getState(), latest = state.nodes.find(n => n.id === node.id)
      if (latest) state.updateNode(node.id, { meta: { ...latest.meta, voice_id: voice.id, elevenLabsVoiceMode: 'existing' } })
      setCloneOpen(false)
    }} />}
    </div>
    {purpose === 'music' ? <>
      <p>{mode === 'music' ? uiText('describeStyleMoodInstrumentsAndRhythmToGenerate') : mode === 'reference_music' ? uiText('referenceDemoUseMusicalCharacteristicsFromTheSelected') : uiText('inpaintingChangeTheArrangementOrLyricsInA')}</p>
      {mode !== 'music' && <ElevenLabsAudioSource node={node} mode={mode} />}
      <details><summary>{uiText('referenceMusicAndOfficialCapabilities')}</summary>
        <p>{uiText('musicV2V25SupportsReferenceDemoAnd')}</p>
        <p>{uiText('videoScoringMusicFineTuningAndTheFull')}</p>
        <a href="https://elevenlabs.io/docs/overview/capabilities/music" target="_blank" rel="noreferrer">{uiText('viewOfficialMusicCapabilities')}</a>
        <a href="https://elevenlabs.io/docs/eleven-api/guides/how-to/music/inpainting" target="_blank" rel="noreferrer">{uiText('viewReferenceMusicAndInpaintingApiDocumentation')}</a>
      </details>
    </> : mode === 'conversion' ? <>
      <p>{uiText('preserveTheRecordingSContentTimingAndEmotion')}</p>
      <ElevenLabsAudioSource node={node} mode={mode} />
      <p>{uiText('toImitateANewVoiceCreateACloned')}</p>
      <a href="https://elevenlabs.io/docs/overview/capabilities/voice-changer" target="_blank" rel="noreferrer">{uiText('officialVoiceConversionDocumentation')}</a>
    </> : purpose === 'stems' ? <>
      <p>{uiText('separateMusicInto2Or6StemsEach')}</p>
      <ElevenLabsAudioSource node={node} mode={mode} />
      <p>{uiText('stemSeparationIsPaidProcessingLongerAudioMay')}</p>
      <a href="https://elevenlabs.io/docs/api-reference/music/separate-stems" target="_blank" rel="noreferrer">{uiText('officialStemSeparationApiDocumentation')}</a>
    </> : <>
      <div className="eleven-audio-panel__modes" role="group" aria-label={uiText('voiceSource')}>
        <button type="button" disabled={disabled} aria-pressed={!cloneOpen} onClick={() => { setMode('existing'); setCloneOpen(false) }}>{uiText('existingVoice')}</button>
        <button type="button" disabled={disabled} aria-pressed={cloneOpen} onClick={() => { setMode('clone'); setCloneOpen(true) }}>{uiText('cloneAVoice')}</button>
      </div>
      {cloneOpen && !verificationPending && <VoiceCloneForm key={`${node.id}:${sampleKey}`} ref={cloneRef} generateAction onReadyChange={onCloneReady}
        defaultName={(samples[0]?.name.replace(/\.[^.]+$/, '') || node.title || '我的音色').slice(0, 100)}
        connectedSamples={samples} disabled={disabled} onCreated={(result, name) => {
          const state = useGenerationCanvasStore.getState(), latest = state.nodes.find(n => n.id === node.id)
          if (!latest || latest.meta?.modelKey !== modelKey || elevenLabsPurpose(latest.meta) !== 'speech' || voiceSamplesKey(connectedVoiceSamples(latest, state.nodes, state.edges)) !== sampleKey) return false
          state.updateNode(node.id, { meta: cloneResultMeta(latest.meta || {}, result, name, sampleKey) })
          if (!result.requiresVerification) setCloneOpen(false)
          return true
        }} />}
      {clone.voiceId ? <p role="status">{uiText('voice2')}{String(clone.name)}」{clone.requiresVerification ? uiText('createdAwaitingWebsiteVerificationAfterVerificationRefreshVoices') : uiText('createdAndAvailableInTheVoiceList')}</p> : null}
      {verificationPending && cloneOpen && <a href="https://elevenlabs.io/app/voice-lab" target="_blank" rel="noreferrer">{uiText('completeVoiceVerificationOnTheWebsite')}</a>}
    </>}
  </section>
}
