import { beforeEach, describe, expect, it } from 'vitest'
import type { AssetRef } from '../../assets/assetTypes'
import { dramaReferenceAssets } from '../../assets/useDramaVideoReferences'
import { encodeMention } from '../../assets/promptMentions'
import { switchProjectCanvas, useProjectCanvasStore } from '../../project/projectCanvasStore'
import { magicBindings } from '../model/magicReferenceBindings'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { useCanvasComposerPreference } from '../store/canvasComposerPreference'
import { applyMagicReferences, uniqueLocalReference } from './applyMagicReferences'
import { reconcileCanvasMagicReferences } from './automaticMagicReferences'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from './magicReferenceLinks'
import { sceneCharacterLooks } from '../../project/videoAssetCatalog'
import { manualReferenceIntents } from './manualMagicReferences'
import { buildMentionCandidates } from './mentionCandidates'

const graph = useGenerationCanvasStore.getState
const video: GenerationCanvasNode = { id: 'target', title: '镜头一', kind: 'video', position: { x: 0, y: 0 },
  prompt: '@阿青：入场。\n@阿青 阿青：回头。', meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }
const asset = (id: string): GenerationCanvasNode => ({ id, title: '阿青', kind: 'asset', categoryId: 'cast',
  position: { x: 10, y: 20 }, result: { id, type: 'image', url: 'oxlyc-local://asset/proj/' + id + '.png', createdAt: 1 } })
const remote = asset('away')
const entry = { id: 'other', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { nodes: [remote], edges: [], groups: [] } }
function matches() {
  const state = useProjectCanvasStore.getState()
  const nodes = graph().nodes
  return findMagicReferenceIntents(nodes[0].prompt!, buildProjectReferenceCandidates({ activeCanvasId: state.activeCanvasId,
    canvases: state.canvases, currentNodes: nodes, targetNodeId: 'target' }))
}
const run = () => reconcileCanvasMagicReferences([], true)
const reset = (nodes: GenerationCanvasNode[]) => graph().restoreSnapshot({ nodes, edges: [], groups: [] })
const setAutomatic = (enabled: boolean) => useCanvasComposerPreference.getState().setAutomaticReferences(enabled)
function pick(id: string) {
  return applyMagicReferences('target', matches().map(intent => ({ ...intent, candidates: intent.candidates.filter(row => row.nodeId === id) })))
}

beforeEach(() => {
  setAutomatic(false)
  useProjectCanvasStore.setState({ projectId: 'proj', activeCanvasId: 'here', canvases: [entry] })
  reset([video])
})

