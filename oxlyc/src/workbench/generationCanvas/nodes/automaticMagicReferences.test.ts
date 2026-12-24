import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { getDesktopActiveProjectId, setDesktopActiveProjectId } from '../../../desktop/activeProject'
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
import { manualLinkCandidate, offersReferenceChoice } from './manualReferenceReport'
import { buildDramaCardReference } from '../../../../electron/shared/drama/cardReference'
import { buildMentionCandidates } from './mentionCandidates'
import { imageCopyMap } from '../../../../electron/shared/drama/imageReferenceCopies'
import { referenceFileChoices, verifiedReferenceIntent } from './referenceFileChoices'
import { addDramaImageToCurrentCanvas } from '../../dramaAssets/dramaImageCanvas'
import { importDramaMasterTable } from '../../dramaAssets/model'
import type { LibraryDocument } from '../../dramaAssets/librarySession'
import { dramaVideoAssetDirectory, type DramaVideoAsset } from '../../../../electron/shared/drama/videoAssetDirectory'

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

it.each([false, true])('links the categorized file even if the storyboard copy came first (mirror %s)', mirror => {
  const copy = { ...asset('copy'), categoryId: 'shots' }
  const original = { ...copy, id: 'classified', categoryId: 'cast', ...(mirror && { meta: { classificationMirrorOf: copy.id } }) }
  reset([video, copy, original])
  const choices = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
    canvases: [], targetNodeId: video.id })
  const [intent] = manualReferenceIntents(video, graph().nodes, [], choices, undefined, 'proj')
  expect(offersReferenceChoice(intent)).toBe(false)
  expect(manualLinkCandidate(intent)?.nodeId).toBe(original.id)
  expect(applyMagicReferences(video.id, [intent]).failed).toBe(0)
  expect(graph().edges.map(edge => edge.source)).toEqual([original.id])
  expect(graph().nodes.map(node => node.id)).toContain(copy.id)
})

it('only skips the storyboard file after comparison and preserves a real choice for two different pictures', async () => {
  const copy = { ...asset('copy'), categoryId: 'shots' }
  const original = asset('classified')
  const first = copy.result!.url!, second = original.result!.url!
  const target = { ...video, prompt: '[素材引用]\n@阿青 阿青；' }
  reset([target, copy, original])
  const choices = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
    canvases: [], targetNodeId: video.id })
  const [intent] = manualReferenceIntents(target, graph().nodes, [], choices, undefined, 'proj')
  expect(offersReferenceChoice(intent)).toBe(true)
  expect(new Set(intent.candidates.map(row => row.url))).toEqual(new Set([first, second]))
  setAutomatic(true)
  run()
  expect(graph().edges).toHaveLength(0)
  const copies = await imageCopyMap('proj', [first, second], async () => [[second, first]])
  const verified = verifiedReferenceIntent(intent, copies)
  expect(offersReferenceChoice(verified)).toBe(false)
  expect(manualLinkCandidate(verified)?.nodeId).toBe(original.id)
  const chip = verifiedReferenceIntent({ ...intent, url: first, structured: true }, copies)
  expect(offersReferenceChoice(chip)).toBe(false)
  expect(manualLinkCandidate(chip)?.nodeId).toBe(original.id)
  reconcileCanvasMagicReferences([], true, true, undefined, copies)
  expect(graph().edges.map(edge => edge.source)).toEqual([original.id])
})

it('prefers an explicitly wired canvas source over a different library file for a new name', () => {
  const local = asset('wired')
  const library = dramaReferenceAssets('proj', [{ id: 'role', name: local.title, category: 'character', aliases: [],
    sceneIds: [], canvasIds: ['here'], imageUrl: asset('library').result!.url }])
  reset([{ ...video, prompt: '[素材引用]\n@阿青；' }, local])
  graph().connectNodes(local.id, video.id)
  setAutomatic(true)
  reconcileCanvasMagicReferences(library, true)
  expect(graph().edges.map(edge => edge.source)).toEqual([local.id])
  expect(graph().nodes[0].prompt).toContain(encodeMention(local.result!.url!))
})

it('compares only conflicting project files, then reuses the local source for an exact library copy', async () => {
  const local = asset('working')
  const url = local.result!.url!
  const published = asset('library').result!.url!
  const card = { id: 'role', name: local.title, category: 'character' as const, aliases: [],
    sceneIds: [], canvasIds: ['here'], imageUrl: published, finalImageUrl: published }
  const library = dramaReferenceAssets('proj', [card])
  const target = { ...video, prompt: '[素材引用]\n@阿青 阿青；' }
  reset([target, local])
  setAutomatic(true)
  const pending = reconcileCanvasMagicReferences(library, true)
  expect(pending).toEqual(new Set([url, published]))
  expect(graph().edges).toHaveLength(0)
  const copies = await imageCopyMap('proj', [...pending], async () => [[published, url]])
  const candidates = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
    canvases: [], targetNodeId: target.id, projectAssets: [{ id: card.id, kind: 'image', name: card.name, url: published, dramaAsset: card }] })
  const [intent] = manualReferenceIntents(target, graph().nodes, [], candidates, undefined, 'proj')
  expect(referenceFileChoices(intent).map(row => row.url)).toEqual([url, published])
  expect(referenceFileChoices(intent, copies).map(row => row.url)).toEqual([url])
  expect(referenceFileChoices({ ...intent, url: published }, copies).map(row => row.nodeId)).toEqual([local.id])
  expect(referenceFileChoices({ ...intent, url: published }).map(row => row.url)).toEqual([published, url])
  reconcileCanvasMagicReferences(library, true, true, undefined, copies)
  expect(graph().edges.map(edge => edge.source)).toEqual([local.id])
  expect(graph().nodes[0].prompt).toContain(encodeMention(url))
})

