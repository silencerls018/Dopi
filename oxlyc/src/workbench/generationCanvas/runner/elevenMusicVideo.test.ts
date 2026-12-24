import { describe, expect, it } from 'vitest'
import { elevenLabsOperation } from '../../../../electron/catalog/elevenLabsSchema'
import { taskTemplateParams, unreachableReferenceLabels } from '../../../../electron/catalog/taskParams'
import { createProjectCanvas, hydrateProjectCanvases } from '../../project/projectCanvasStore'
import { createDefaultWorkbenchProjectPayload } from '../../project/projectRecordSchema'
import { createGenerationNode } from '../model/graphOps'
import { canCompleteNodeConnection, completeNodeConnection } from '../nodes/completeNodeConnection'
import { addAssetUrlToNode } from '../nodes/nodeAssetWrite'
import { resolveReferencePanel } from '../nodes/referenceNumbering'
import { resolveNodeRenderKind } from '../nodes/resolveRenderKind'
import { useGenerationCanvasStore as canvas } from '../store/generationCanvasStore'
import { buildCatalogTaskRequest } from './catalogTaskActions'
import { normalizeCatalogTaskResult } from './catalogTaskResultParse'
import { captureGenerationOrigin, generationRunTarget, originDocument } from './generationOwner'
import { resolveGenerationReferences } from './generationReferenceResolver'
import { canRunGenerationNode, reconcileNodeModeWithConnectedReferences } from './generationRunController'
import { collectUngeneratedReferenceAncestors } from './referenceAncestors'
import { moveMusicVideo } from './musicVideoSequence'

const spec = { id: 'music_v2_5', name: 'Music v2.5', capability: 'music' } as const
const mode = (modeId: string) => ({ id: `elevenlabs-${spec.id}`, modeId })
const target = { ...createGenerationNode({ id: 'target', kind: 'audio' }),
  meta: { modelKey: spec.id, modelVendor: 'elevenlabs', elevenLabs: spec, archetype: mode('music') } }
const url = (id: string) => `oxlyc-local://asset/p/${id}.mp4`
const clip = (id: string, kind: 'asset' | 'video') => ({
  ...createGenerationNode({ id, kind }),
  result: { id, type: 'video' as const, url: url(id), createdAt: 1 },
})
const state = canvas.getState
const music = () => state().nodes.find(n => n.id === target.id)!
const request = () => buildCatalogTaskRequest(music(), { references: resolveGenerationReferences(music(), state()) }).request

