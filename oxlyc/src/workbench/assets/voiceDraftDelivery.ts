import { ELEVENLABS_VENDOR, elevenLabsPurpose, record } from '../../../electron/catalog/elevenLabsSchema'
import { getUiTextLocale, uiText } from '../../../electron/i18n/uiText'
import type { ModelOption } from '../../config/models'
import { isCrewCanvasDeliveryReady } from '../creation/crewCanvasDeliveryReady'
import { requestCanvasChatFocusAfterSwitch } from '../generationCanvas/components/useCanvasChatFocus'
import { cloneResultMeta } from '../generationCanvas/model/elevenLabsVoiceSamples'
import { createGenerationNode } from '../generationCanvas/model/graphOps'
import { buildNodeModelChangePatch } from '../generationCanvas/nodes/buildNodeModelChangePatch'
import { applyArchetypeModeSwitch } from '../generationCanvas/nodes/controls/archetypeMeta'
import { resolveArchetypeForOption } from '../generationCanvas/nodes/nodeModelArchetype'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'

type VoiceTarget = { projectId: string; canvasId: string }
export type VoiceDraftFocus = VoiceTarget & { kind: 'node'; id: string; openAudioCreation: true }

/** Capture before model discovery, then verify the same destination after any async work. */
export function captureVoiceTarget(projectId: string): VoiceTarget | null {
  if (!isCrewCanvasDeliveryReady(projectId) || !useGenerationCanvasStore.getState().isReady) return null
  const { activeCanvasId, canvases } = useProjectCanvasStore.getState()
  return activeCanvasId && canvases.some(canvas => canvas.id === activeCanvasId)
    ? { projectId, canvasId: activeCanvasId } : null
}

/** A library voice is already created. Insert one undoable, unconnected draft with an empty script. */
export function deliverVoiceDraft(target: VoiceTarget, option: ModelOption, voice: { id: string; name: string }): string {
  if (captureVoiceTarget(target.projectId)?.canvasId !== target.canvasId)
    throw new Error(uiText('voiceCanvasChanged'))
  const spec = record(record(option.meta).elevenLabs)
  const archetype = resolveArchetypeForOption(option)
  if (option.vendor !== ELEVENLABS_VENDOR || elevenLabsPurpose(option.meta) !== 'speech' ||
    !option.value || spec.id !== (option.modelKey || option.value) || !archetype?.modes.some(mode => mode.id === 'speech'))
    throw new Error(uiText('speechModelUnavailable'))
  if (typeof voice.id !== 'string' || !/^[\w-]{1,100}$/.test(voice.id) || record(voice).requiresVerification === true ||
    (Array.isArray(spec.deletedVoiceIds) && spec.deletedVoiceIds.includes(voice.id)))
    throw new Error(getUiTextLocale() === 'en' ? 'This voice is unavailable. Refresh the voice list.' : '此音色不可用，请刷新音色列表后重试。')

  const { meta } = buildNodeModelChangePatch({
    node: createGenerationNode({ id: 'voice-draft', kind: 'audio' }),
    nodes: [], edges: [], modelOptions: [option], value: option.value, vendor: option.vendor,
  })
  const name = voice.name.trim() || voice.id
  // The provider's voice listing may not yet include the new ID. Keep its receipt for the picker.
  const selected = cloneResultMeta(applyArchetypeModeSwitch(meta, archetype, 'speech'),
    { voiceId: voice.id, requiresVerification: false, message: '' }, name, '')
  const node = useGenerationCanvasStore.getState().addNode({
    kind: 'audio', categoryId: 'audio', select: true, prompt: '', title: uiText('generateSpeech') + ' · ' + name,
    meta: { ...selected, elevenLabsVoiceMode: 'existing', audioTag: 'voice' },
  })
  const workbench = useWorkbenchStore.getState()
  if (workbench.categories.some(category => category.id === 'audio' && category.isHidden)) {
    workbench.setCategories(workbench.categories.map(category => category.id === 'audio' ? { ...category, isHidden: false } : category))
  }
  workbench.setActiveCategoryId('audio')
  workbench.setWorkspaceMode('generation')
  const focus: VoiceDraftFocus = { ...target, kind: 'node', id: node.id, openAudioCreation: true }
  requestCanvasChatFocusAfterSwitch(focus)
  return node.id
}