it('links the version placed from the drama library and keeps a shot pinned to the approved portrait', () => {
  const previous = getDesktopActiveProjectId()
  setDesktopActiveProjectId('proj')
  onTestFinished(() => setDesktopActiveProjectId(previous))
  const name = 'PETER SHAW07'
  const library = importDramaMasterTable({ meta: { title: '试镜' }, roles: [], rows: [], scene_index: [{ sc: '07', scname: '办公室' }],
    assets: { 人物资产: [[name, '07', '商务西装']], 场景资产: [], 道具资产: [] } })
  const character = library.assets.find(row => row.name === name)!
  const image = (file: string) => {
    const mediaKey = '.oxlyc/drama-media/' + file + '.png'
    return { projectId: 'proj', mediaKey, name: file, url: 'oxlyc-local://asset/proj/' + mediaKey }
  }
  const approved = image('approved'), alternate = image('alternate')
  const doc: LibraryDocument = { version: 1, library, layout: {}, generation: {
    [character.id]: { status: 'ready', selected: approved, history: [alternate, approved] },
  } }
  const target = { ...video, prompt: '[素材引用]\n@' + name + '-1；' }
  const pinned = { ...video, id: 'pinned', prompt: encodeMention(approved.url),
    meta: { ...video.meta, referenceImageUrls: [approved.url] } }
  reset([target, pinned])
  useProjectCanvasStore.setState({ canvases: [{ ...entry, id: 'here', name: '1-7', snapshot: graph().readDocumentSnapshot() }] })
  const added = addDramaImageToCurrentCanvas({ projectId: 'proj', canvasId: 'here', assetId: character.id, image: alternate }, doc)
  expect(graph().edges).toEqual([])
  setAutomatic(true)
  reconcileCanvasMagicReferences(dramaReferenceAssets('proj', dramaVideoAssetDirectory(doc, 'proj')), true)
  expect(graph().edges).toMatchObject([{ source: added.nodeId, target: target.id }])
  expect(magicBindings(graph().nodes.find(node => node.id === target.id)!)).toMatchObject([{ url: alternate.url }])
  expect(graph().nodes.find(node => node.id === pinned.id)).toMatchObject({ prompt: pinned.prompt, meta: { referenceImageUrls: [approved.url] } })
})

describe('plain role names in a shot with an old project import', () => {
  const name = '伊森·科尔'
  const library = importDramaMasterTable({ roles: [], rows: [], scene_index: [{ sc: '1-3', scname: '修理厂' }],
    assets: { 人物资产: [[name, '1-3', '青年']], 场景资产: [], 道具资产: [] } })
  const id = library.assets.find(row => row.name === name)!.id
  const file = (key: string) => ({ projectId: 'proj', mediaKey: key, url: 'oxlyc-local://asset/proj/.oxlyc/drama-media/' + key + '.png' })
  const selected = file('final'), rejected = file('earlier')
  const original = { ...asset('raw'), title: name, kind: 'image' as const, meta: { assetId: 'char-ethan' } }
  const saved = { id: 'char-ethan', nodeId: original.id, canvasId: 'here', tag: name, name, imageUrl: original.result!.url! }
  const shot = { ...video, prompt: '[素材引用]\n@' + name + ' ；', meta: { ...video.meta, videoAssetBindings: [saved] } }
  const raw = { id: 'raw', name: name + '.png', relativePath: '素材/未分类/' + name + '.png', kind: 'image' as const, url: saved.imageUrl }
  const directory = (record: { selected?: typeof selected; history: typeof selected[]; provisional?: typeof selected }) => {
    const cards = dramaVideoAssetDirectory({ library, generation: { [id]: record } }, 'proj')
    const files = dramaReferenceAssets('proj', cards)
    const scope = sceneCharacterLooks(cards, 'here', '1-1')
    const read = () => {
      const { nodes, edges } = graph()
      const candidates = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: nodes,
        targetNodeId: shot.id, canvases: [], purpose: 'manualLink',
        projectAssets: [raw, ...files.map(f => ({ id: f.id, kind: f.kind, name: f.name, url: f.renderUrl, dramaAsset: f.dramaAsset }))] })
      return manualReferenceIntents(nodes[0], nodes, edges, candidates, scope, 'proj')[0]
    }
    return { cards, read, sync: () => reconcileCanvasMagicReferences(files, true, true, scope) }
  }

  it.each([false, true])('uses the final before and after deleting the same-name node (automatic=%s)', automatic => {
    const { read, sync } = directory({ selected, history: [selected, rejected] })
    reset([shot, original])
    expect(read().candidates.map(row => row.url)).toEqual([selected.url])
    graph().deleteNode(original.id)
    const intent = read()
    expect(manualLinkCandidate(intent)?.url).toBe(selected.url)
    if (automatic) { setAutomatic(true); sync(); sync() }
    else expect(applyMagicReferences(shot.id, [intent]).connected).toBe(1)
    expect(graph().edges).toHaveLength(1)
    expect(graph().nodes).toHaveLength(2)
    expect(graph().nodes[1]).toMatchObject({ categoryId: 'cast', result: { url: selected.url } })
    expect(graph().nodes[0].meta?.videoAssetBindings).toMatchObject([{ id, imageUrl: selected.url }])
    expect(read().candidates.map(row => row.url)).toEqual([selected.url])
  })

  it.each([[], [rejected], [selected, rejected]].map(history => ({ history })))('never auto-restores a raw import when the role is awaiting approval ($history.length images)', record => {
    const { read, sync } = directory(record)
    reset([shot, original])
    setAutomatic(true)
    sync()
    expect(read()).toMatchObject({ libraryName: true, candidates: [] })
    graph().deleteNode(original.id)
    sync()
    expect(read().candidates).toEqual([])
    expect(graph().nodes).toHaveLength(1)
    expect(graph().edges).toHaveLength(0)
  })

  it('retains a deliberately chosen file and allows an explicit numbered candidate', () => {
    const { read, sync } = directory({ selected, history: [selected, rejected] })
    reset([{ ...shot, meta: { ...shot.meta, videoAssetBindings: [{ ...saved, referencePolicy: 'pinned' }] } }])
    expect(manualLinkCandidate(read())?.url).toBe(saved.imageUrl)
    reset([{ ...video, prompt: '[素材引用]\n@' + name + '-1；' }])
    setAutomatic(true)
    sync()
    expect(graph().nodes[1]?.result?.url).toBe(rejected.url)
  })

  it('respects an explicit video provisional, including when the original file is still in the project', () => {
    const { read, sync } = directory({ selected, provisional: rejected, history: [selected, rejected] })
    reset([shot, original])
    expect(manualLinkCandidate(read())?.url).toBe(rejected.url)
    setAutomatic(true)
    sync()
    expect(magicBindings(graph().nodes[0]).map(binding => binding.url)).toEqual([rejected.url])
  })
})

