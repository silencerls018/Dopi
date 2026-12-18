import { beforeEach, describe, expect, it } from 'vitest'
import { useWorkbenchStore } from '../../workbenchStore'
import { cloneBuiltinCategories, createCustomCategory } from '../../project/projectCategories'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { ProjectReferenceCandidate } from './magicReferenceLinks'
import { buildProjectReferenceCandidates, findMagicReferenceIntents } from './magicReferenceLinks'
import { connectMagicReferenceCandidate, disconnectMagicReferenceUrl, referenceAssetNode } from './magicReferenceConnection'
import { applyMagicReferences } from './applyMagicReferences'
import { currentMentionReferences } from './mentionCandidates'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { encodeMention } from '../../assets/promptMentions'
import { resolveReferenceSlots } from '../runner/referenceSlots'
import { importDramaMasterTable } from '../../dramaAssets/model'
import { setProvisionalDramaImage, type DramaGenerationRecord } from '../../dramaAssets/generation'
import { dramaVideoAssetDirectory } from '../../../../electron/shared/drama/videoAssetDirectory'
import { useProjectCanvasStore } from '../../project/projectCanvasStore'

const IMAGE_URL = 'oxlyc-local://project/assets/images/hero.png'

function targetNode(): GenerationCanvasNode {
  return {
    id: 'video-target',
    kind: 'video',
    title: '视频',
    position: { x: 800, y: 300 },
    categoryId: 'shots',
    prompt: '',
    meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } },
  }
}

function imageNode(id: string): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: '小林角色定妆',
    position: { x: 100, y: 100 },
    categoryId: 'cast',
    result: { id: `${id}-result`, type: 'image', url: IMAGE_URL, createdAt: 1 },
  }
}

function candidate(node: GenerationCanvasNode, currentCanvas: boolean): ProjectReferenceCandidate {
  return {
    key: `candidate:${node.id}`,
    canvasId: currentCanvas ? 'canvas-current' : 'canvas-other',
    canvasName: currentCanvas ? '1-1' : '1-2',
    nodeId: node.id,
    title: node.title,
    url: node.result!.url!,
    assetKind: node.result!.type as 'image' | 'video' | 'audio',
    currentCanvas,
    node,
  }
}

beforeEach(() => {
  useWorkbenchStore.getState().setCategories(cloneBuiltinCategories())
  useGenerationCanvasStore.getState().restoreSnapshot({
    nodes: [targetNode()],
    edges: [],
    selectedNodeIds: [],
    groups: [],
  })
})

it('keeps candidate files and a previously opened picker within their owning project', () => {
  const project = useProjectCanvasStore.getState()
  const own = 'oxlyc-local://asset/one/roles/actor.png'
  const foreign = 'oxlyc-local://asset/two/roles/actor.png'
  const make = (id: string, url: string) => ({ ...imageNode(id), result: { ...imageNode(id).result!, url } })
  const currentNodes = [make('current-foreign', foreign)]
  const sibling = { id: 'sibling', name: '1-17', createdAt: 0, updatedAt: 0, snapshot: {
    nodes: [make('actor', own), make('unrelated', foreign), make('cdn', 'https://cdn.example/actor.png')], edges: [], groups: [] } }
  const rows = buildProjectReferenceCandidates({ projectId: 'one', activeCanvasId: 'here', currentNodes, canvases: [sibling],
    targetNodeId: 'video-target', projectAssets: [{ id: 'foreign-file', name: '库文件', kind: 'image', url: foreign }] })
  expect(rows.map(row => row.nodeId)).toEqual(['actor', 'cdn'])
  try {
    useProjectCanvasStore.setState({ projectId: 'two', activeCanvasId: 'here', canvases: [sibling] })
    for (const row of rows) expect(connectMagicReferenceCandidate('video-target', row).status).toBe('unavailable')
    expect(useGenerationCanvasStore.getState().nodes.map(node => node.id)).toEqual(['video-target'])
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
  } finally { useProjectCanvasStore.setState(project) }
})

