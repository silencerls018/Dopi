import React from 'react'
import { useTranslation } from 'react-i18next'
import { uiText } from '../../../../electron/i18n/uiText'
import { elevenLabsArchetype, record } from '../../../../electron/catalog/elevenLabsSchema'
import { readCachedModelOptions } from '../../../config/modelCatalogCache'
import { ElevenSpeechStart } from '../../music/ElevenSpeechStart'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { rememberNodeGenerationChoice } from './nodeGenerationMemory'
import { applyArchetypeModeSwitch } from './controls/archetypeMeta'
import { resolveArchetypeForOption } from './nodeModelArchetype'

function emptyAudioNode(node: GenerationCanvasNode) {
  return (
    !node.result?.url &&
    !node.prompt?.trim() &&
    !node.locked &&
    !node.meta?.music_arrangement &&
    ![node.meta?.referenceAudioUrls, node.meta?.referenceVideoUrls].some(
      (value) => Array.isArray(value) && value.length,
    )
  )
}

/** Let people who only see music tools discover speech without changing model preferences on refresh. */
export function ElevenSpeechShortcut({ node, disabled }: { node: GenerationCanvasNode; disabled: boolean }) {
  useTranslation()
  const [open, setOpen] = React.useState(false)
  const hasInput = useGenerationCanvasStore((state) => state.edges.some((edge) => edge.target === node.id))
  if (hasInput || !emptyAudioNode(node)) return null
  return (
    <details className="eleven-speech-entry" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{uiText('voiceQuickAction')}</summary>
      {open && (
        <ElevenSpeechStart
          intent="switch"
          disabled={disabled}
          prepare={() => {
            const { projectId, activeCanvasId } = useProjectCanvasStore.getState()
            return (option) => {
              const current = useProjectCanvasStore.getState()
              const state = useGenerationCanvasStore.getState()
              const latest = state.nodes.find((n) => n.id === node.id)
              if (
                !latest ||
                current.projectId !== projectId ||
                current.activeCanvasId !== activeCanvasId ||
                !emptyAudioNode(latest) ||
                latest.status === 'running' ||
                latest.status === 'queued' ||
                latest.meta?.modelKey !== node.meta?.modelKey ||
                state.edges.some((edge) => edge.target === node.id)
              )
                throw new Error(uiText('voiceCanvasChanged'))
              const arch = resolveArchetypeForOption(option)
              if (!arch || arch.family !== 'elevenlabs-speech') throw new Error(uiText('speechModelUnavailable'))
              const modelOptions = readCachedModelOptions('audio') ?? [option]
              const patch = buildNodeModelChangePatch({
                node: latest,
                nodes: state.nodes,
                edges: state.edges,
                modelOptions,
                value: option.value,
                vendor: option.vendor,
              })
              state.updateNode(node.id, {
                meta: { ...applyArchetypeModeSwitch(patch.meta, arch, 'speech'), elevenLabsVoiceMode: 'existing' },
              })
              const updated = useGenerationCanvasStore.getState().nodes.find(n => n.id === node.id)
              if (updated?.meta) rememberNodeGenerationChoice(updated.kind, updated.meta, modelOptions)
            }
          }}
        />
      )}
    </details>
  )
}

export function ElevenVoicePicker({ node, disabled }: { node: GenerationCanvasNode; disabled: boolean }) {
  useTranslation()
  const meta = node.meta ?? {}
  const model = String(meta.modelKey || record(meta.elevenLabs).id || '')
  const field = elevenLabsArchetype(model, meta)?.modes[0].params.find((p) => p.key === 'voice_id')
  if (!field) return null
  const value = String(meta.voice_id ?? field.defaultValue)
  const missing = value && !field.options.some((v) => v.value === value)
  const choose = (voice_id: string) => {
    const state = useGenerationCanvasStore.getState(),
      latest = state.nodes.find((n) => n.id === node.id)
    if (latest && !disabled && latest.meta?.modelKey === model)
      state.updateNode(node.id, { meta: { ...latest.meta, voice_id, elevenLabsVoiceMode: 'existing' } })
  }
  return (
    <label className="eleven-speech-picker">
      {field.options.length ? (
        <>
          {uiText('voiceSelection')}
          <select disabled={disabled} value={value} onChange={(e) => choose(e.target.value)}>
            {(!value || missing) && (
              <option value={value} disabled>
                {uiText('voiceMissing')}
              </option>
            )}
            {field.options.map((v) => (
              <option value={String(v.value)} key={String(v.value)}>
                {v.label}
              </option>
            ))}
          </select>
        </>
      ) : (
        <>
          {uiText('voiceById')}
          <input disabled={disabled} value={value} onChange={(e) => choose(e.target.value)} />
        </>
      )}
    </label>
  )
}