it('links a newly typed scene name to its approved file even when the canvas still contains the retired library copy', () => {
  const name = '宴会厅洗手间', id = 'drama-scene-bathroom'
  const file = (label: string) => 'oxlyc-local://asset/proj/.oxlyc/drama-media/' + label + '.png'
  const old = { ...asset('old'), title: name, meta: { dramaAssetId: id, dramaDisplayName: name, dramaImageVersionId: id + ':image:old' },
    result: { id: 'drama-video:' + id, type: 'image' as const, url: file('old'), createdAt: 0 } }
  const prompt = '[参考图锚定]\n@' + name + '　场景总图。镜面朝向不变。\n[分镜要求]\n@' + name + '是作者的备注。'
  const target = { ...video, prompt }
  reset([target, old])
  const url = file('approved')
  const directory = dramaReferenceAssets('proj', [{ id, name, category: 'scene', aliases: [], canvasIds: [], sceneIds: [],
    imageUrl: url, finalImageUrl: url, imageVersionId: id + ':image:approved' }])
  setAutomatic(true)
  reconcileCanvasMagicReferences(directory, true)
  const saved = graph().nodes.find(row => row.id === target.id)!
  expect(saved.prompt).toBe(prompt.replace('@' + name, encodeMention(url) + ' ' + name))
  expect(saved.meta?.videoAssetBindings).toMatchObject([{ id, imageUrl: url, referencePolicy: 'follow' }])
  expect(graph().nodes.find(row => row.id === graph().edges[0]?.source)?.result?.url).toBe(url)
  expect(graph().nodes.find(row => row.id === old.id)?.result?.url).toBe(file('old'))
})

it('links a draft’s saved local image file only to the exact node chosen by the prompt resolver', () => {
  const day = asset('location'), url = day.result!.url!
  const prompt = '[素材引用]\n' + encodeMention(url) + ' 场馆医疗区 白天的走廊。'
  const target = { ...video, prompt, meta: { ...video.meta, videoAssetBindings: [
    { id: 'node:here:location', name: '场馆医疗区', tag: '场馆医疗区', canvasId: 'here', nodeId: day.id, imageUrl: url },
  ] } }
  const source = { ...day, title: '场馆医疗区' }
  const duplicate = { ...source, id: 'duplicate' }
  reset([target, duplicate, source])
  run()
  expect(graph().edges).toHaveLength(0)
  setAutomatic(true); run(); run()
  expect(graph().edges).toMatchObject([{ source: day.id, target: target.id }])
  expect(graph().nodes[0].prompt).toBe(prompt)
  reset([target, duplicate])
  run()
  expect(graph().edges).toHaveLength(0)
  expect(graph().nodes[0].prompt).toBe(prompt)
})

it('repairs a double-encoded audio chip only after connecting the exact project file', () => {
  const folder = 'oxlyc-local://asset/proj/assets/imported/2026-11-22/'
  const file = 'DANIEL REED音色.mp3'
  const url = folder + encodeURIComponent(file)
  const old = folder + encodeURIComponent(encodeURIComponent(file))
  const otherFolder = 'oxlyc-local://asset/proj/assets/imported/elsewhere/' + encodeURIComponent(file)
  const target = { ...video, prompt: '[素材引用]\nDANIEL 声音：' + encodeMention(old) }
  reset([target])
  const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: [target], targetNodeId: target.id, canvases: [],
    projectAssets: [url, otherFolder].map((fileUrl, i) => ({ id: String(i), name: file, url: fileUrl, kind: 'audio' as const })) })
  const [intent] = manualReferenceIntents(target, [target], [], candidates, undefined, 'proj')
  expect(intent).toMatchObject({ url: old, canonicalUrl: url, candidates: [{ url }] })
  expect(uniqueLocalReference(intent)?.url).toBe(url)
  expect(applyMagicReferences(target.id, [intent]).connected).toBe(1)
  expect(graph().nodes.find(n => n.id === target.id)?.prompt).toBe('[素材引用]\nDANIEL 声音：' + encodeMention(url))
  expect(graph().edges.filter(edge => edge.target === target.id)).toHaveLength(1)
  expect(manualReferenceIntents(target, [target], [], candidates, undefined, 'other-project')[0].candidates).toEqual([])
  expect(manualReferenceIntents(target, [target], [], candidates.filter(c => c.url === otherFolder), undefined, 'proj')[0].candidates).toEqual([])
  const literal = { ...candidates[0], title: 'literal-percent', url: old }
  const [pinned] = manualReferenceIntents(target, [target], [], [...candidates, literal], undefined, 'proj')
  expect(pinned.canonicalUrl).toBeUndefined()
  expect(pinned.candidates).toEqual([literal])
})

it('a plain blocking mention never claims a same-named tail frame without a file choice', () => {
  const frame = { ...asset('frame'), kind: 'image' as const, title: '站位', categoryId: 'shots',
    result: { ...asset('frame').result!, id: 'frame-last-123' } }
  const target = { ...video, prompt: '[素材引用]\n@站位 作为人物的站位参考图。' }
  reset([target, frame])
  setAutomatic(true)
  run()
  expect(graph().edges).toHaveLength(0)
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: graph().nodes, canvases: [], targetNodeId: target.id })
  const [intent] = manualReferenceIntents(target, graph().nodes, [], candidates)
  expect(manualLinkCandidate(intent)).toBeUndefined()
  expect(offersReferenceChoice(intent)).toBe(true)
  expect(intent.candidates.map(row => row.nodeId)).toEqual([frame.id])
  expect(applyMagicReferences(target.id, [intent]).connected).toBe(1)
  run()
  expect(graph().edges.map(edge => edge.source)).toEqual([frame.id])
  expect(graph().nodes[0].prompt).toContain(encodeMention(frame.result.url!))
})

it('links a generic blocking mention only to its own shot; manual search can still find drawings from this scene', () => {
  const plain = asset('real-file')
  const diagram = { ...asset('drawing'), kind: 'image' as const, title: '站位',
    meta: { sceneDraftKey: 'shot-blocking:N01', blockingForVideoNodeId: 'N01' }, history: [asset('old-drawing').result!] }
  const url = diagram.result!.url!, old = diagram.history[0].url!
  const duplicate = { ...asset('copied-file'), title: '站位', result: { ...asset('copied-file').result!, url: old } }
  const videos = ['N01','N02','N03'].map(id => ({ ...video, id, prompt: '[素材引用]\n@站位 作为两人的站位参考图。\n@阿青' }))
  reset([...videos, diagram, duplicate, plain]); setAutomatic(true)
  run()
  expect(graph().edges.map(edge => [edge.source, edge.target])).toEqual([[diagram.id,'N01'],...videos.map(({ id }) => [plain.id, id])])
  expect(graph().edges.find(e=>e.source===diagram.id)?.mode).toBe('character_ref')
  const file = { name: '站位', id: 'library', url, kind: 'image' as const }
  for (const target of videos) {
    const opts = { activeCanvasId: 'here', currentNodes: graph().nodes, canvases: [], targetNodeId: target.id, projectAssets: [file] }
    expect(buildProjectReferenceCandidates(opts).some(row => row.url === url)).toBe(true)
    expect(buildMentionCandidates({target,nodes:graph().nodes,edges:graph().edges,libraryAssets:[file],query:'站位',
      currentLabel:()=>'',insideAssetSection:true}).some(row=>row.url===url)).toBe(true)
    expect(buildMentionCandidates({ target, nodes: graph().nodes, edges: graph().edges, libraryAssets: [file], query: '站位', currentLabel: () => '' })).toEqual([])
  }
  // An image node can explicitly choose either version of the drawing.
  expect(buildMentionCandidates({ target: { ...video, kind: 'image' }, nodes: [diagram], edges: [], libraryAssets: [],
    query: '站位', currentLabel: () => '' }).map(row => row.url)).toEqual([url, old])
})