it('repairs a linked file’s stale source without rewriting another named binding to that file', () => {
  const url = 'https://cdn.example/black-gold.png'
  const actor = { ...imageNode('existing-actor'), title: 'ADRIAN CROSS17', result: { ...imageNode('existing-actor').result!, url } }
  const ref = candidate(actor, true)
  const other = { id: 'another-card', name: '造型备份', tag: '造型备份', imageUrl: url, nodeId: 'other', canvasId: 'other-canvas' }
  const target = targetNode()
  target.prompt = '[素材引用]\n' + encodeMention(url)
  target.meta = { ...target.meta, videoAssetBindings: [
    { id: 'outdated', name: 'ADRIAN CROSS17', tag: 'ADRIAN CROSS', nodeId: 'deleted', canvasId: ref.canvasId, imageUrl: url }, other,
  ] }
  const store = useGenerationCanvasStore.getState()
  store.restoreSnapshot({ nodes: [target, actor], edges: [], groups: [] })
  const [intent] = findMagicReferenceIntents(target.prompt, [ref])
  expect(applyMagicReferences(target.id, [intent]).connected).toBe(1)
  expect(useGenerationCanvasStore.getState().nodes[0].meta?.videoAssetBindings).toEqual([
    { id: 'node:' + ref.canvasId + ':' + actor.id, name: actor.title, tag: 'ADRIAN CROSS', canvasId: ref.canvasId, nodeId: actor.id, imageUrl: url }, other,
  ])
  const revision = useGenerationCanvasStore.getState().persistRevision
  expect(applyMagicReferences(target.id, [intent]).already).toBe(1)
  expect(useGenerationCanvasStore.getState().persistRevision).toBe(revision)
})

it.each([true, false])('keeps the selected image in its original LibTV input slot (saved edge order: %s)', hasOrder => {
  const shot = targetNode()
  shot.prompt = '人物转身。'
  shot.meta = { ...shot.meta, modelVendor: 'libtv', modelKey: 'libtv-seedance-25' }
  const files = ['published', 'guard', 'crowd', 'upload'].map(id => ({
    ...imageNode(id), result: { id, type: 'image' as const, url: 'https://example.com/' + id + '.png', createdAt: 1 },
  }))
  const edges = (['first_frame', 'last_frame', 'reference'] as const).map((mode, index) => ({
    id: 'wire-' + index, source: files[index].id, target: shot.id, mode, ...(hasOrder && { order: index }),
  }))
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [shot, ...files], edges, groups: [] })
  const result = connectMagicReferenceCandidate(shot.id, candidate(files[3], true), files[0].result.url)
  expect(result.status).toBe('connected')
  const state = useGenerationCanvasStore.getState()
  expect(state.edges.map(edge => edge.source)).toEqual(['upload', 'guard', 'crowd'])
  expect(state.edges[0].mode).toBe('first_frame')
  expect(state.edges[0].order).toBe(edges[0].order)
  expect(state.edges.slice(1)).toEqual(edges.slice(1))
  const { request } = buildCatalogTaskRequest(shot, { references: resolveGenerationReferences(shot, state) })
  expect(request.extras?.archetypeInput).toMatchObject({ libtv_images: [files[3], files[1], files[2]].map(file => file.result.url) })
})

