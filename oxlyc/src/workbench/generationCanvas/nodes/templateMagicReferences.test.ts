import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import type { DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'
import { encodeMention } from '../../assets/promptMentions'
import { dramaReferenceAssets } from '../../assets/useDramaVideoReferences'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { magicBindings } from '../model/magicReferenceBindings'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { applyMagicReferences } from './applyMagicReferences'
import { reconcileCanvasMagicReferences } from './automaticMagicReferences'
import { buildProjectReferenceCandidates } from './magicReferenceLinks'
import { manualReferenceIntents } from './manualMagicReferences'
import { manualLinkCandidate } from './manualReferenceReport'

const graph = useGenerationCanvasStore.getState
const canvasId = 'here', projectId = 'proj'
const title = '宇宙深处（星舰残骸）'
const space: GenerationCanvasNode = {
  id: 'empty', title, kind: 'image', categoryId: 'scene', status: 'idle', position: { x: 1, y: 2 },
  meta: { assetId: 'scene-space', groupKey: 'script:scene:场景' },
}
const satellite = { ...space, id: 'satellite', title: '崩裂的卫星', meta: { ...space.meta, assetId: 'scene-satellite' } }
const binding = (node: GenerationCanvasNode) =>
  ({ id: node.meta!.assetId, nodeId: node.id, name: node.title, tag: node.title, canvasId })
const shot: GenerationCanvasNode = {
  id: 'video', title: '镜头', kind: 'video', position: { x: 1, y: 2 },
  prompt: '[素材引用]\n@宇宙深处 宇宙深处（星舰残骸），战场尾声；\n@崩裂的卫星 崩裂的卫星，裂缝扩张；',
  meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, videoAssetBindings: [binding(space), binding(satellite)] },
}
function card(id: string, name: string, aliases: string[] = []): DramaVideoAsset {
  const url = 'oxlyc-local://asset/proj/.oxlyc/drama-media/' + id + '.png'
  return { id, name, aliases, category: 'scene', canvasIds: [canvasId], sceneIds: ['1-1'], imageUrl: url, finalImageUrl: url,
    imageVersionId: id + ':image:v1' }
}
const approved = card('library-space', '宇宙深处', [title])
const moon = card('library-satellite', satellite.title)
const reset = (...nodes: GenerationCanvasNode[]) => graph().restoreSnapshot({ nodes, edges: [], groups: [] })
const run = (cards = [approved, moon]) => reconcileCanvasMagicReferences(dramaReferenceAssets(projectId, cards), true)
function manual(cards = [approved, moon]) {
  const { nodes, edges } = graph()
  const candidates = buildProjectReferenceCandidates({ activeCanvasId: canvasId, projectId, currentNodes: nodes,
    canvases: [], targetNodeId: shot.id, projectAssets: dramaReferenceAssets(projectId, cards).map(row => ({ ...row, url: row.renderUrl })) })
  return manualReferenceIntents(nodes[0], nodes, edges, candidates, undefined, projectId)
}
const single = { ...shot, prompt: '[素材引用]\n@崩裂的卫星 崩裂的卫星，裂缝扩张；',
  meta: { ...shot.meta, videoAssetBindings: [binding(satellite)] } }

beforeEach(() => {
  useProjectCanvasStore.setState({ projectId, activeCanvasId: canvasId, canvases: [] })
  useCanvasComposerPreference.getState().setAutomaticReferences(true)
})
afterEach(() => { useCanvasComposerPreference.getState().setAutomaticReferences(false) })

describe('approved library media for idle imported slots', () => {
  it.each([true, false])('connects both real images once, replacing legacy bindings even for a shortened tag (automatic=%s)', automatic => {
    reset(shot, space, satellite)
    if (automatic) { run(); run() }
    else {
      const choices = manual()
      expect(choices.map(item => manualLinkCandidate(item)?.url)).toEqual([approved.imageUrl, moon.imageUrl])
      expect(applyMagicReferences(shot.id, choices)).toMatchObject({ connected: 2, failed: 0 })
    }
    const target = graph().nodes[0]
    expect(target.prompt).toBe(shot.prompt!.replace('@宇宙深处', encodeMention(approved.imageUrl!))
      .replace('@崩裂的卫星', encodeMention(moon.imageUrl!)))
    expect(magicBindings(target)).toMatchObject([{ name: approved.name, addedName: false }, { name: moon.name, addedName: false }])
    expect(target.meta?.videoAssetBindings).toMatchObject([approved, moon].map(row => ({
      id: row.id, imageUrl: row.imageUrl, tag: row.name, referencePolicy: automatic ? 'follow' : 'pinned',
    })))
    expect(graph().edges.map(edge => graph().nodes.find(row => row.id === edge.source)?.result?.url))
      .toEqual([approved.imageUrl, moon.imageUrl])
    expect(graph().nodes.find(row => row.id === space.id)?.result).toBeFalsy()
  })

  it('resolves an unbound pasted full alias and reuses a library image already on this canvas', () => {
    const pasted = { ...shot, prompt: '[素材引用]\n@' + title + ' ' + title + '，战场尾声；',
      meta: { ...shot.meta, videoAssetBindings: [] } }
    reset(pasted, space)
    run()
    const first = graph().edges[0]?.source
    expect(first).toBeTruthy()
    graph().addNode({ title: '镜头二', kind: 'video', prompt: pasted.prompt, meta: shot.meta })
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([first, first])
  })

  it('keeps explicit selections, deleted references, active jobs and ambiguous names untouched', () => {
    for (const extra of [{ referencePolicy: 'pinned' }, { imageUrl: approved.imageUrl }, { imageVersionId: 'selected' },
      { id: 'node:here:satellite' }, { id: moon.imageVersionId }]) {
      const target = { ...single, meta: { ...single.meta, videoAssetBindings: [{ ...binding(satellite), ...extra }] } }
      reset(target, satellite)
      run([moon])
      expect(graph().edges).toEqual([])
    }
    for (const draft of [{ status: 'running' as const }, { meta: {} }, { locked: true }]) {
      reset(single, { ...satellite, ...draft })
      // A restored session clears in-flight status. Start the job after the snapshot is live.
      if (draft.status) {
        graph().updateNode(satellite.id, { status: draft.status })
        expect(graph().nodes[1].status).toBe('running')
      }
      run()
      expect(graph().edges).toEqual([])
      expect(manualLinkCandidate(manual()[0])).toBeUndefined()
    }
    reset(single, satellite)
    const ambiguous = [moon, card('another', moon.name)]
    run(ambiguous)
    expect(graph().edges).toEqual([])
    expect(manualLinkCandidate(manual(ambiguous)[0])).toBeUndefined()
    reset({ ...single, meta: { ...single.meta, magicReferencePendingChoices: [{ name: moon.name, mediaKind: 'image' }] } }, satellite)
    run()
    expect(graph().edges).toEqual([])
  })

  it('does not let an empty template hide a reference to its approved logical card', () => {
    const url = buildDramaCardReference(projectId, moon.id, moon.name)
    const target = { ...single, prompt: '[素材引用]\n' + encodeMention(url) + ' ' + moon.name + '；' }
    reset(target, satellite)
    expect(manualLinkCandidate(manual()[0])?.url).toBe(moon.imageUrl)
    run()
    expect(graph().edges).toHaveLength(1)
    expect(graph().nodes[0].meta?.videoAssetBindings).toMatchObject([{ id: moon.id, imageUrl: moon.imageUrl }])
  })
})