it('retains previously saved ordinary edges and fixed file mentions alongside a different same-named image', () => {
  const diagram = { ...asset('drawing'), kind: 'image' as const, title: '站位',
    meta: { sceneDraftKey: 'shot-blocking:N01', blockingForVideoNodeId: 'N01' } }
  const real = { ...asset('real-file'), title: '站位' }
  const d = diagram.result!.url!, r = real.result!.url!
  const bindings = [diagram,real].map(item => ({ name: '站位', url: item.result!.url!, canvasId: 'here', nodeId: item.id, ordinal: 0, addedName: true }))
  const prompt = '[素材引用]\n' + encodeMention(d) + ' 站位 作为两人的站位参考图。\n' + encodeMention(r) + ' 站位 饰演画内道具。\n[剧本原文]\n@图2 是布景。'
  const targets = ['N02','N03'].map(id => ({ ...video, id, prompt, references: [diagram.id,real.id],
    meta: { ...video.meta, magicReferenceBindings: bindings, referenceImageUrls: [d,r] } }))
  graph().restoreSnapshot({ nodes: [diagram,real,...targets], groups: [], edges: targets.flatMap(t => [diagram,real].map((source,i) =>
    ({ id: t.id + source.id, source: source.id, target: t.id, mode: 'reference' as const, order: i }))) })
  setAutomatic(false); reconcileCanvasMagicReferences([], false, false)
  for (const node of graph().nodes.filter(item => item.kind === 'video')) {
    expect(node.prompt).toBe(prompt)
    expect(node.references).toEqual([diagram.id,real.id])
    expect(node.meta?.referenceImageUrls).toEqual([d,r])
    expect(magicBindings(node)).toEqual(bindings)
    expect(graph().edges.filter(e => e.target === node.id).map(e => e.source)).toEqual([diagram.id,real.id])
  }
  const revision = graph().persistRevision
  setAutomatic(true); run(); run()
  expect(graph().persistRevision).toBe(revision)
})

it('manually reconnects a cut historical diagram @ to its real owner without switching to the newer result', () => {
  const old=asset('old').result!
  const drawing={...asset('drawing'),kind:'image' as const,title:'站位',meta:{sceneDraftKey:'shot-blocking:target',blockingForVideoNodeId:'target'},history:[old]}
  const target={...video,prompt:'[素材引用]\n'+encodeMention(old.url!)+' 作为起点。',meta:{archetype:{id:'sixhome-video',modeId:'reference'}}}
  reset([target,drawing])
  for (const edge of graph().edges) graph().disconnectEdge(edge.id)
  const intents=()=>manualReferenceIntents(graph().nodes[0],graph().nodes,graph().edges,buildProjectReferenceCandidates({
    activeCanvasId:'here',currentNodes:graph().nodes,canvases:[],targetNodeId:target.id}))
  expect(intents()[0].candidates.map(c=>c.url)).toEqual([old.url])
  expect(applyMagicReferences(target.id,intents()).connected).toBe(1)
  expect(applyMagicReferences(target.id,intents()).already).toBe(1)
  expect(graph().edges).toMatchObject([{source:drawing.id,target:target.id,mode:'character_ref'}])
  setAutomatic(true);run()
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  expect(graph().nodes[0].prompt).not.toContain(encodeMention(drawing.result!.url!))
})

it('resolves only the exact published card in automatic and manual modes and keeps unrelated pinned files', () => {
  const id = 'drama-character-A', alias = '阿青', card = { id, name: alias, category: 'character' as const, aliases: [], sceneIds: [], canvasIds: [], imageUrl: asset('actor').result!.url! }
  const other = { ...card, id: 'drama-character-B', imageUrl: asset('other').result!.url! }
  const files = dramaReferenceAssets('proj', [card, other])
  const old = '@[asset:oxlyc-local://asset/proj/' + id + ']'
  const target = { ...video, prompt: old }
  const candidates = buildProjectReferenceCandidates({ currentNodes: [], activeCanvasId: 'here', canvases: [], targetNodeId: video.id,
    projectAssets: files.map(f => ({ id: f.id, kind: f.kind, name: f.name, url: f.renderUrl, dramaAsset: f.dramaAsset })) })
  const manual = manualReferenceIntents(target, [target], [], candidates, undefined, 'proj')
  expect(manual[0].candidates.map(row => row.url)).toEqual([card.imageUrl])
  expect(manualReferenceIntents(target, [target], [], candidates, undefined, 'another')[0].candidates).toEqual([])
  reset([target]); setAutomatic(true)
  reconcileCanvasMagicReferences(files, true)
  expect(graph().nodes[0].prompt).toBe(encodeMention(card.imageUrl))
  expect(graph().edges).toHaveLength(1)
  reconcileCanvasMagicReferences(files, true)
  expect(graph().edges).toHaveLength(1)

  const mixed = { ...target, prompt: old + ' ' + encodeMention(asset('user-picked').result!.url!) }
  reset([mixed]); reconcileCanvasMagicReferences(files, true)
  expect(graph().nodes[0].prompt).toBe(mixed.prompt)
  expect(graph().edges).toHaveLength(0)
})

it.each(['name', 'card'])('waits for a choice between a canvas image and a published alias on a new %s reference', form => {
  const name = '恩芭'
  const local = { ...asset('upload'), title: name, categoryId: 'shots' }
  const card = { id: 'character-card', name: '恩芭1-1', category: 'character' as const, aliases: [name],
    sceneIds: [], canvasIds: [], imageUrl: asset('approved').result!.url! }
  const files = dramaReferenceAssets('proj', [card])
  const mention = form === 'name' ? '@' + name : encodeMention(buildDramaCardReference('proj', card.id, name))
  const target = { ...video, prompt: '[素材引用]\n' + mention + '，黑色长裙；' }
  reset([target, local])
  setAutomatic(true)
  const reconcile = () => reconcileCanvasMagicReferences(files, true)
  reconcile()
  expect(graph().edges).toEqual([])
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  const candidates = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
    canvases: [], targetNodeId: target.id, projectAssets: files.map(file => ({
      id: file.id, kind: file.kind, name: file.name, url: file.renderUrl, dramaAsset: file.dramaAsset,
    })) })
  const [intent] = manualReferenceIntents(target, graph().nodes, [], candidates, undefined, 'proj')
  expect(offersReferenceChoice(intent)).toBe(true)
  expect(manualLinkCandidate(intent)).toBeUndefined()
  expect(new Set(intent.candidates.map(row => row.url))).toEqual(new Set([local.result!.url!, card.imageUrl]))
  const chosen = intent.candidates.find(row => row.nodeId === local.id)!
  expect(applyMagicReferences(target.id, [{ ...intent, candidates: [chosen] }]).connected).toBe(1)
  reconcile()
  expect(graph().edges).toMatchObject([{ source: local.id, target: target.id }])
  expect(magicBindings(graph().nodes[0])).toMatchObject([{ url: chosen.url, nodeId: local.id }])
})