describe('audio smart references without storyboard proxy nodes', () => {
  function audio(id: string): GenerationCanvasNode {
    return { id, kind: 'audio', title: id, categoryId: 'audio', position: { x: 10, y: 20 },
      result: { id: `${id}-result`, type: 'audio', url: `oxlyc-local://asset/project-1/assets/${id}.wav`, createdAt: 1 } }
  }
  const target = () => useGenerationCanvasStore.getState().nodes.find(node => node.id === 'video-target')!

  it('reuses an existing sound node without moving or copying it', () => {
    const source = audio('current-sound')
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [source, targetNode()], edges: [], groups: [] })
    const original = useGenerationCanvasStore.getState().nodes.find(node => node.id === source.id)
    expect(connectMagicReferenceCandidate('video-target', candidate(source, true)).status).toBe('connected')
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(2)
    expect(state.nodes.find(node => node.id === source.id)).toEqual(original)
    expect(currentMentionReferences(target(), state.nodes, state.edges)).toEqual([{ url: source.result!.url, kind: 'audio', index: 1 }])
  })

  it('imports an explicitly selected project sound into its category once', () => {
    const source = audio('library-sound')
    const ref = { ...candidate(source, false), canvasId: 'project-assets' }
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('connected')
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('already')
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(2)
    const imported = state.nodes[1]
    expect(imported).toMatchObject({ kind: 'audio', title: source.title, categoryId: 'audio' })
    expect(imported.id).not.toBe(source.id)
    expect(state.edges.map(edge => edge.source)).toEqual([imported.id])
    expect(target().meta?.referenceAudioUrls).toBeUndefined()
    expect(currentMentionReferences(target(), state.nodes, state.edges)).toEqual([{ url: source.result!.url, kind: 'audio', index: 1 }])
  })

  it('sends local and sibling sounds with matching @audio indexes without copies', () => {
    const sources = [audio('edge-sound'), audio('file-one'), audio('file-two')]
    const video = { ...targetNode(), prompt: sources.map(node => encodeMention(node.result!.url!)).join(' '),
      meta: { ...targetNode().meta, modelKey: 'libtv-seedance-25', modelVendor: 'libtv' } }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [sources[0], video], edges: [], groups: [] })
    sources.forEach((source, index) => expect(connectMagicReferenceCandidate(video.id, candidate(source, index === 0)).status).toBe('connected'))
    const state = useGenerationCanvasStore.getState()
    const { request } = buildCatalogTaskRequest(target(), { references: resolveGenerationReferences(target(), state) })
    expect(request.extras?.archetypeInput).toMatchObject({ libtv_audios: sources.map(node => node.result!.url) })
    expect(request.prompt).toBe('@audio1 @audio2 @audio3')
    expect(state.nodes).toHaveLength(2)
    expect(state.edges.map(edge => edge.source)).toEqual([sources[0].id])
    expect(target().meta?.referenceAudioUrls).toEqual(sources.slice(1).map(node => node.result!.url))
  })

  it('rejects unsupported modes and full slots without leaving nodes or hidden references', () => {
    const ref = candidate(audio('first'), false)
    useGenerationCanvasStore.getState().updateNode('video-target', { meta: { archetype: { id: 'libtv-seedance-25', modeId: 't2v' } } })
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('unsupported')
    expect(target().meta?.referenceAudioUrls).toBeUndefined()
    useGenerationCanvasStore.getState().updateNode('video-target', { meta: targetNode().meta })
    const state = useGenerationCanvasStore.getState()
    const max = resolveReferenceSlots(target(), state.nodes, state.edges).find(slot => slot.slotKind === 'audio_ref')!.max
    for (let index = 0; index < max; index++) expect(connectMagicReferenceCandidate('video-target', candidate(audio(`sound-${index}`), false)).status).toBe('connected')
    const before = target()
    expect(connectMagicReferenceCandidate('video-target', candidate(audio('overflow'), false)).status).toBe('full')
    expect(target()).toBe(before)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
  })

  it('can disconnect and reconnect a sibling sound while preserving other references', () => {
    const a = candidate(audio('one'), false), b = candidate(audio('two'), false)
    connectMagicReferenceCandidate('video-target', a)
    connectMagicReferenceCandidate('video-target', b)
    disconnectMagicReferenceUrl('video-target', a.url)
    const urls = () => {
      const state = useGenerationCanvasStore.getState()
      return currentMentionReferences(target(), state.nodes, state.edges).map(ref => ref.url)
    }
    expect(urls()).toEqual([b.url])
    expect(connectMagicReferenceCandidate('video-target', a).status).toBe('connected')
    expect(urls()).toEqual([b.url, a.url])
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(1)
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
  })
})