describe('ElevenLabs video scoring on an audio node', () => {
  it('accepts imported and generated video edges plus uploads, and preserves the displayed order after reload', () => {
    state().restoreSnapshot({ nodes: [target, clip('a', 'asset'), clip('b', 'video')], edges: [], groups: [] })
    for (const source of ['b', 'a']) {
      state().startConnection(source)
      expect(canCompleteNodeConnection(target.id)).toBe(true)
      completeNodeConnection(target.id)
    }
    expect(music().meta?.archetype).toEqual(mode('video_music'))
    expect(addAssetUrlToNode(target.id, 'video', url('c')).status).toBe('added')
    expect(addAssetUrlToNode(target.id, 'video', url('b')).status).toBe('duplicate')
    state().restoreSnapshot(JSON.parse(JSON.stringify({ nodes: state().nodes, edges: state().edges, groups: [] })))
    expect(canRunGenerationNode(music(), state())).toBe(true)
    const urls = resolveReferencePanel(music(), state().nodes, state().edges).slots[0].urls
    expect(urls).toEqual(['b', 'a', 'c'].map(url))
    const built = request()
    expect(built.prompt).toBe('')
    expect(built.kind).toBe('text_to_audio')
    expect(taskTemplateParams(built).reference_video_urls).toEqual(urls)
    expect(unreachableReferenceLabels(built, elevenLabsOperation(spec).body)).toEqual([])
    const row = resolveReferencePanel(music(), state().nodes, state().edges).slots[0]
    state().updateNode(target.id, { meta: { ...music().meta, musicVideoOrder: moveMusicVideo(row.slot.fills, 2, 1) } })
    state().updateNode('a', { result: clip('new', 'video').result })
    state().restoreSnapshot(JSON.parse(JSON.stringify({ nodes: state().nodes, edges: state().edges, groups: [] })))
    expect(resolveReferencePanel(music(), state().nodes, state().edges).slots[0].urls).toEqual(['b', 'c', 'new'].map(url))
    expect(taskTemplateParams(request()).reference_video_urls).toEqual(['b', 'c', 'new'].map(url))
    state().disconnectEdge(state().edges.find(edge => edge.source === 'b')!.id)
    expect(taskTemplateParams(request()).reference_video_urls).toEqual(['c', 'new'].map(url))
    expect(request().extras).not.toHaveProperty('musicVideoOrder')
  })

  it('requires the video input and checks the full sequence before any truncation', () => {
    const meta = { ...target.meta, archetype: mode('video_music') }
    state().restoreSnapshot({ nodes: [{ ...target, meta }], edges: [], groups: [] })
    expect(canRunGenerationNode(music(), state())).toBe(false)
    expect(request).toThrow('1–10')
    expect(addAssetUrlToNode(target.id, 'video', url('1')).status).toBe('added')
    expect(canRunGenerationNode(music(), state())).toBe(true)
    expect(taskTemplateParams(request()).reference_video_urls).toEqual([url('1')])
    state().updateNode(target.id, { meta: { ...meta, referenceVideoUrls: Array.from({ length: 11 }, (_, i) => url(String(i))) } })
    expect(request).toThrow('1–10')
  })

  it('does not silently re-enable a hidden video upload when a user switches to text scoring', () => {
    const pending = createGenerationNode({ id: 'pending', kind: 'video' })
    state().restoreSnapshot({ nodes: [target, pending], edges: [], groups: [] })
    state().startConnection(pending.id)
    expect(state().connectToNode(target.id).ok).toBe(true)
    expect(collectUngeneratedReferenceAncestors(target.id, state())).toEqual(['pending'])
    state().updateNode(target.id, { prompt: 'soft piano', meta: { ...target.meta, referenceVideoUrls: [url('old')] } })
    reconcileNodeModeWithConnectedReferences(target.id)
    expect(collectUngeneratedReferenceAncestors(target.id, state())).toEqual([])
    expect(music().meta?.archetype).toEqual(mode('music'))
    expect(music().meta?.referenceVideoUrls).toEqual([url('old')])
    expect(taskTemplateParams(request())).not.toHaveProperty('reference_video_urls')
  })

  it.each([true, false])('keeps two distinct playable tracks on the originating canvas, active=%s', active => {
    state().restoreSnapshot(hydrateProjectCanvases('p', { ...createDefaultWorkbenchProjectPayload(),
      generationCanvas: { nodes: [target], edges: [], groups: [] } }))
    const origin = captureGenerationOrigin(target.title)
    const result = normalizeCatalogTaskResult({ id: 'scoring-1', kind: 'text_to_audio', status: 'succeeded',
      raw: { elevenLabsMode: 'video_music', separateTracks: true },
      assets: ['music', 'sfx'].map(name => ({ type: 'audio', assetName: `${name}.mp3`, url: `oxlyc-local://asset/p/${name}.mp3`, durationSeconds: 25 })) }, target)
    if (!active) createProjectCanvas('another')
    const delivery = generationRunTarget(origin, target.id)
    delivery.complete(result)
    delivery.complete(result)
    const children = originDocument(origin)!.nodes.filter(n => n.meta?.stemSourceNodeId === target.id)
    expect(children.map(n => n.title)).toEqual(['配乐', '音效'])
    expect(children.every(n => resolveNodeRenderKind(n) === 'audio-strip' && n.result?.durationSeconds === 25)).toBe(true)
    expect(children[0].position).not.toEqual(children[1].position)
    if (!active) expect(state().nodes.some(n => n.meta?.stemSourceNodeId)).toBe(false)
  })
})