it('replaces the saved file for a plain role tag when a user chooses the canvas image', () => {
  const name = '恩芭'
  const local = { ...asset('upload'), categoryId: 'shots', title: name }
  const card = { id: 'card', name: '恩芭1-1', aliases: [name], category: 'character' as const, imageUrl: asset('library').result!.url! }
  const saved = { id: card.id, name: card.name, tag: name, imageUrl: card.imageUrl }
  const other = { id: 'other', name: '众臣', tag: '众臣', imageUrl: asset('crowd').result!.url! }
  const target = { ...video, prompt: '[素材引用]\n@' + name + '，黑色长裙；', meta: { ...video.meta, videoAssetBindings: [other, saved] } }
  reset([target, local])
  setAutomatic(true)
  const files = dramaReferenceAssets('proj', [{ ...card, sceneIds: [], canvasIds: [] }])
  reconcileCanvasMagicReferences(files, true)
  expect(graph().edges).toEqual([])
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  const rows = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: graph().nodes, canvases: [], targetNodeId: target.id,
    projectAssets: [{ id: card.id, kind: 'image', name: card.name, url: card.imageUrl, dramaAsset: card }] })
  const [intent] = manualReferenceIntents(target, graph().nodes, [], rows, undefined, 'proj')
  expect(offersReferenceChoice(intent)).toBe(true)
  const chosen = intent.candidates.find(row => row.nodeId === local.id)!
  expect(applyMagicReferences(target.id, [{ ...intent, candidates: [chosen] }]).connected).toBe(1)
  expect(graph().nodes[0].meta?.videoAssetBindings).toEqual([other,
    { id: 'node:here:upload', name, tag: name, imageUrl: chosen.url, nodeId: local.id, canvasId: 'here' }])
})