describe('connectMagicReferenceCandidate', () => {
  it('reports an unavailable source or target before planning a connection', () => {
    const source = imageNode('missing-image')
    const ref = candidate(source, true)
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('unavailable')
    expect(connectMagicReferenceCandidate('missing-target', { ...ref, currentCanvas: false }).status).toBe('unavailable')
    const changed = { ...source, result: { ...source.result!, url: 'https://example.com/new-picture.png' } }
    const store = useGenerationCanvasStore.getState()
    store.restoreGraph([changed], [])
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('unavailable')
    store.updateNode('video-target', { locked: true })
    expect(connectMagicReferenceCandidate('video-target', candidate(changed, true)).status).toBe('unavailable')
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
  })

  it('preserves Seedance 2.5 legacy frame links and appends image and sound references to their own slots', () => {
    const video = { ...targetNode(), meta: { modelVendor: 'sixhome', modelKey: 'seedance-2.5', archetype: { id: 'sixhome-video', modeId: 'reference' } } }
    const pictures = ['actor', 'opponent', 'location', 'diagram'].map(id => ({
      ...imageNode(id), result: { ...imageNode(id).result!, url: 'https://example.com/' + id + '.png' },
    }))
    const sound: GenerationCanvasNode = { ...imageNode('voice'), kind: 'audio',
      result: { id: 'voice-result', type: 'audio', url: 'https://example.com/voice.wav', createdAt: 1 } }
    const nodes = [video, ...pictures, sound]
    const legacy = (['first_frame', 'last_frame'] as const).map((mode, order) => ({
      id: 'legacy-' + order, source: pictures[order].id, target: video.id, mode, order,
    }))
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: legacy, groups: [] })
    for (const old of pictures.slice(0, 2)) expect(connectMagicReferenceCandidate(video.id, candidate(old, true)).status).toBe('already')
    for (const extra of [...pictures.slice(2), sound]) expect(connectMagicReferenceCandidate(video.id, candidate(extra, true)).status).toBe('connected')
    const graph = useGenerationCanvasStore.getState()
    expect(graph.edges.slice(0, 2)).toEqual(legacy)
    expect(graph.edges.slice(2).map(edge => edge.mode)).toEqual(['reference', 'reference', 'reference'])
    const slots = resolveReferenceSlots(video, graph.nodes, graph.edges)
    expect(slots.find(slot => slot.slotKind === 'image_ref')?.fills.map(fill => fill.url)).toEqual(pictures.map(node => node.result.url))
    expect(slots.find(slot => slot.slotKind === 'audio_ref')?.fills.map(fill => fill.url)).toEqual([sound.result!.url])
  })

  it('reports a conflict when connecting would silently drop a file selected in the shot prompt', () => {
    const video = targetNode()
    const store = useGenerationCanvasStore.getState()
    const max = resolveReferenceSlots(video, [video], []).find(slot => slot.slotKind === 'image_ref')!.max
    const pinned = Array.from({ length: max }, (_, n) => 'https://example.com/picture-' + n + '.png')
    video.prompt = '[素材引用]\n' + pinned.map(encodeMention).join('\n')
    store.restoreSnapshot({ nodes: [video], edges: [], groups: [] })
    expect(currentMentionReferences(video, [video], []).map(ref => ref.url)).toEqual(pinned)
    expect(connectMagicReferenceCandidate(video.id, candidate(imageNode('extra'), false)).status).toBe('conflict')
    const graph = useGenerationCanvasStore.getState()
    expect(graph.edges).toEqual([])
    expect(graph.nodes).toHaveLength(1)
    expect(connectMagicReferenceCandidate(video.id, candidate(imageNode('extra'), false), pinned[0]).status).toBe('connected')
  })

  it('pins each shot to the working image attached under the official asset name and sends that exact reference URL', () => {
    const library = importDramaMasterTable({ meta: { title: '训练场' }, roles: [], rows: [], scene_index: [],
      assets: { 人物资产: [['林岚', '', '训练服']], 场景资产: [], 道具资产: [] } })
    const actor = library.assets[0]
    const history = [1, 2, 3, 4].map(n => ({ projectId: 'project-1', mediaKey: 'take-' + n, name: 'take.png',
      url: 'oxlyc-local://asset/project-1/.oxlyc/drama-media/take-' + n + '.png' }))
    let record: DramaGenerationRecord = { history, status: 'review' }
    const shots = ['first', 'next'].map(id => ({ ...targetNode(), id, prompt: '队长入场',
      meta: { modelKey: 'bytedance/seedance-2', modelVendor: 'kie', archetype: { id: 'seedance-2', modeId: 'omni' } } }))
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: shots, edges: [], groups: [] })

    for (const [index, shot] of shots.entries()) {
      const image = history[index === 0 ? 1 : 3]
      record = setProvisionalDramaImage(record, image)
      const directory = dramaVideoAssetDirectory({ library, generation: { [actor.id]: record } }, 'project-1')
      const working = directory.find(row => row.id === actor.id)!
      const [candidate] = buildProjectReferenceCandidates({ activeCanvasId: '1-1', currentNodes: [], canvases: [], targetNodeId: shot.id,
        projectAssets: [{ id: image.mediaKey, name: image.name, kind: 'image', url: working.imageUrl!, dramaAsset: working }] })
      expect(connectMagicReferenceCandidate(shot.id, candidate).status).toBe('connected')
    }
    const state = useGenerationCanvasStore.getState()
    expect(state.edges).toHaveLength(2)
    for (const [index, shot] of shots.entries()) {
      const expectedUrl = history[index === 0 ? 1 : 3].url
      const edge = state.edges.find(link => link.target === shot.id)!
      expect(state.nodes.find(node => node.id === edge.source)).toMatchObject({ title: actor.name, result: { url: expectedUrl } })
      const slot = resolveReferenceSlots(shot, state.nodes, state.edges).find(slot => slot.slotKind === 'image_ref')
      expect(slot?.fills.map(fill => fill.url)).toEqual([expectedUrl])
      const { request } = buildCatalogTaskRequest(shot, { references: resolveGenerationReferences(shot, state) })
      expect(request.extras?.archetypeInput).toMatchObject({ reference_image_urls: [expectedUrl] })
    }
  })
  it('carries the approved card identity onto the asset node and resolves its script name independently of the filename', () => {
    const wrong = imageNode('same-file-different-card')
    wrong.title = '林岚1-3'
    wrong.meta = { assetId: 'other-card' }
    useGenerationCanvasStore.getState().restoreGraph([wrong], [])
    const [candidate] = buildProjectReferenceCandidates({ activeCanvasId: '1-3', targetNodeId: 'video-target', currentNodes: [], canvases: [],
      projectAssets: [{ id: 'media-123.png', kind: 'image', semanticTag: 'character', name: 'hash.png', url: IMAGE_URL,
        dramaAsset: { id: 'rain-look', name: '林岚1-3', category: 'character', aliases: ['林岚（雨衣）'] } }] })
    expect(connectMagicReferenceCandidate('video-target', candidate).status).toBe('connected')
    expect(connectMagicReferenceCandidate('video-target', candidate).status).toBe('already')
    const graph = useGenerationCanvasStore.getState()
    const linked = graph.nodes.find(node => node.id === graph.edges[0].source)!
    expect(linked.id).not.toBe(wrong.id)
    expect(linked).toMatchObject({ title: '林岚1-3', meta: { assetId: 'rain-look', dramaAssetId: 'rain-look', referenceTag: '@林岚1-3', referenceAliases: ['林岚（雨衣）'] } })
    const sources = buildProjectReferenceCandidates({ activeCanvasId: '1-3', targetNodeId: 'video-target', currentNodes: graph.nodes, canvases: [] })
    expect(findMagicReferenceIntents('@林岚（雨衣） 推开门', sources)[0].candidates.map(row => row.nodeId)).toEqual([linked.id])
    const renamed = { ...candidate, title: '雨衣定妆', aliases: [candidate.title, ...(candidate.aliases ?? [])] }
    expect(connectMagicReferenceCandidate('video-target', renamed)).toMatchObject({ status: 'already', nodeId: linked.id })
    expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === linked.id)).toMatchObject({ title: renamed.title, meta: { referenceTag: '@雨衣定妆' } })
    graph.updateNode(linked.id, { title: '本场手改名称' })
    expect(connectMagicReferenceCandidate('video-target', renamed).status).toBe('already')
    expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === linked.id)).toMatchObject({ title: '本场手改名称', meta: { referenceTag: '@本场手改名称', referenceAliases: expect.arrayContaining(['雨衣定妆']) } })
  })
  it('直接连接当前画布里的真实素材节点', () => {
    const source = imageNode('source-current')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [source, targetNode()],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    expect(connectMagicReferenceCandidate('video-target', candidate(source, true)).status).toBe('connected')
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(2)
    expect(state.edges.some((edge) => edge.source === source.id && edge.target === 'video-target')).toBe(true)
  })

  it('跨画布角色图直接进入参考栏和请求，保留原画布及节点身份', () => {
    const source = imageNode('source-other')
    useGenerationCanvasStore.getState().updateNode('video-target', {
      prompt: '小林走进镜头',
      meta: { ...targetNode().meta, modelVendor: 'libtv', modelKey: 'libtv-seedance-25' },
    })
    expect(connectMagicReferenceCandidate('video-target', candidate(source, false))).toMatchObject({
      status: 'connected', sourceCanvasId: 'canvas-other', nodeId: source.id,
    })
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(1)
    expect(state.edges).toEqual([])
    expect(state.nodes[0].meta?.referenceImageUrls).toEqual([IMAGE_URL])
    expect(currentMentionReferences(state.nodes[0], state.nodes, state.edges)).toEqual([{ kind: 'image', url: IMAGE_URL, index: 1 }])
    const { request } = buildCatalogTaskRequest(state.nodes[0], { references: resolveGenerationReferences(state.nodes[0], state) })
    expect(request.extras?.archetypeInput).toMatchObject({ libtv_images: [IMAGE_URL] })
  })

  it('豆包 Mini 直引只占一个图位，重复引用不增加节点或挤掉原图', () => {
    const target = targetNode()
    target.prompt = '人物转身'
    target.meta = { modelVendor: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-mini',
      archetype: { id: 'doubao-native-video:doubao-native-video/seedance-2.0-mini', modeId: 'image_to_video' },
      nativeMedia: { id: 'seedance-2.0-mini', modes: ['image_to_video'], maxReferences: 1 } }
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [target], edges: [], groups: [] })
    const ref = candidate(imageNode('role'), false)
    const second = imageNode('other')
    second.result!.url = 'https://example.com/another.png'
    expect(connectMagicReferenceCandidate(target.id, ref).status).toBe('connected')
    expect(connectMagicReferenceCandidate(target.id, ref).status).toBe('already')
    expect(connectMagicReferenceCandidate(target.id, candidate(second, false)).status).toBe('full')
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(1)
    expect(state.edges).toEqual([])
    expect(currentMentionReferences(state.nodes[0], state.nodes, state.edges)).toEqual([{ kind: 'image', url: IMAGE_URL, index: 1 }])
  })

  it('rejects a stale sibling selection after the source is deleted or changed in the same project', () => {
    const prior = useProjectCanvasStore.getState()
    const source = imageNode('remote')
    const url = 'oxlyc-local://asset/proj/actor.png'
    source.result!.url = url
    const ref = { ...candidate(source, false), projectId: 'proj' }
    try {
      const changed = { ...source, result: { ...source.result!, url: 'oxlyc-local://asset/proj/changed.png' } }
      for (const nodes of [[], [changed]]) {
        const canvas = { id: ref.canvasId, name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] } }
        useProjectCanvasStore.setState({ projectId: 'proj', activeCanvasId: 'here', canvases: [canvas] })
        expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('unavailable')
        const state = useGenerationCanvasStore.getState()
        expect(state.nodes).toHaveLength(1)
        expect(state.edges).toEqual([])
        expect(state.nodes[0].meta?.referenceImageUrls).toBeUndefined()
      }
    } finally { useProjectCanvasStore.setState(prior) }
  })

  it.each([
    ['custom', undefined, 'custom'], ['missing', undefined, 'shots'], ['hidden', undefined, 'shots'],
    [undefined, undefined, 'shots'], ['shots', 'prop', 'prop'], ['shots', 'character', 'cast'],
  ])('explicit import routes source category %s and tag %s into %s', (categoryId, visualTag, expected) => {
    const custom = createCustomCategory({ id: 'custom', name: '服装', order: 6 })
    useWorkbenchStore.getState().setCategories([...cloneBuiltinCategories(), custom, { ...custom, id: 'hidden', isHidden: true }])
    const source = { ...imageNode('remote'), categoryId, meta: { visualTag }, prompt: 'Original generation prompt', locked: true, groupId: 'other-group' }
    const copied = referenceAssetNode(candidate(source, false), targetNode(), [])
    expect(copied).toMatchObject({ title: source.title, kind: 'asset', categoryId: expected, status: 'success', prompt: '' })
    expect(copied.locked).toBeUndefined()
    expect(copied.groupId).toBeUndefined()
    expect(source.locked).toBe(true)
  })

  it('重复执行保持幂等，不重复创建引用节点或边', () => {
    const source = imageNode('source-other')
    const ref = candidate(source, false)
    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('connected')
    const first = useGenerationCanvasStore.getState()
    const nodeCount = first.nodes.length
    const edgeCount = first.edges.length

    expect(connectMagicReferenceCandidate('video-target', ref).status).toBe('already')
    const second = useGenerationCanvasStore.getState()
    expect(second.nodes).toHaveLength(nodeCount)
    expect(second.edges).toHaveLength(edgeCount)
  })

  it('改选同名的另一文件时只撤旧参考边，不删除真实素材', () => {
    const oldSource = imageNode('old-source')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [oldSource, targetNode()], edges: [], selectedNodeIds: [], groups: [],
    })
    expect(connectMagicReferenceCandidate('video-target', candidate(oldSource, true)).status).toBe('connected')

    disconnectMagicReferenceUrl('video-target', IMAGE_URL)
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.some((node) => node.id === oldSource.id)).toBe(true)
    expect(state.edges.some((edge) => edge.source === oldSource.id && edge.target === 'video-target')).toBe(false)
  })
})
