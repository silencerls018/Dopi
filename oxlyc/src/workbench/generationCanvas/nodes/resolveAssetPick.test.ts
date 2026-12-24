import { describe, expect, it } from 'vitest'
import { getArchetypeById } from '../../../config/modelArchetypes'
import { canvasNodeToAssetRefs, type AssetKind } from '../../assets/assetTypes'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { findOrphanArrayReferences } from '../runner/referenceSlots'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { buildArchetypeInputParams } from './controls/archetypeMeta'
import { addAssetUrlToNode } from './nodeAssetWrite'
import { resolveReferenceNumbering } from './referenceNumbering'
import { removePanelReference } from './removePanelReference'
import { resolveAssetPick, resolveReferenceAsset } from './resolveAssetPick'

const store = useGenerationCanvasStore.getState
function source(kind: AssetKind = 'image'): GenerationCanvasNode {
  const media = (id: string): GenerationNodeResult => ({
    id, type: kind, url: 'oxlyc-local://asset/test/' + id + '.' + ({ image: 'png', video: 'mp4', audio: 'wav' })[kind],
    createdAt: 123,
  })
  return {
    id: 'a', title: 'A', kind, position: { x: 0, y: 0 },
    result: media('current'), history: [media('current'), media('previous')],
  }
}

describe('reference picker result identity', () => {
  it('only links a live source on this canvas, including when the other canvas reuses our node ID', () => {
    const node = source()
    const [current, old] = canvasNodeToAssetRefs(node)
    expect(resolveReferenceAsset(current, 'b', [node])).toEqual({ type: 'edge', sourceNodeId: node.id })
    expect(resolveReferenceAsset({ ...current, otherCanvas: true }, 'b', [node]))
      .toEqual({ type: 'file', url: current.renderUrl })
    for (const asset of [current, old]) {
      expect(resolveReferenceAsset(asset, 'a', [node])).toEqual({ type: 'invalid', reason: 'self_reference' })
    }
  })

  it('rechecks the exact file when the main image changes or the selected result disappears', () => {
    const node = source()
    const [current, old] = canvasNodeToAssetRefs(node)
    const changed = { ...node, result: node.history![1] }
    for (const asset of [current, old]) {
      expect(resolveReferenceAsset(asset, 'b', [changed])).toEqual({ type: 'file', url: asset.renderUrl })
    }
    expect(resolveReferenceAsset(old, 'b', [{ ...node, history: [] }])).toMatchObject({ type: 'invalid' })
    expect(resolveReferenceAsset(current, 'b', [])).toMatchObject({ type: 'invalid' })
    expect(resolveReferenceAsset({ ...old, renderUrl: current.renderUrl }, 'b', [node])).toMatchObject({ type: 'invalid' })
  })

  it('cannot pin a poster as the video', () => {
    const node = source('video')
    const poster = 'https://cdn/poster.png'
    node.result = { ...node.result!, url: undefined, thumbnailUrl: poster }
    expect(resolveAssetPick({ sourceNodeId: node.id, url: poster, kind: 'video' }, 'b', [node])).toMatchObject({ type: 'invalid' })
  })

  it('keeps a pinned version distinct from an existing edge, including after regeneration', () => {
    const node = source()
    const target: GenerationCanvasNode = {
      id: 'b', title: 'B', kind: 'image', prompt: '', position: { x: 0, y: 0 },
      meta: { archetype: { id: 'gpt-image-2', modeId: 'i2i' } },
    }
    store().restoreSnapshot({ nodes: [node, target], edges: [] })
    store().connectNodes(node.id, target.id, 'reference')
    const old = canvasNodeToAssetRefs(node)[1]
    const pick = resolveReferenceAsset(old, target.id, store().nodes)
    if (pick.type !== 'file') throw new Error('Expected a pinned file')
    expect(addAssetUrlToNode(target.id, 'image', pick.url).status).toBe('added')
    const url = 'https://cdn/regenerated.png'
    store().updateNode(node.id, { result: { id: 'new', type: 'image', url, createdAt: 456 } })
    const { nodes, edges } = store()
    const saved = nodes.find(n => n.id === target.id)!
    expect(resolveReferenceNumbering(saved, nodes, edges).map(ref => ref.url)).toEqual([url, old.renderUrl])
    const refs = resolveGenerationReferences(saved, { nodes, edges })
    expect(buildArchetypeInputParams(saved.meta!, getArchetypeById('gpt-image-2')!, refs).input_urls)
      .toEqual([url, old.renderUrl])
    const removal = removePanelReference(saved, nodes, edges, 'referenceImageUrls', old.renderUrl)
    expect(removal.edgeIds).toEqual([])
    expect(resolveReferenceNumbering({ ...saved, ...removal.patch }, nodes, edges).map(ref => ref.url)).toEqual([url])
  })

  it.each([
    ['gpt-image-2', 'i2i', 'image', 'input_urls'],
    ['seedance-2', 'omni', 'image', 'reference_image_urls'],
    ['seedance-2', 'omni', 'video', 'reference_video_urls'],
    ['seedance-2', 'omni', 'audio', 'reference_audio_urls'],
  ] as const)('preserves the exact %s %s %s file through save, reload, submission and removal', (id, modeId, kind, input) => {
    const node = source(kind)
    const target: GenerationCanvasNode = {
      id: 'b', title: 'B', kind: id === 'gpt-image-2' ? 'image' : 'video', prompt: '', position: { x: 0, y: 0 },
      meta: { archetype: { id, modeId } },
    }
    store().restoreSnapshot({ nodes: [node, target], edges: [] })
    const old = canvasNodeToAssetRefs(node)[1]
    const pick = resolveReferenceAsset(old, target.id, store().nodes)
    if (pick.type !== 'file') throw new Error('Expected a pinned file')
    expect(addAssetUrlToNode(target.id, kind, pick.url).status).toBe('added')
    expect(addAssetUrlToNode(target.id, kind, pick.url).status).toBe('duplicate')

    store().restoreSnapshot(JSON.parse(JSON.stringify(store().readDocumentSnapshot())))
    const { nodes, edges } = store()
    const saved = nodes.find(n => n.id === target.id)!
    expect(edges).toEqual([])
    expect(findOrphanArrayReferences(nodes, edges)).toEqual([])
    expect(resolveReferenceNumbering(saved, nodes, edges)).toMatchObject([{ kind, index: 1, url: old.renderUrl }])
    const refs = resolveGenerationReferences(saved, { nodes, edges })
    const wire = buildArchetypeInputParams(saved.meta!, getArchetypeById(id)!, refs)
    expect(wire[input]).toEqual([old.renderUrl])
    const key = { image: 'referenceImageUrls', audio: 'referenceAudioUrls', video: 'referenceVideoUrls' }[kind]
    const removal = removePanelReference(saved, nodes, edges, key, old.renderUrl)
    expect(removal.edgeIds).toEqual([])
    expect(removal.patch.meta?.[key]).toEqual([])
  })
})