it('offers a same-name canvas image for an unpublished scene card, applying only the explicitly chosen replacement', () => {
  const name = '场馆医疗区', cardId = 'drama-scene-' + encodeURIComponent(name + '（夜）')
  const card = buildDramaCardReference('proj', cardId, name)
  const target = { ...video, prompt: '[素材引用]\n' + encodeMention(card) + ' ' + name + ' 白天的康复中心走廊',
    meta: { ...video.meta, videoAssetBindings: [{ id: cardId, name, tag: name }] } }
  const local = { ...asset('scene'), kind: 'image' as const, title: name }
  const otherShot = { ...target, id: 'another-shot' }
  reset([target, local, otherShot]); setAutomatic(false); run()
  expect(graph().edges).toHaveLength(0)
  const nearby = { ...entry, snapshot: { ...entry.snapshot, nodes: [{ ...asset('away'), title: name }] } }
  const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: graph().nodes,
    canvases: [nearby], targetNodeId: target.id })
  const preview = (projectId: string) => manualReferenceIntents(target, graph().nodes, graph().edges, candidates, undefined, projectId)[0]
  const choice = preview('proj')
  expect(choice.localCardReplacement).toBe(true)
  expect(manualLinkCandidate(choice)?.nodeId).toBe(local.id)
  expect(offersReferenceChoice(choice)).toBe(false)
  expect(choice.candidates.map(row => row.nodeId)).toEqual([local.id])
  expect(preview('foreign-project').candidates).toEqual([])
  expect(graph().nodes[0].prompt).toBe(target.prompt)
  expect(applyMagicReferences(target.id, [choice]).connected).toBe(1)
  expect(graph().nodes[0].prompt).toBe(target.prompt.replace(encodeMention(card), encodeMention(local.result!.url!)))
  expect(graph().edges).toMatchObject([{ source: local.id, target: target.id }])
  const expectedBinding = { id: 'node:here:' + local.id, name, tag: name, canvasId: 'here', nodeId: local.id,
    imageUrl: local.result!.url, replacesCardId: cardId }
  expect(graph().nodes[0].meta?.videoAssetBindings).toEqual([expectedBinding])
  // Choosing a second local file keeps the original card association for the next Markdown refresh.
  const second = { ...asset('second-scene'), title: name }
  graph().restoreGraph([second], [])
  const available = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: graph().nodes, canvases: [], targetNodeId: target.id })
  const [again] = manualReferenceIntents(graph().nodes[0], graph().nodes, graph().edges, available, undefined, 'proj')
  expect(applyMagicReferences(target.id, [{ ...again, candidates: again.candidates.filter(row => row.nodeId === second.id) }]).connected).toBe(1)
  expect(graph().nodes[0].meta?.videoAssetBindings).toEqual([{ ...expectedBinding,
    id: 'node:here:' + second.id, nodeId: second.id, imageUrl: second.result!.url }])
  expect(graph().edges).toMatchObject([{ source: second.id, target: target.id }])
  expect(graph().nodes.find(n => n.id === otherShot.id)?.prompt).toBe(otherShot.prompt)
  const fromMarkdown = { ...graph().nodes[0], prompt: target.prompt, meta: { ...graph().nodes[0].meta, magicReferenceBindings: [] } }
  reset([fromMarkdown, local, second])
  const [restored] = manualReferenceIntents(fromMarkdown, graph().nodes, [], available, undefined, 'proj')
  expect(restored.pinnedFile).toBe(true)
  expect(manualLinkCandidate(restored)?.nodeId).toBe(second.id)
  setAutomatic(true); run()
  expect(graph().edges).toMatchObject([{ source: second.id, target: target.id }])
  reset([fromMarkdown, local]); run()
  expect(graph().edges).toEqual([])
  expect(graph().nodes[0].prompt).toBe(target.prompt)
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

  it('offers even a single out-of-scene final only after a click and waits for an explicit choice', () => {
    const role = 'Elena Ross'
    const target = { ...video, prompt: '@' + role }
    const dress = { ...look('dress', role, ['1-2']), roleNames: [role], aliases: [] }
    const approved = { ...dress, finalImageUrl: dress.imageUrl }
    const second = { ...approved, id: 'coat', name: '冬装', aliases: [role], imageUrl: 'oxlyc-local://asset/proj/coat.png',
      finalImageUrl: 'oxlyc-local://asset/proj/coat.png', sceneIds: ['1-3'] }
    const scope = (cards: DramaVideoAsset[]) => sceneCharacterLooks(cards, 'here', '1-1')
    setAutomatic(true)
    reset([target])
    const both = [approved, second]
    const library = dramaReferenceAssets('proj', both)
    reconcileCanvasMagicReferences(library, true, true, scope(both))
    expect(graph().edges).toHaveLength(0)
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: [target], targetNodeId: target.id,
      canvases: [], projectAssets: library.map(f => ({ id: f.id, kind: f.kind, name: f.name, url: f.renderUrl, dramaAsset: f.dramaAsset })) })
    const [choice] = manualReferenceIntents(target, [target], [], candidates, scope(both), 'proj')
    expect(offersReferenceChoice(choice)).toBe(true)
    expect(choice.candidates.map(row => row.url)).toEqual([approved.imageUrl, second.imageUrl])

    const single = dramaReferenceAssets('proj', [approved])
    const here = { ...dress, id: 'local-draft', sceneIds: ['1-1'], imageUrl: undefined }
    reconcileCanvasMagicReferences(single, true, true, scope([approved, here]))
    expect(graph().edges).toHaveLength(0)
    expect(scope([here, approved]).get(role)).toEqual(new Set([here.id]))
    expect(scope([dress]).get(role)?.size).toBe(0)
    reconcileCanvasMagicReferences(single, true, true, scope([approved]))
    expect(graph().edges).toHaveLength(0)
    expect(graph().nodes[0].prompt).toBe(target.prompt)
    const [outside] = manualReferenceIntents(target, [target], [], candidates, scope([approved]), 'proj')
    expect(offersReferenceChoice(outside)).toBe(true)
    expect(outside.candidates.map(row => row.url)).toEqual([approved.imageUrl])
    expect(manualLinkCandidate(outside)).toBeUndefined()
    expect(applyMagicReferences(target.id, [outside]).connected).toBe(1)
    expect(graph().edges).toHaveLength(1)
    expect(magicBindings(graph().nodes[0]).map(row => row.url)).toEqual([approved.imageUrl])
  })

  it.each(['1-3', '1-5', '1-10', '1-14'])('uses the exact local title on %s and the scene look for the remaining alias', scene => {
    const scope = sceneCharacterLooks(looks, scene, scene)
    const target = { ...video, prompt: '@ROBIN LANE；@Alex Finch。' }
    const local = { ...asset('old'), title: 'ROBIN LANE', result: { ...asset('old').result!, url: jacket.imageUrl } }
    reset([target, local]); setAutomatic(true)
    const picker = buildMentionCandidates({ target, nodes: [local], edges: [], query: 'Robin Lane', libraryAssets: projectAssets,
      sceneLooks: scope, currentLabel: () => '' })
    expect(picker.map(row => row.url)).toEqual([jacket.imageUrl])
    reconcileCanvasMagicReferences(files, true, true, scope)
    expect(magicBindings(graph().nodes[0]).map(row => row.url)).toEqual([jacket.imageUrl, training.imageUrl])
    expect(graph().edges.map(row => graph().nodes.find(n => n.id === row.source)?.result?.url)).toEqual([jacket.imageUrl, training.imageUrl])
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
    expect(choice.candidates.map(row => row.url)).toEqual([jacket.imageUrl, training.imageUrl])
    expect(manualLinkCandidate(choice)?.url).toBe(jacket.imageUrl)
    expect(applyMagicReferences(bound.id, [{ ...choice, candidates: choice.candidates.filter(row => row.url === training.imageUrl) }]).connected).toBe(1)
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

  it('keeps the same @ binding when the source moves across boards and returns', () => {
    setAutomatic(true)
    reset([video, { ...asset('local'), categoryId: 'shots' }])
    run()
    const before = graph().readDocumentSnapshot()
    expect(before.edges.map(e => e.source)).toEqual(['local'])
    for (const categoryId of ['cast', 'scene', 'shots']) {
      graph().moveNodesToCategory(['local'], categoryId)
      run()
      expect(graph().nodes).toHaveLength(2)
      expect(graph().nodes[1].categoryId).toBe(categoryId)
      expect(graph().edges).toEqual(before.edges)
      expect(graph().nodes[0]).toEqual(before.nodes[0])
    }
  })

  it('refers to the original across boards after an explicit return to shots despite a stale mirror', () => {
    const source = { ...remote, categoryId: 'shots', meta: { canvasVisualTagOverride: true, visualTagSource: 'manual' } }
    const mirror = { ...remote, id: 'old-mirror', meta: { classificationMirrorOf: remote.id } }
    useProjectCanvasStore.setState({ canvases: [{ ...entry, snapshot: { ...entry.snapshot, nodes: [source, mirror] } }] })
    setAutomatic(true)
    run()
    expect(graph().nodes).toHaveLength(1)
    expect(graph().edges).toEqual([])
    expect(magicBindings(graph().nodes[0])[0]).toMatchObject({ canvasId: entry.id, nodeId: source.id })
    expect(source).toMatchObject({ categoryId: 'shots', meta: { canvasVisualTagOverride: true } })
  })

  it('offers only the two local assets, folds category mirrors, and leaves ambiguity for manual selection', () => {
    const local = asset('local'), mirror = { ...local, id: 'mirror', meta: { classificationMirrorOf: 'local' } }
    setAutomatic(true)
    reset([video, local, mirror, asset('second')])
    run()
    expect(graph().edges).toHaveLength(0)
    const intents = matches()
    expect(intents[0].candidates.map(item => item.nodeId)).toEqual(['local', 'second'])
    applyMagicReferences('target', intents.map(intent => ({ ...intent, candidates: [intent.candidates[1]] })))
    expect(graph().edges.map(edge => edge.source)).toEqual(['second'])
    graph().deleteNode('second')
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual(['local'])
    expect(magicBindings(graph().nodes[0]).map(binding => binding.url)).toEqual([local.result!.url, local.result!.url])
  })

  it('waits for a new file instead of reconnecting a deleted source through its surviving category mirror', () => {
    const old = asset('original')
    const mirror = { ...old, id: 'cast-mirror', meta: { classificationMirrorOf: old.id } }
    const replacement = { ...asset('replacement'), title: '备选' }
    reset([video, old, mirror, replacement])
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([old.id])
    graph().deleteNode(old.id)
    run()
    expect(graph().nodes.map(node => node.id)).toContain(mirror.id)
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges).toEqual([])
    graph().updateNode(replacement.id, { title: old.title }, { canvasTitleEdit: true })
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([replacement.id])
    expect(magicBindings(graph().nodes[0]).map(binding => binding.url)).toEqual([replacement.result!.url, replacement.result!.url])
  })

  it.each([true, false])('waits for an exact local asset before it has media (sibling exists=%s)', sibling => {
    const title = '全息沙盘'
    const target = { ...video, prompt: '@' + title + '；' }
    const draft = { ...asset('draft'), categoryId: 'props', title, result: undefined }
    const canvases = sibling ? [{ ...entry, snapshot: { ...entry.snapshot, nodes: [{ ...remote, title }] } }] : []
    useProjectCanvasStore.setState({ canvases })
    reset([target, draft]); setAutomatic(true)
    run()
    const nodes = graph().nodes
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: nodes, targetNodeId: target.id, canvases })
    const [choice] = manualReferenceIntents(target, nodes, graph().edges, candidates)
    expect(choice).toMatchObject({ name: title, candidates: [], localMediaPending: true })
    expect(graph().edges).toHaveLength(0)
    graph().updateNode(draft.id, { result: asset('rendered').result })
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([draft.id])
  })

  it('holds automatic selection when one of two same-name local assets is still rendering', () => {
    reset([video, asset('ready'), { ...asset('pending'), result: undefined }]); setAutomatic(true)
    run()
    expect(graph().edges).toHaveLength(0)
    const nodes = graph().nodes
    const candidates = buildProjectReferenceCandidates({ activeCanvasId: 'here', currentNodes: nodes, targetNodeId: video.id, canvases: [entry] })
    const [choice] = manualReferenceIntents(video, nodes, [], candidates)
    expect(choice.candidates.map(row => row.nodeId)).toEqual(['ready'])
    expect(manualLinkCandidate(choice)).toBeUndefined()
  })

  it('uses the existing reference edge to resolve a newly typed name shared by two different files', () => {
    const first = asset('first'), chosen = asset('chosen')
    reset([video, first, chosen])
    graph().connectNodes(chosen.id, video.id)
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([chosen.id])
    expect(magicBindings(graph().nodes[0]).map(binding => binding.nodeId)).toEqual([chosen.id, chosen.id])
  })

  it('keeps a new text mention unresolved when both different files with the same name are already wired', () => {
    const first = asset('first'), second = asset('second')
    reset([video, first, second])
    graph().connectNodes(first.id, video.id)
    graph().connectNodes(second.id, video.id)
    setAutomatic(true)
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges.map(edge => edge.source)).toEqual([first.id, second.id])
  })

  it('references a unique sibling in place and releases both mentions when its source is deleted', () => {
    setAutomatic(true)
    reset([video])
    const intents = matches()
    expect(intents[0].candidates.map(item => item.nodeId)).toEqual(['away'])
    expect(intents.every(intent => uniqueLocalReference(intent)?.nodeId === 'away')).toBe(true)
    run()
    expect(graph().nodes).toHaveLength(1)
    expect(graph().edges).toEqual([])
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([remote.result!.url])
    const owner = { nodeId: remote.id, canvasId: entry.id }
    expect(magicBindings(graph().nodes[0])).toMatchObject([owner, owner])
    const revision = graph().persistRevision
    run()
    expect(graph().persistRevision).toBe(revision)
    const saved = { ...entry, id: 'here', name: '1-15', snapshot: graph().readDocumentSnapshot() }
    useProjectCanvasStore.setState({ canvases: [saved, entry] })
    switchProjectCanvas('other')
    expect(graph().nodes.map(node => node.id)).toEqual(['away'])
    graph().deleteNode('away')
    switchProjectCanvas('here')
    setAutomatic(false)
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([])
    expect(magicBindings(graph().nodes[0])).toEqual([])
    setAutomatic(true)
    run()
    expect(graph().nodes.map(node => node.id)).toEqual([video.id])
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

  it('connects the remaining local asset by name only when the global switch is turned back on', () => {
    reset([video, asset('first'), asset('second')])
    const choice = matches().map(intent => ({ ...intent, candidates: intent.candidates.filter(item => item.nodeId === 'second') }))
    applyMagicReferences('target', choice)
    graph().deleteNode('second')
    run()
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().edges).toHaveLength(0)
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual(['first'])
  })

  it.each([true, false])('reuses the original prompt when the replacement takes the title (rename before delete=%s)', renameFirst => {
    const prompt = renameFirst ? '特写 @哦。再看 @哦 哦 的表情。' : '[素材引用]\n特写 @哦。\n@哦 哦：回头。'
    const target = { ...video, prompt }
    const old = { ...asset('original'), title: '哦' }
    const replacement = { ...asset('replacement'), title: '备选' }
    reset([target, old, replacement])
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([old.id])
    const originalPrompt = graph().nodes[0].prompt!
    if (renameFirst) {
      graph().updateNode(replacement.id, { title: '哦' }, { canvasTitleEdit: true })
      run()
      expect(graph().edges.map(edge => edge.source)).toEqual([old.id])
    }
    graph().deleteNode(old.id)
    if (!renameFirst) {
      run()
      expect(graph().nodes[0].prompt).toBe(target.prompt)
      expect(graph().edges).toEqual([])
      graph().restoreSnapshot(JSON.parse(JSON.stringify(graph().readDocumentSnapshot())))
      graph().updateNode(replacement.id, { title: '哦' }, { canvasTitleEdit: true })
    }
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([replacement.id])
    const chip = encodeMention(replacement.result!.url!)
    const replacementPrompt = originalPrompt.replaceAll(encodeMention(old.result!.url!), chip)
    expect(graph().nodes[0].prompt).toBe(replacementPrompt)
    expect(magicBindings(graph().nodes[0]).map(binding => binding.nodeId)).toEqual([replacement.id, replacement.id])
    if (!renameFirst) expect(graph().nodes[0].meta?.videoAssetBindings).toMatchObject([
      { imageUrl: replacement.result!.url, nodeId: replacement.id, tag: '哦' },
    ])
    graph().undo()
    run()
    if (renameFirst) {
      expect(graph().nodes.map(node => node.id)).toContain(old.id)
      expect(graph().edges.map(edge => edge.source)).toEqual([old.id])
      expect(graph().nodes[0].prompt).toBe(originalPrompt)
    } else {
      expect(graph().nodes.find(node => node.id === replacement.id)?.title).toBe('备选')
      expect(graph().nodes[0].prompt).toBe(target.prompt)
      expect(graph().edges).toEqual([])
    }
    graph().redo()
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([replacement.id])
    expect(graph().nodes[0].prompt).toBe(replacementPrompt)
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

  it('repairs an old saved prompt whose deleted canvas source still has a pinned file in the asset list', () => {
    const deleted = asset('deleted')
    const replacement = asset('replacement')
    const target = { ...video, prompt: '[素材引用]\n@阿青 阿青：抬头。', meta: { ...video.meta,
      videoAssetBindings: [{ id: 'node:here:deleted', name: '阿青', tag: '阿青', imageUrl: deleted.result!.url, nodeId: deleted.id, canvasId: 'here' }],
      magicReferencePendingChoices: [{ name: '阿青', mediaKind: 'image' }],
    } }
    reset([target, replacement])
    setAutomatic(true)
    run()
    expect(graph().edges.map(edge => edge.source)).toEqual([replacement.id])
    expect(graph().nodes[0].meta?.videoAssetBindings).toMatchObject([
      { nodeId: replacement.id, imageUrl: replacement.result!.url },
    ])
  })

  it.each([false, true])('does not resurrect a deleted import from an unclassified file (sibling %s)', sibling => {
    const old = asset('deleted')
    const url = old.result!.url!
    const target = { ...video, prompt: '[素材引用]\n@阿青 阿青；', meta: { ...video.meta,
      videoAssetBindings: [{ id: 'char-a', name: '阿青', tag: '阿青', imageUrl: url, nodeId: old.id, canvasId: 'here' }],
    } }
    const canvases = sibling ? [entry] : []
    useProjectCanvasStore.setState({ canvases })
    reset([target])
    const raw = { id: 'proj:old', name: '阿青.png', kind: 'image' as const, relativePath: '素材/未分类/阿青.png', url }
    const choices = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
      canvases, targetNodeId: video.id, projectAssets: [raw], purpose: 'manualLink' })
    const [intent] = manualReferenceIntents(target, graph().nodes, [], choices, sceneCharacterLooks([], 'here', '1-1'),
      'proj', 'here', canvases)
    expect(offersReferenceChoice(intent)).toBe(!sibling)
    expect(manualLinkCandidate(intent)?.canvasId).toBe(sibling ? entry.id : undefined)
    run()
    expect(graph().nodes[0].meta?.videoAssetBindings).toEqual([])
    expect(graph().nodes[0].prompt).toBe(target.prompt)
    expect(graph().nodes[0].meta?.referenceImageUrls).toBeUndefined()
    // If there is only a leftover file, the user must pick it explicitly.
    const chosen = sibling ? manualLinkCandidate(intent)! : intent.candidates.find(row => row.url === url)!
    expect(applyMagicReferences(video.id, [{ ...intent, candidates: [chosen] }]).connected).toBe(1)
    const canvasId = sibling ? entry.id : 'project-assets'
    const imageUrl = sibling ? remote.result!.url : url
    expect(graph().nodes.map(node => node.id)).toEqual([target.id])
    expect(graph().edges).toEqual([])
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([imageUrl])
    expect(graph().nodes[0].meta?.videoAssetBindings).toMatchObject([{ canvasId, nodeId: chosen.nodeId, imageUrl }])
    expect(magicBindings(graph().nodes[0])).toMatchObject([{ canvasId, nodeId: chosen.nodeId, url: imageUrl }])
  })

  it('a manual click immediately after switching back cannot rebind the missing source to its raw file', () => {
    const url = remote.result!.url!
    const owner = { name: remote.title, canvasId: entry.id, nodeId: remote.id }
    const target = { ...video, prompt: '[素材引用]\n' + encodeMention(url) + ' 阿青；', meta: { ...video.meta,
      referenceImageUrls: [url], magicReferenceBindings: [{ ...owner, url, addedName: true, ordinal: 0 }],
      videoAssetBindings: [{ ...owner, id: 'node:other:away', tag: remote.title, imageUrl: url }],
    } }
    const canvases = [{ ...entry, snapshot: { ...entry.snapshot, nodes: [] } }]
    useProjectCanvasStore.setState({ canvases })
    reset([target])
    const choices = buildProjectReferenceCandidates({ projectId: 'proj', activeCanvasId: 'here', currentNodes: graph().nodes,
      canvases, targetNodeId: video.id, purpose: 'manualLink', projectAssets: [{ id: 'raw', kind: 'image', name: '阿青.png', url }] })
    const intents = manualReferenceIntents(target, graph().nodes, [], choices, undefined, 'proj', 'here', canvases)
    expect(intents).toHaveLength(1)
    expect(offersReferenceChoice(intents[0])).toBe(true)
    expect(manualLinkCandidate(intents[0])).toBeUndefined()
    applyMagicReferences(video.id, intents.filter(intent => !offersReferenceChoice(intent)))
    expect(graph().nodes[0].prompt).toBe('[素材引用]\n@阿青；')
    expect(graph().nodes[0].meta).toMatchObject({ referenceImageUrls: [], videoAssetBindings: [], magicReferenceBindings: [] })
    setAutomatic(true)
    run()
    expect(graph().nodes).toHaveLength(1)
    expect(graph().edges).toEqual([])
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([])
  })

  it('keeps a saved external attachment in place on re-selection', () => {
    const url = remote.result!.url!
    const legacy = { ...video, prompt: encodeMention(url) + ' 阿青', meta: { ...video.meta, referenceImageUrls: [url],
      magicReferenceBindings: [{ name: '阿青', url, canvasId: 'other', nodeId: 'away', addedName: true, ordinal: 0 }] } }
    reset([legacy])
    setAutomatic(true)
    run()
    expect(graph().nodes).toHaveLength(1)
    pick('away')
    expect(graph().nodes).toHaveLength(1)
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([url])
    expect(graph().edges).toEqual([])
    expect(magicBindings(graph().nodes[0])[0]).toMatchObject({ canvasId: entry.id, nodeId: remote.id })
    expect(graph().nodes[0].prompt).toBe(legacy.prompt)
  })

  it('undoes and redoes the direct attachment and mentions together', () => {
    const url = remote.result!.url!
    pick('away')
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([url])
    expect(graph().nodes[0].prompt).toContain(encodeMention(url))
    graph().undo()
    expect(graph().nodes.map(node => node.id)).toEqual([video.id])
    expect(graph().nodes[0].prompt).toBe(video.prompt)
    expect(graph().nodes[0].meta?.referenceImageUrls).toBeUndefined()
    expect(graph().edges).toHaveLength(0)
    graph().redo()
    expect(graph().nodes).toHaveLength(1)
    expect(graph().nodes[0].meta?.referenceImageUrls).toEqual([url])
    expect(graph().edges).toEqual([])
    expect(magicBindings(graph().nodes[0])[0]).toMatchObject({ canvasId: entry.id, nodeId: remote.id })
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
    useProjectCanvasStore.setState({ canvases: [] })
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
