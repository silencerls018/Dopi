import { describe, it, expect } from 'vitest'
import { toCatalogModelOptions } from '../../../config/modelOptionMappers'
import { createGenerationNode } from '../model/graphOps'
import { buildNodeModelChangePatch } from './buildNodeModelChangePatch'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { canRunGenerationNode } from '../runner/generationRunController'
import { normalizeCatalogTaskResult } from '../runner/catalogTaskResultParse'
import { resolveNodeRenderKind } from './resolveRenderKind'
import { AUDIO_NODE_SIZE } from '../../../media/audioLayout'
import { NODE_RENDER_SAFETY } from '../model/generationNodeKinds'

describe('ElevenLabs catalog selection to canvas request', () => {
  it.each([
    { id: 'music_v4', name: 'Music 4', capability: 'music', expected: { music_length_ms: 30000, force_instrumental: true } },
    { id: 'eleven_v4', name: 'Voice 4', capability: 'speech', voices: [{ id: 'clone', name: 'My clone', category: 'cloned' }], expected: { voice_id: 'clone' } },
  ])('carries $id metadata and controls into the executable audio request', spec => {
    const options = toCatalogModelOptions([{ modelKey: spec.id, modelAlias: spec.id, vendorKey: 'elevenlabs', kind: 'audio', enabled: true, labelZh: spec.name, meta: { elevenLabs: spec } }])
    const node = { ...createGenerationNode({ id: 'sound', kind: 'audio' }), prompt: 'Quiet piano' }
    const patch = buildNodeModelChangePatch({ node, nodes: [node], edges: [], modelOptions: options, value: options[0].value, vendor: 'elevenlabs' })
    const { request } = buildCatalogTaskRequest({ ...node, ...patch })
    expect(request.kind).toBe('text_to_audio')
    expect(request.extras).toMatchObject(spec.expected)
    expect(patch.meta.elevenLabs).toEqual(spec)
    expect(request.extras?.modelKey).toBe(spec.id)
  })
  it.each([
    { id: 'eleven_multilingual_sts_v2', capability: 'conversion', mode: 'conversion' },
    { id: 'elevenlabs-stem-separation', capability: 'stems', mode: 'stems' },
    { id: 'music_v2_5', capability: 'music', mode: 'reference_music' },
  ])('connects an audio source into $mode and submits the actual local asset URL', spec => {
    const source = { ...createGenerationNode({ id: 'source', kind: 'asset' }), result: { id: 'r', type: 'audio' as const, url: 'oxlyc-local://asset/p/input.wav', createdAt: 1 } }
    const target = { ...createGenerationNode({ id: 'target', kind: 'audio' }), prompt: spec.capability === 'music' ? 'piano' : '', meta: { modelVendor: 'elevenlabs', modelKey: spec.id, elevenLabs: { ...spec, name: spec.id } } }
    canvas.getState().restoreSnapshot({ nodes: [source, target], edges: [], groups: [] })
    canvas.getState().startConnection(source.id)
    expect(canvas.getState().connectToNode(target.id).ok).toBe(true)
    const state = canvas.getState(), connected = state.nodes.find(n => n.id === target.id)!
    expect(canRunGenerationNode(connected, state)).toBe(true)
    const references = resolveGenerationReferences(connected, state)
    const { request } = buildCatalogTaskRequest(connected, { references })
    expect((request.extras?.archetype as { modeId?: string } | undefined)?.modeId || spec.capability).toBe(spec.mode)
    expect(request.extras?.archetypeInput).toMatchObject({ reference_audio_urls: [source.result.url] })
    expect(() => buildCatalogTaskRequest({ ...connected, meta: { ...connected.meta, referenceAudioUrls: ['oxlyc-local://asset/p/other.wav'] } }, { references })).toThrow('每次只能处理一个')
  })
  it('materializes every separated stem as a named, persistent audio asset node without duplicates', () => {
    const node = createGenerationNode({ id: 'stems', kind: 'audio' })
    canvas.getState().restoreSnapshot({ nodes: [node], edges: [], groups: [] })
    const names = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other']
    const result = normalizeCatalogTaskResult({ id: 'task-stems', kind: 'text_to_audio', status: 'succeeded', raw: { elevenLabsMode: 'stems' },
      assets: names.map(name => ({ type: 'audio', url: `oxlyc-local://asset/p/${name}.mp3`, assetName: `${name}.mp3`, durationSeconds: 60 })) }, node)
    canvas.getState().addNodeResult(node.id, result)
    canvas.getState().addNodeResult(node.id, result)
    const children = canvas.getState().nodes.filter(n => n.meta?.stemSourceNodeId === node.id)
    expect(children).toHaveLength(6)
    expect(children.map(n => n.title)).toEqual(['人声', '鼓', '贝斯', '吉他', '钢琴', '其他乐器'])
    expect(children.every(n => n.result?.type === 'audio' && n.result.durationSeconds === 60)).toBe(true)
    expect(children.every(n => resolveNodeRenderKind(n) === 'audio-strip')).toBe(true)
    expect(children[0].position.y).toBe(children[1].position.y)
    for (const [i, a] of children.entries()) for (const b of children.slice(i + 1)) {
      expect(Math.abs(a.position.x - b.position.x) >= AUDIO_NODE_SIZE.width + NODE_RENDER_SAFETY ||
        Math.abs(a.position.y - b.position.y) >= AUDIO_NODE_SIZE.height + NODE_RENDER_SAFETY).toBe(true)
    }
    const snapshot = JSON.parse(JSON.stringify({ nodes: canvas.getState().nodes, edges: [], groups: [] }))
    canvas.getState().restoreSnapshot(snapshot)
    expect(canvas.getState().nodes.filter(n => n.meta?.stemSourceNodeId === node.id)).toHaveLength(6)
    expect(canvas.getState().nodes.filter(n => n.meta?.stemSourceNodeId === node.id).every(n => resolveNodeRenderKind(n) === 'audio-strip')).toBe(true)
  })
})
