import { expect, it } from 'vitest'
import { APIMART_AUDIO_MODELS } from '../../../electron/catalog/apimartAudios'
import { elevenLabsOperation, type ElevenModel } from '../../../electron/catalog/elevenLabsSchema'
import type { Mapping } from '../../../electron/catalog/types'
import { toCatalogModelOptions } from '../../config/modelOptionMappers'
import { ensureArchetypeNodeMeta } from '../generationCanvas/nodes/controls/archetypeMeta'
import { buildCatalogTaskRequest } from '../generationCanvas/runner/catalogTaskActions'
import { canRunGenerationNode, reconcileNodeModeWithConnectedReferences } from '../generationCanvas/runner/generationRunController'
import { useGenerationCanvasStore as canvas } from '../generationCanvas/store/generationCanvasStore'
import type { AssetRef } from './assetTypes'
import { audioModelActions, audioModelDraft } from './audioModelDraft'

const source: AssetRef = {
  kind: 'audio', id: 'old-result', name: '旁白.wav', renderUrl: 'oxlyc-local://asset/p/assets/dialogue.wav',
  source: 'canvas', origin: { source: 'canvas', nodeId: 'other', resultId: 'take-1' }, isHistoricalResult: true,
}
const specs: ElevenModel[] = [
  { id: 'speech', name: 'Speech', capability: 'speech' },
  { id: 'speech-dual', name: 'Dual', capability: 'speech', canConvert: true },
  { id: 'music_v2', name: 'Music', capability: 'music' },
  { id: 'elevenlabs-stem-separation', name: 'Stems', capability: 'stems' },
]
const options = toCatalogModelOptions(specs.map(spec => ({
  modelKey: spec.id, vendorKey: 'elevenlabs', kind: 'audio', enabled: true, labelZh: spec.name, meta: { elevenLabs: spec },
})))
const mappings: Mapping[] = specs.map(spec => ({
  id: spec.id, name: spec.name, vendorKey: 'elevenlabs', modelKey: spec.id, enabled: true, taskKind: 'text_to_audio',
  createdAt: '', updatedAt: '', create: elevenLabsOperation(spec),
}))

it('only offers connected, routed audio inputs, excluding speech-only and video-only modes', () => {
  const actions = audioModelActions(options, mappings)
  expect(actions.map(action => action.mode.id)).toEqual(expect.arrayContaining(['conversion', 'stems', 'reference_music', 'inpaint']))
  expect(actions.some(action => ['speech', 'music', 'video_music'].includes(action.mode.id))).toBe(false)
  expect(audioModelActions(options, [])).toEqual([])
  expect(audioModelActions(options, mappings.map(mapping => ({ ...mapping, enabled: false })))).toEqual([])
  expect(audioModelActions(options, mappings.map(mapping => ({ ...mapping, create: {
    ...mapping.create, body: { text: '{{request.params.text}}' },
  } })))).toEqual([])
})

it.each(['conversion', 'stems', 'reference_music', 'inpaint'])('creates one idle %s draft carrying the precise audio through the request builder', mode => {
  const action = audioModelActions(options, mappings).find(row => row.mode.id === mode)!
  canvas.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const node = canvas.getState().addNode(audioModelDraft(source, action))
  expect(node).toMatchObject({ categoryId: 'audio', kind: 'audio', status: 'idle', meta: {
    modelVendor: 'elevenlabs', modelKey: action.option.modelKey, archetype: { modeId: mode }, referenceAudioUrls: [source.renderUrl],
  } })
  expect(canvas.getState().nodes).toHaveLength(1)
  expect(canvas.getState().selectedNodeIds).toEqual([node.id])
  canvas.getState().restoreSnapshot(JSON.parse(JSON.stringify({ nodes: [node], edges: [], groups: [] })))
  reconcileNodeModeWithConnectedReferences(node.id)
  const restored = canvas.getState().nodes[0]
  expect(ensureArchetypeNodeMeta(restored.meta!, action.archetype)).toBeNull()
  expect(canRunGenerationNode(restored, canvas.getState())).toBe(true)
  const { request } = buildCatalogTaskRequest({ ...restored, prompt: action.mode.promptRequired ? 'piano' : '' })
  expect(request.extras?.archetype).toMatchObject({ modeId: mode })
  expect(request.extras?.archetypeInput).toMatchObject({ reference_audio_urls: [source.renderUrl] })
})

it('matches the provider-specific multipart transcription route and skips the same model on an unconfigured provider', () => {
  const model = APIMART_AUDIO_MODELS[0]
  const options = toCatalogModelOptions(['other', 'apimart'].map(vendorKey => ({
    modelKey: model.modelKey, vendorKey, kind: 'audio', enabled: true, labelZh: model.labelZh, meta: { archetypeId: model.archetypeId },
  })))
  const mappings = model.mappings.map(mapping => ({
    ...mapping, modelKey: model.modelKey, vendorKey: 'apimart', enabled: true, createdAt: '', updatedAt: '',
  }))
  const [action] = audioModelActions(options, mappings)
  expect(action).toMatchObject({ mode: { id: 'transcribe' }, option: { vendor: 'apimart' } })
  canvas.getState().restoreSnapshot({ nodes: [], edges: [], groups: [] })
  const node = canvas.getState().addNode(audioModelDraft(source, action))
  const { vendor, request } = buildCatalogTaskRequest(node)
  expect(vendor).toBe('apimart')
  expect(request.kind).toBe('transcribe')
  expect(request.extras?.archetypeInput).toMatchObject({ reference_audio_urls: [source.renderUrl] })
})
