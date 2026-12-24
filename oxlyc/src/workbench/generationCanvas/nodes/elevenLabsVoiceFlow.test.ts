import { describe, expect, it } from 'vitest'
import { voiceCloneDurationAdvice } from '../../music/voiceCloneSamples'
import { connectedVoiceSamples, needsElevenLabsClone, cloneResultMeta, voiceSamplesKey } from '../model/elevenLabsVoiceSamples'
import { validateReferenceEdge } from '../agent/referenceEdgeCapability'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { buildModelSelectOptions } from '../../common/useDedupedModelSelect'
import { dedupeModelOptions } from '../../../config/modelIdentity'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import { elevenLabsArchetype } from '../../../../electron/catalog/elevenLabsSchema'
import { createGenerationNode } from '../model/graphOps'

const spec = { id: 'eleven_v4', name: 'Eleven v4', capability: 'speech', voices: [{ id: 'stock', name: 'Stock', category: 'premade' }] }
const target = { ...createGenerationNode({ id: 'target', kind: 'audio' }), prompt: '你好', meta: { modelVendor: 'elevenlabs', modelKey: spec.id, elevenLabs: spec, voice_id: 'stock' } }
const sample = { ...createGenerationNode({ id: 'sample', kind: 'asset' }), title: '录音', result: { id: 'r', createdAt: 1, type: 'audio' as const, url: 'oxlyc-local://sample.wav' } }
const edge = { id: 'edge', source: sample.id, target: target.id, mode: 'reference' as const }

describe('ElevenLabs canvas voice workflow', () => {
  it('accepts audio as an explicit cloning sample, but never sends sample audio to TTS', () => {
    expect(validateReferenceEdge(sample, target, 'reference')).toEqual({ ok: true })
    expect(connectedVoiceSamples(target, [target, sample], [edge])).toHaveLength(1)
    expect(needsElevenLabsClone(target, [target, sample], [edge])).toBe(true)
    const refs = resolveGenerationReferences(target, { nodes: [sample, target], edges: [edge] })
    expect(refs.referenceAudios).toEqual([])
    expect(refs.referenceImages).toEqual([])
    const result = { voiceId: 'clone', requiresVerification: false, message: 'created' }
    const next = { ...target, meta: cloneResultMeta(target.meta, result, '我的音色', voiceSamplesKey(connectedVoiceSamples(target, [target, sample], [edge]))) }
    expect(needsElevenLabsClone(next, [sample, next], [edge])).toBe(false)
    const { request } = buildCatalogTaskRequest(next, { references: refs })
    expect(request.extras).toMatchObject({ voice_id: 'clone' })
    expect(JSON.stringify(request)).not.toContain(sample.result.url)
    expect(elevenLabsArchetype(spec.id, next.meta)?.modes[0].params[0].options).toContainEqual({ value: 'clone', label: '我的音色 · 克隆' })
  })
  it('shows the chosen live voice while the catalog refreshes without reviving deleted voices', () => {
    const choice = { id: 'live', name: '刚刚选择的音色', category: 'cloned' }
    const meta = { ...target.meta, voice_id: choice.id, elevenLabsSelectedVoice: choice }
    const options = (value: unknown) => elevenLabsArchetype(spec.id, value)?.modes[0].params.find(p => p.key === 'voice_id')?.options
    expect(options(meta)).toContainEqual({ value: choice.id, label: choice.name + ' · 克隆' })
    expect(options({ ...meta, voice_id: 'stock' })).toHaveLength(1)
    expect(options({ ...meta, elevenLabs: { ...spec, deletedVoiceIds: ['live'] } })).toHaveLength(1)
    expect(options({ ...meta, elevenLabs: { ...spec, voices: [...spec.voices, choice] } })).toHaveLength(2)
    const { request } = buildCatalogTaskRequest({ ...target, meta })
    expect(request.extras).toMatchObject({ voice_id: 'live' })
    expect(request.extras).not.toHaveProperty('elevenLabsSelectedVoice')
  })
  it('requires a new clone after changing samples and does not select an unverified clone', () => {
    const next = { ...target, meta: cloneResultMeta(target.meta, { voiceId: 'clone', requiresVerification: true, message: '' }, '待验证', sample.result.url) }
    expect(next.meta.voice_id).toBe('stock')
    expect(needsElevenLabsClone(next, [sample, next], [edge])).toBe(true)
    const chosen = { ...next, meta: { ...next.meta, elevenLabsVoiceMode: 'existing' } }
    expect(needsElevenLabsClone(chosen, [sample, chosen], [edge])).toBe(false)
    const stale = { ...next, meta: cloneResultMeta(target.meta, { voiceId: 'clone', requiresVerification: false, message: '' }, '已克隆', 'old.wav') }
    expect(needsElevenLabsClone(stale, [sample, stale], [edge])).toBe(true)
  })
  it('accepts music demo audio through the reference workflow, and rejects image cloning samples', () => {
    const music = { ...target, meta: { ...target.meta, modelKey: 'music_v2', elevenLabs: { id: 'music_v2', name: 'Music v2', capability: 'music' } } }
    expect(validateReferenceEdge(sample, music, 'reference').ok).toBe(true)
    expect(validateReferenceEdge({ ...sample, result: { ...sample.result, type: 'image' } }, target, 'reference').ok).toBe(false)
  })
  it('shows purpose and V4 variant differences in the actual deduplicated model picker', () => {
    const models = [spec, { ...spec, id: 'eleven_v4_turbo', name: 'Eleven v4 Turbo' }, { id: 'music_v2_5', name: 'Music v2.5', capability: 'music' }]
    const options = toCatalogModelOptions(models.map(m => ({ vendorKey: 'elevenlabs', modelKey: m.id, kind: 'audio', labelZh: m.name, enabled: true, meta: { elevenLabs: m } })) as never)
    const rows = buildModelSelectOptions(dedupeModelOptions(options), () => false)
    expect(rows.map(r => r.label)).toEqual(['配音 · Eleven v4 · 质量优先', '配音 · Eleven v4 Turbo · 低延迟', '配乐 · Music v2.5'])
  })
  it('warns on 5 seconds, combines samples, and does not invent a ten-second hard minimum', () => {
    expect(voiceCloneDurationAdvice([5])).toMatchObject({ total: 5, warning: true })
    expect(voiceCloneDurationAdvice([5]).message).toContain('仍然创建')
    expect(voiceCloneDurationAdvice([30, 40])).toMatchObject({ total: 70, warning: false })
    expect(voiceCloneDurationAdvice([200]).warning).toBe(true)
    expect(voiceCloneDurationAdvice([null, 30]).message).toContain('无法读取')
  })
})