describe('video reference selection across numbered canvases', () => {
  const names = ['ROBIN LANE / ALEX FINCH', 'ROBIN LANE', 'ALEX FINCH']
  const look = (id: string, name: string, sceneIds: string[]) => ({ id, name, category: 'character' as const,
    roleNames: names, aliases: names.filter(n => n !== name), sceneIds, canvasIds: [], imageUrl: 'oxlyc-local://asset/proj/' + id + '.png' })
  const flashback = look('past', '学徒时期的围裙', ['01', '15'])
  const jacket = look('jacket', 'ROBIN LANE', ['02'])
  const training = look('gear', '展馆检修工作服', ['03', '05', '10', '14'])
  const looks = [flashback, jacket, training]
  const files = dramaReferenceAssets('proj', looks)
  const projectAssets = files.map(f => ({ id: f.id, kind: f.kind, name: f.name, url: f.renderUrl, dramaAsset: f.dramaAsset }))

  it.each(['1-3', '1-5', '1-10', '1-14'])('links the published training look on %s, ahead of a local node named for the character', scene => {
    const scope = sceneCharacterLooks(looks, scene, scene)
    const target = { ...video, prompt: '@ROBIN LANE；@Alex Finch。' }
    const local = { ...asset('old'), title: 'ROBIN LANE', result: { ...asset('old').result!, url: jacket.imageUrl } }
    reset([target, local]); setAutomatic(true)
    const picker = buildMentionCandidates({ target, nodes: [local], edges: [], query: 'Robin Lane', libraryAssets: projectAssets,
      sceneLooks: scope, currentLabel: () => '' })
    expect(picker.map(row => row.url)).toEqual([training.imageUrl])
    reconcileCanvasMagicReferences(files, true, true, scope)
    expect(magicBindings(graph().nodes[0]).map(row => row.url)).toEqual([training.imageUrl, training.imageUrl])
    expect(graph().edges.map(row => graph().nodes.find(n => n.id === row.source)?.result?.url)).toEqual([training.imageUrl])
  })

  it('keeps a deleted scene-library reference off the canvas across reconciliation, redo and reload until manually linked', () => {
    const kit = look('match-kit', '展馆蓝色罩衣·07号', ['17', '18', '19', '20'])
    const library = dramaReferenceAssets('proj', [flashback, kit])
    const scope = sceneCharacterLooks([flashback, kit], 'here', '1-17')
    const reconcile = () => reconcileCanvasMagicReferences(library, true, true, scope)
    const target = { ...video, prompt: '@ROBIN LANE。' }
    reset([target])
    setAutomatic(true)
    reconcile()
    const [binding] = magicBindings(graph().nodes[0])
    expect(binding.url).toBe(kit.imageUrl)

    graph().deleteNode(binding.nodeId)
    reconcile()
    expect(graph().nodes.map(node => node.id)).toEqual([target.id])
    expect(graph().edges).toHaveLength(0)
    expect(graph().nodes[0].prompt).toBe(target.prompt)

    graph().undo()
    reconcile()
    expect(graph().edges.map(edge => edge.source)).toEqual([binding.nodeId])
    graph().redo()
    graph().restoreSnapshot(JSON.parse(JSON.stringify(graph().readDocumentSnapshot())))
    reconcile()
    expect(graph().nodes.map(node => node.id)).toEqual([target.id])

    const candidates = buildProjectReferenceCandidates({ currentNodes: graph().nodes, activeCanvasId: 'here',
      targetNodeId: target.id, canvases: [], projectAssets: library.map(f => ({
        id: f.id, kind: f.kind, name: f.name, url: f.renderUrl, dramaAsset: f.dramaAsset,
      })) })
    const choices = manualReferenceIntents(graph().nodes[0], graph().nodes, graph().edges, candidates, scope)
    expect(applyMagicReferences(target.id, choices).connected).toBe(1)
    reconcile()
    expect(magicBindings(graph().nodes[0]).map(row => row.url)).toEqual([kit.imageUrl])
    expect(graph().nodes[0].meta?.magicReferencePendingChoices).toEqual([])
  })

  it('waits for missing or ambiguous scene looks and offers a scene correction for a pinned legacy chip only on manual selection', () => {
    const target = { ...video, prompt: '@ROBIN LANE。' }
    setAutomatic(true); reset([target])
    reconcileCanvasMagicReferences(files.filter(f => f.renderUrl !== training.imageUrl), true, true, sceneCharacterLooks(looks, 'here', '1-5'))
    expect(graph().edges).toHaveLength(0)
    const otherLook = look('bedroom', '居家', ['01'])
    reconcileCanvasMagicReferences(files, true, true, sceneCharacterLooks([...looks, otherLook], 'here', '1-1'))
    expect(graph().edges).toHaveLength(0)
    const bound = { ...target, prompt: encodeMention(jacket.imageUrl), meta: { ...target.meta, referenceImageUrls: [jacket.imageUrl] } }
    reset([bound])
    const scope = sceneCharacterLooks(looks, 'here', '1-5')
    reconcileCanvasMagicReferences(files, true, true, scope)
    expect(graph().nodes[0].prompt).toBe(bound.prompt)
    const candidates = buildProjectReferenceCandidates({ currentNodes: [bound], activeCanvasId: 'here', targetNodeId: bound.id, canvases: [], projectAssets })
    const [choice] = manualReferenceIntents(bound, [bound], [], candidates, scope)
    expect(choice.candidates.map(row => row.url)).toEqual([training.imageUrl])
    expect(applyMagicReferences(bound.id, [choice]).connected).toBe(1)
    expect(graph().nodes[0].prompt).toBe(encodeMention(training.imageUrl))
  })

  it('can still link the same character’s voice and a different shot after removing the character image', () => {
    const scope = sceneCharacterLooks(looks, 'here', '1-5')
    const reconcile = () => reconcileCanvasMagicReferences(files, true, true, scope)
    reset([{ ...video, prompt: '@ROBIN LANE。\nROBIN LANE音色参考：@ROBIN LANE' }])
    setAutomatic(true)
    reconcile()
    const [image] = magicBindings(graph().nodes[0])
    graph().deleteNode(image.nodeId)
    const voice = { ...asset('voice'), title: 'ROBIN LANE', kind: 'audio' as const,
      result: { id: 'voice', type: 'audio' as const, url: 'oxlyc-local://asset/proj/voice.wav', createdAt: 1 } }
    graph().restoreGraph([voice, { ...video, id: 'new-shot', prompt: '@ROBIN LANE。' }], [])
    reconcile()
    reconcile()
    expect(magicBindings(graph().nodes[0]).map(binding => binding.url)).toEqual([voice.result.url])
    expect(graph().edges.filter(edge => edge.target === video.id).map(edge => edge.source)).toEqual([voice.id])
    expect(magicBindings(graph().nodes.find(node => node.id === 'new-shot')!)[0].url).toBe(training.imageUrl)
  })
  it('links on import only when enabled, includes the cast category and restores both original mention spellings on delete', () => {
    reset([video, asset('local')])
    run()
    expect(graph().edges).toHaveLength(0)
    expect(matches().every(uniqueLocalReference)).toBe(true)
    setAutomatic(true)
    run()
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual(['local'])
    expect(graph().nodes[0].prompt).toContain('@[asset:')
    graph().deleteNode('local')
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().nodes[0].meta?.magicReferenceBindings).toEqual([])
    expect(graph().edges).toHaveLength(0)
  })

  it('offers separate local and sibling assets, folds category mirrors, and leaves ambiguity for manual selection', () => {
    const local = asset('local'), mirror = { ...local, id: 'mirror', meta: { classificationMirrorOf: 'local' } }
    setAutomatic(true)
    reset([video, local, mirror, asset('second')])
    run()
    expect(graph().edges).toHaveLength(0)
    const intents = matches()
    expect(intents[0].candidates.map(item => item.nodeId)).toEqual(['local', 'second', 'away'])
    applyMagicReferences('target', intents.map(intent => ({ ...intent, candidates: [intent.candidates[1]] })))
    expect(graph().edges.map(edge => edge.source)).toEqual(['second'])
    graph().deleteNode('second')
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges).toHaveLength(0)
    pick('local')
    expect(graph().edges.map(edge => edge.source)).toEqual(['local'])
  })

  it('waits for the first external choice, keeps a reusable local copy across scene switches and restores @name on local deletion', () => {
    setAutomatic(true)
    reset([video])
    run()
    const intents = matches()
    expect(intents[0].candidates.map(item => item.nodeId)).toEqual(['away'])
    expect(intents.some(uniqueLocalReference)).toBe(false)
    applyMagicReferences('target', intents)
    const copy = graph().nodes[1]
    expect(copy).toMatchObject({ categoryId: 'cast', title: remote.title, result: { url: remote.result!.url } })
    expect(graph().edges.map(edge => edge.source)).toEqual([copy.id])
    expect(magicBindings(graph().nodes[0]).every(binding => binding.nodeId === copy.id && binding.canvasId === 'here')).toBe(true)
    const saved = { ...entry, id: 'here', name: '1-15', snapshot: graph().readDocumentSnapshot() }
    useProjectCanvasStore.setState({ canvases: [saved, entry] })
    switchProjectCanvas('other')
    expect(graph().nodes.map(node => node.id)).toEqual(['away'])
    graph().deleteNode('away')
    switchProjectCanvas('here')
    graph().addNode({ kind: 'video', title: '第二个镜头', prompt: '@阿青。', meta: video.meta })
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([copy.id, copy.id])
    expect(graph().nodes.filter(node => node.result?.url === remote.result!.url)).toHaveLength(1)
    graph().deleteNode(copy.id)
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges).toHaveLength(0)
  })

  it('uses one switch for all editable videos, including old nodes with opposite saved flags', () => {
    const oldOn = { ...video, id: 'old-on', meta: { ...video.meta, automaticMagicReferences: true } }
    const oldOff = { ...video, id: 'old-off', meta: { ...video.meta, automaticMagicReferences: false } }
    reset([oldOn, oldOff, video, { ...video, id: 'locked', locked: true }, asset('local')])
    run()
    expect(graph().edges).toHaveLength(0)
    const revision = graph().persistRevision
    setAutomatic(true)
    expect(graph().persistRevision).toBe(revision)
    run()
    expect(graph().edges.map(edge => edge.target).sort()).toEqual(['old-off', 'old-on', 'target'])
    setAutomatic(false)
    graph().updateNode('locked', { locked: false })
    run()
    expect(graph().edges).toHaveLength(3)
    expect(graph().nodes.find(node => node.id === 'locked')?.prompt).toBe(video.prompt)
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.target).sort()).toEqual(['locked', 'old-off', 'old-on', 'target'])
  })

  it('keeps a restored @name available for an explicit replacement when the global switch is turned back on', () => {
    reset([video, asset('first'), asset('second')])
    const choice = matches().map(intent => ({ ...intent, candidates: intent.candidates.filter(item => item.nodeId === 'second') }))
    applyMagicReferences('target', choice)
    graph().deleteNode('second')
    setAutomatic(true)
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges).toHaveLength(0)
    pick('first')
    expect(graph().edges.map(edge => edge.source)).toEqual(['first'])
  })

  it('restores a deleted legacy file-only binding while disabled, after its own project finishes loading', () => {
    const url = 'https://media.example/hero.png'
    const file = (projectId: string): AssetRef => ({
      id: projectId + ':hero', name: '阿青', kind: 'image', renderUrl: url, source: 'project',
      origin: { source: 'project', projectId, relativePath: 'assets/hero.png' },
    })
    reset([{ ...video, prompt: encodeMention(url), meta: { ...video.meta, referenceImageUrls: [url], magicReferenceBindings: [
      { name: '阿青', url, canvasId: 'project-assets', nodeId: 'project-asset:hero', addedName: false, ordinal: 0 },
    ] } }])
    reconcileCanvasMagicReferences([], false)
    expect(graph().nodes[0].prompt).toContain('@[asset:')
    reconcileCanvasMagicReferences([file('proj')], true)
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([url])
    reconcileCanvasMagicReferences([file('other')], true)
    expect(graph().nodes[0].prompt).toBe('@阿青')
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([])
  })

  it('converts a saved external attachment only on selection and undoes the copy, edge and chip together', () => {
    const url = remote.result!.url!
    const legacy = { ...video, prompt: encodeMention(url) + ' 阿青', meta: { ...video.meta, referenceImageUrls: [url],
      magicReferenceBindings: [{ name: '阿青', url, canvasId: 'other', nodeId: 'away', addedName: true, ordinal: 0 }] } }
    reset([legacy])
    setAutomatic(true)
    run()
    expect(graph().nodes).toHaveLength(1)
    pick('away')
    const copyId = graph().nodes[1].id
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([])
    expect(graph().edges.map(edge => edge.source)).toEqual([copyId])
    expect(magicBindings(graph().nodes[0])[0]).toMatchObject({ canvasId: 'here', nodeId: copyId })
    expect(graph().nodes[0].prompt).toBe(legacy.prompt)
    pick('away')
    graph().undo()
    expect(graph().nodes.map(node => node.id)).toEqual([video.id])
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([url])
    expect(graph().edges).toHaveLength(0)
    graph().redo()
    expect(graph().edges.map(edge => edge.source)).toEqual([copyId])
    expect(magicBindings(graph().nodes[0])[0].nodeId).toBe(copyId)
  })

  it('can reselect a different local node when both have the same name and physical file', () => {
    const first = asset('first'), second = { ...first, id: 'second' }
    reset([video, first, second])
    const select = (id: string) => applyMagicReferences('target', matches().map(intent => ({
      ...intent, candidates: intent.candidates.filter(candidate => candidate.nodeId === id),
    })))
    select('first')
    select('second')
    expect(graph().edges.map(edge => edge.source)).toEqual(['second'])
    graph().deleteNode('first')
    run()
    expect(graph().nodes[0].prompt).toContain('@[asset:')
    graph().deleteNode('second')
    expect(graph().nodes[0].prompt).toBe(video.prompt)
  })

  it('matches project copies by filename or stem and preserves a renamed file’s chosen name', () => {
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', targetNodeId: 'target', canvases: [], currentNodes: [], projectAssets: [
      { id: 'p', kind: 'image', name: '阿青.png', url: 'local://p' },
      { id: 'a', kind: 'audio', name: '琴声', fileName: '琴声.wav', url: 'local://a' },
      { id: 'b', kind: 'audio', name: '风声', fileName: '原声.wav', url: 'local://b' },
    ] })
    const intents = findMagicReferenceIntents('@阿青 @琴声.wav @风声 @原声', candidates)
    expect(intents.map(intent => intent.name)).toEqual(['阿青', '琴声.wav', '风声'])
    expect(intents.some(uniqueLocalReference)).toBe(false)
  })

  it('connects newly written official names to the working library image while keeping an already connected URL', () => {
    setAutomatic(true)
    const first = { id: 'hero', name: '阿青', aliases: [], category: 'character' as const, sceneIds: [], canvasIds: [],
      imageUrl: 'oxlyc-local://asset/proj/first.png' }
    reset([video])
    reconcileCanvasMagicReferences(dramaReferenceAssets('proj', [first]), true)
    const oldSource = graph().edges.find(edge => edge.target === video.id)!.source
    expect(graph().nodes.find(source => source.id === oldSource)?.result?.url).toBe(first.imageUrl)
    const newer = { ...first, imageUrl: 'oxlyc-local://asset/proj/second.png' }
    const directory = dramaReferenceAssets('proj', [newer, { ...first, id: 'hero:image:first', sourceAssetId: 'hero', name: '阿青-1' }])
    graph().restoreGraph([{ ...video, id: 'another-shot' }], [])
    reconcileCanvasMagicReferences(directory, true)
    const newSource = graph().edges.find(edge => edge.target === 'another-shot')!.source
    expect(graph().nodes.find(source => source.id === newSource)?.result?.url).toBe(newer.imageUrl)
    expect(graph().edges.find(edge => edge.target === video.id)?.source).toBe(oldSource)
    expect(graph().nodes.find(source => source.id === video.id)?.prompt).toContain(encodeMention(first.imageUrl))
  })
})
