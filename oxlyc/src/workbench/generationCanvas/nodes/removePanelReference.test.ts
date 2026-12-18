import { describe, expect, it, onTestFinished } from 'vitest'
import { encodeMention } from '../../assets/promptMentions'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { reconcileCanvasMagicReferences } from './automaticMagicReferences'
import { referencePanelSlot, resolveReferencePanel } from './referenceNumbering'
import { removePanelReference } from './removePanelReference'

const image = 'oxlyc-local://asset/proj/cast.png'
const other = 'oxlyc-local://asset/proj/other.png'
const source = { name: '演员', canvasId: 'cast', nodeId: 'actor' }
const binding = { ...source, url: image, ordinal: 0, addedName: true }
const saved = { ...source, id: 'node:cast:actor', tag: source.name, imageUrl: image }

function shot(modeId: string, meta: Record<string, unknown>): GenerationCanvasNode {
  return {
    id: 'shot', kind: 'video', title: '镜头', position: { x: 0, y: 0 },
    prompt: '[素材引用]\n' + encodeMention(image) + ' 演员；',
    meta: { archetype: { id: 'seedance-2', modeId }, magicReferenceBindings: [binding], videoAssetBindings: [saved], ...meta },
  }
}

describe('removePanelReference', () => {
  it('removes the direct file and its repeated chips and bindings without touching other files or edges', () => {
    const keep = { ...binding, name: '场景', url: other, nodeId: 'other' }
    const keepVideo = { ...saved, name: '场景', tag: '场景', imageUrl: other, nodeId: 'other', id: 'node:cast:other' }
    const target = shot('omni', {
      referenceImageUrls: [image, other],
      magicReferenceBindings: [binding, keep, { ...binding, ordinal: 1 }],
      videoAssetBindings: [saved, keepVideo],
    })
    target.prompt += '\n' + encodeMention(other) + ' 场景；\n' + encodeMention(image) + ' 演员；'
    const manual: GenerationCanvasNode = {
      id: 'manual', title: '手动', kind: 'image', position: { x: 0, y: 0 },
      result: { id: 'r', type: 'image', url: 'https://example.org/manual.png', createdAt: 1 },
    }
    const edges: GenerationCanvasEdge[] = [{ id: 'ref', mode: 'character_ref', source: manual.id, target: target.id }]
    const { patch, edgeIds } = removePanelReference(target, [target, manual], edges, 'referenceImageUrls', image)
    expect(edgeIds).toEqual([])
    expect(patch.prompt).not.toContain(encodeMention(image))
    expect(patch.prompt).toContain(encodeMention(other))
    expect(patch.meta?.magicReferenceBindings).toEqual([keep])
    expect(patch.meta?.videoAssetBindings).toEqual([keepVideo])
    expect(patch.meta?.referenceImageUrls).toEqual([other])
    expect(target.meta?.referenceImageUrls).toEqual([image, other])
    const next = { ...target, ...patch }
    expect(referencePanelSlot(resolveReferencePanel(next, [next, manual], edges), 'referenceImageUrls')?.urls)
      .toEqual([manual.result!.url, other])
  })

  it.each(['firstFrameUrl', 'lastFrameUrl'] as const)('clears %s and its legacy aliases from display and submission', key => {
    const first = key === 'firstFrameUrl'
    const opposite = first ? 'lastFrameUrl' : 'firstFrameUrl'
    const target = shot('firstlast', {
      [key]: image, [opposite]: other, [key + '_nodeRef']: 'actor',
      [first ? 'first_frame_url' : 'last_frame_url']: image,
      [first ? 'firstFrameRef' : 'lastFrameRef']: image,
      [first ? 'firstFrameReference' : 'lastFrameReference']: image,
    })
    const { patch, edgeIds } = removePanelReference(target, [target], [], key, image)
    expect(edgeIds).toEqual([])
    const next = { ...target, ...patch }
    expect(next.prompt).not.toContain(encodeMention(image))
    expect(next.meta?.magicReferenceBindings).toEqual([])
    expect(next.meta?.videoAssetBindings).toEqual([])
    expect(next.meta?.[key + '_nodeRef']).toBeFalsy()
    expect(referencePanelSlot(resolveReferencePanel(next, [next], []), key)?.urls).toEqual([])
    const sent = resolveGenerationReferences(next)
    expect(sent[key]).toBeUndefined()
    expect(sent[opposite]).toBe(other)
  })

  it('preserves shared chips and bindings while the same file remains wired to the other frame', () => {
    const target = shot('firstlast', { firstFrameUrl: image })
    const manual: GenerationCanvasNode = {
      id: 'manual', title: '尾帧', kind: 'image', position: { x: 0, y: 0 },
      result: { id: 'r', type: 'image', url: image, createdAt: 1 },
    }
    const edges: GenerationCanvasEdge[] = [{ id: 'last', mode: 'last_frame', source: manual.id, target: target.id }]
    const { patch, edgeIds } = removePanelReference(target, [target, manual], edges, 'firstFrameUrl', image)
    const next = { ...target, ...patch }
    expect(edgeIds).toEqual([])
    expect(next.meta?.firstFrameUrl).toBeFalsy()
    expect(next.prompt).toEqual(target.prompt)
    expect(next.meta?.magicReferenceBindings).toEqual([binding])
    expect(next.meta?.videoAssetBindings).toEqual([saved])
    const last = removePanelReference(next, [next, manual], edges, 'lastFrameUrl', image)
    expect(last.edgeIds).toEqual(['last'])
    expect(last.patch.prompt).not.toContain(encodeMention(image))
    expect(last.patch.meta?.magicReferenceBindings).toEqual([])
    expect(last.patch.meta?.videoAssetBindings).toEqual([])
  })

  it('ignores a stale click after the visible asset changed', () => {
    const target = shot('first', { firstFrameUrl: other })
    expect(removePanelReference(target, [target], [], 'firstFrameUrl', image)).toEqual({ patch: {}, edgeIds: [] })
  })

  it.each([
    ['sourceVideoUrl', 'clip.mp4'],
    ['referenceVideoUrls', 'clip.mp4'],
    ['referenceAudioUrls', 'voice.mp3'],
  ])('removes a direct %s file while preserving the image', (key, file) => {
    const url = 'oxlyc-local://asset/proj/' + file
    const single = key === 'sourceVideoUrl'
    const target = shot('omni', {
      ...(single && { archetype: { id: 'happyhorse', modeId: 'edit' } }),
      [key]: single ? url : [url], referenceImageUrls: [image],
      magicReferenceBindings: [binding, { ...binding, url, nodeId: file, canvasId: 'project-assets' }],
    })
    target.prompt += '\n' + encodeMention(url)
    const { patch, edgeIds } = removePanelReference(target, [target], [], key, url)
    const next = { ...target, ...patch }
    expect(edgeIds).toEqual([])
    expect(next.prompt).not.toContain(encodeMention(url))
    expect(next.prompt).toContain(encodeMention(image))
    expect(next.meta?.magicReferenceBindings).toEqual([binding])
    expect(next.meta?.videoAssetBindings).toEqual([saved])
    expect(referencePanelSlot(resolveReferencePanel(next, [next], []), key)?.urls).toEqual([])
  })

  it('does not reconnect an explicitly removed file on automatic reconciliation or reload', () => {
    const graph = useGenerationCanvasStore.getState
    const previous = graph().readDocumentSnapshot()
    const project = useProjectCanvasStore.getState()
    const { automaticReferences } = useCanvasComposerPreference.getState()
    onTestFinished(() => {
      useCanvasComposerPreference.setState({ automaticReferences })
      useProjectCanvasStore.setState(project)
      graph().restoreSnapshot(previous)
    })
    const actor: GenerationCanvasNode = {
      id: source.nodeId, kind: 'image', title: source.name, categoryId: 'cast', position: { x: 1, y: 2 },
      result: { id: 'remote', type: 'image', url: image, createdAt: 1 },
    }
    useProjectCanvasStore.setState({ projectId: 'proj', activeCanvasId: 'main', canvases: [
      { id: source.canvasId, name: '角色', createdAt: 1, updatedAt: 1, snapshot: { nodes: [actor], edges: [], groups: [] } },
    ] })
    useCanvasComposerPreference.setState({ automaticReferences: true })
    const draft = shot('omni', { magicReferenceBindings: [], videoAssetBindings: [] })
    draft.prompt = '[素材引用]\n@演员；'
    graph().restoreSnapshot({ nodes: [draft], edges: [], groups: [] })
    reconcileCanvasMagicReferences([], true)
    const linked = graph().nodes[0]
    expect(linked.meta?.referenceImageUrls).toEqual([image])
    expect(linked.meta?.videoAssetBindings).toMatchObject([{ imageUrl: image }])
    const { patch, edgeIds } = removePanelReference(linked, graph().nodes, graph().edges, 'referenceImageUrls', image)
    expect(edgeIds).toEqual([])
    graph().updateNode(linked.id, patch)
    reconcileCanvasMagicReferences([], true)
    graph().restoreSnapshot(graph().readDocumentSnapshot())
    reconcileCanvasMagicReferences([], true)
    expect(graph().nodes).toHaveLength(1)
    expect(graph().edges).toEqual([])
    expect(graph().nodes[0].prompt).not.toContain('@')
    expect(graph().nodes[0].meta).toMatchObject({ referenceImageUrls: [], magicReferenceBindings: [], videoAssetBindings: [] })
  })
})
