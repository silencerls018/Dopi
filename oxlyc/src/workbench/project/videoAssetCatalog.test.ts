import { afterEach, describe, expect, it } from 'vitest'
import type { DramaVideoAsset } from '../../../electron/shared/drama/videoAssetDirectory'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { releaseProjectCanvases, useProjectCanvasStore } from './projectCanvasStore'
import { mergeVideoAssetCatalog, readCanvasVideoAssetCatalog, videoSceneMatchRank, videoSceneNumber } from './videoAssetCatalog'
import { resolveVideoAssetPrompt } from './videoAssetPrompts'
import { encodeMention } from '../assets/promptMentions'
import { buildDramaCardReference } from '../../../electron/shared/drama/cardReference'

const node = (id: string, kind: GenerationCanvasNode['kind'], title: string, extra: Partial<GenerationCanvasNode> = {}): GenerationCanvasNode =>
  ({ id, kind, title, position: { x: 0, y: 0 }, ...extra })
const card: DramaVideoAsset = { id: 'rain-look', name: '林岚（雨衣）', aliases: ['林岚'], category: 'character',
  sceneIds: ['03', '04', '05'], canvasIds: ['a', 'b', 'c'], sceneCanvases: { '03': 'a', '04': 'b', '05': 'c' }, imageUrl: 'project://rain.png' }
const real = (id: string, name: string) => node(id, 'image', name, {
  meta: { dramaAssetId: card.id, referenceTag: '@林岚-旧标题', referenceAliases: ['岚姐'] },
})
const onCanvas = (id: string, name: string, nodes: GenerationCanvasNode[]) => ({ id, name, nodes })
const image = (url: string) => ({ id: url, type: 'image' as const, url, createdAt: 0 })

afterEach(() => { releaseProjectCanvases() })

describe('video prompt asset directory', () => {
  const title = '宇宙深处'
  const file = 'oxlyc-local://asset/p/.oxlyc/drama-media/space.png'
  const location: DramaVideoAsset = { id: 'space', name: '宇宙深处（星舰残骸）', category: 'scene', aliases: [title],
    sceneIds: ['01'], canvasIds: ['a'], imageUrl: file, finalImageUrl: file }
  const empty = node('empty', 'image', title, { status: 'idle', categoryId: 'scene',
    meta: { assetId: 'old-space', groupKey: 'design:01:scene:space' } })
  const prompt = '[素材引用]\n@宇宙深处 宇宙深处（星舰残骸），战舰坠落；'
  const legacy = { id: 'old-space', name: title, tag: title, nodeId: empty.id, canvasId: 'a' }

  it('reports and binds the approved scene instead of an imported blank template, including a prior short name', () => {
    const canvases = [onCanvas('a', '01', [empty])]
    const args = { projectId: 'p', scene: 'a', assets: [location], limit: 1 }
    const directory = readCanvasVideoAssetCatalog(args, canvases)
    expect(directory).toMatchObject({ assets: [{ id: location.id, name: location.name, aliases: [title], hasReferenceMedia: true }], nextOffset: null })
    expect(directory.assets[0]).not.toHaveProperty('nodeId')
    const rows = mergeVideoAssetCatalog([location], canvases, 'p')
    for (const mode of ['strict', 'draft'] as const) for (const bindings of [undefined, [legacy]]) {
      const output = resolveVideoAssetPrompt({ projectId: 'p', prompt, bindings }, rows, '01', 'a', mode)
      expect(output).toEqual({ prompt: prompt.replace('@' + title, encodeMention(file)), meta: { verifyVideoCardMentions: true,
        videoAssetBindings: [{ id: location.id, name: location.name, tag: title }] } })
      expect(resolveVideoAssetPrompt({ projectId: 'p', prompt: output.prompt, bindings: output.meta.videoAssetBindings },
        rows, '01', 'a', mode)).toEqual(output)
    }
    expect(empty.result).toBeUndefined()
  })

  it('uses only the same approved card for a logical chip, and keeps manual choices and deleted names untouched', () => {
    const scene = { ...location, name: title, aliases: [] }
    const nodes = [empty, node('voice', 'audio', title)]
    const rows = mergeVideoAssetCatalog([scene], [onCanvas('a', '01', nodes)], 'p')
    const logical = encodeMention(buildDramaCardReference('p', scene.id, title))
    const draft = { projectId: 'p', prompt: prompt.replace('@' + title, logical) }
    expect(resolveVideoAssetPrompt(draft, rows, '01', 'a').prompt).toBe(draft.prompt.replace(logical, encodeMention(file)))
    const pinned = { ...legacy, referencePolicy: 'pinned' }
    expect(resolveVideoAssetPrompt({ projectId: 'p', prompt, bindings: [pinned] }, rows, '01', 'a'))
      .toEqual({ prompt, meta: { videoAssetBindings: [pinned] } })
    const deleted = prompt + '\n参考音：@' + title
    const saved = resolveVideoAssetPrompt({ projectId: 'p', prompt: deleted, pendingChoices: [{ name: title, mediaKind: 'image' }] }, rows, '01', 'a')
    expect(saved.prompt).toBe(deleted)
    expect(saved.meta.videoAssetBindings).toMatchObject([{ nodeId: 'voice' }])
  })

  it('does not substitute unrelated, ambiguous, foreign, unfinished or actively generated artwork', () => {
    const resolve = (cards: DramaVideoAsset[], source = empty, projectId = 'p') => resolveVideoAssetPrompt({ projectId, prompt },
      mergeVideoAssetCatalog(cards, [onCanvas('a', '01', [source])], 'p'), '01', 'a')
    for (const library of [
      [location, { ...location, id: 'another' }], [{ ...location, finalImageUrl: undefined }], [{ ...location, canvasIds: ['b'] }],
      [{ ...location, category: 'prop' as const }], [{ ...location, name: '宇宙深处以外', aliases: [] }],
    ]) expect(resolve(library).prompt).toBe(prompt)
    expect(resolve([location], empty, 'other').prompt).toBe(prompt)
    expect(resolve([location], { ...empty, meta: {} }).prompt).toBe(prompt)
    expect(resolve([location], { ...empty, status: 'running' }).prompt).toBe(prompt)
    const local = 'oxlyc-local://asset/p/ready.png'
    expect(resolve([location], { ...empty, result: image(local) }).prompt).toContain(encodeMention(local))
    const both = mergeVideoAssetCatalog([location], [onCanvas('a', '01', [empty, node('new', 'image', title)])], 'p')
    expect(() => resolveVideoAssetPrompt({ projectId: 'p', prompt }, both, '01', 'a')).toThrow('对应多个资产')
  })

  it('keeps an unassigned card available in other scenes after a copy is placed and renamed on a canvas', () => {
    const shared = { ...card, sceneIds: [], canvasIds: [], sceneCanvases: {} }
    const copy = real('copy', '仅在本场改名')
    const canvases = [onCanvas('a', '1-1', [copy]), onCanvas('b', '1-2', [])]
    const read = (scene: string) => readCanvasVideoAssetCatalog({ assets: [shared], scene }, canvases).assets
    expect(read('a')).toMatchObject([{ name: copy.title, nodeId: copy.id }])
    expect(read('b')).toMatchObject([{ name: shared.name, id: shared.id, hasReferenceMedia: true }])
    expect(read('1-2')[0]).not.toHaveProperty('nodeId')
  })

  it('binds a classified mirror instead of its same-file storyboard copy and retains real file conflicts', () => {
    const shot = node('shot', 'image', '机甲', { categoryId: 'shots', result: image('file:///same.png') })
    const original = { ...shot, id: 'original', categoryId: 'cast', meta: { classificationMirrorOf: 'shot' } }
    const resolve = (url: string) => resolveVideoAssetPrompt({ prompt: '[素材引用]\n@机甲。' },
      mergeVideoAssetCatalog([], [onCanvas('a', '本场', [shot, { ...original, result: image(url) }])]), '本场', 'a')
    expect(resolve('file:///same.png').meta.videoAssetBindings?.[0].nodeId).toBe('original')
    expect(() => resolve('file:///other.png')).toThrow('对应多个资产')
  })

  it('keeps a ready file and a separate unfinished local namesake ambiguous', () => {
    const ready = node('ready', 'image', '手机', { result: image('file:///ready.png') })
    const mirror = node('mirror', 'image', '手机', { result: ready.result, meta: { classificationMirrorOf: ready.id } })
    const prompt = '[素材引用]\n@手机。'
    const catalogue = (nodes: GenerationCanvasNode[]) => mergeVideoAssetCatalog([], [onCanvas('a', '本场', nodes)])
    const withPending = catalogue([ready, mirror, node('unfinished', 'image', '手机')])
    expect(() => resolveVideoAssetPrompt({ prompt }, withPending, '本场', 'a')).toThrow('对应多个资产')
    expect(resolveVideoAssetPrompt({ prompt }, withPending, '本场', 'a', 'draft').meta.videoAssetBindings).toEqual([])
    expect(resolveVideoAssetPrompt({ prompt }, catalogue([ready, mirror]), '本场', 'a').meta.videoAssetBindings?.[0].nodeId).toBe('ready')
  })

  it('uses the only local media kind for an unqualified name and observes explicit visual and voice labels', () => {
    const catalog = mergeVideoAssetCatalog([], [onCanvas('a', '本场', [node('sound', 'audio', '钟声')]),
      onCanvas('b', '其他场', [node('picture', 'image', '钟声')])])
    const resolve = (line: string) => resolveVideoAssetPrompt({ prompt: '[素材引用]\n' + line }, catalog, '本场', 'a')
      .meta.videoAssetBindings?.[0].nodeId
    expect(resolve('@钟声')).toBe('sound')
    expect(resolve('参考音：@钟声')).toBe('sound')
    expect(resolve('参考图：@钟声')).toBe('picture')
  })
  it('reserves an unfinished local image or voice for a plain name in the target canvas', () => {
    const directory = mergeVideoAssetCatalog([], [
      onCanvas('other', 'SC03', [
        node('remote-pic', 'image', '手机', { result: image('project://other.png') }),
        node('remote-voice', 'audio', '手机', { result: { ...image('project://other.wav'), type: 'audio' } }),
        node('only-there', 'image', '钥匙', { result: image('project://key.png') }),
      ]),
      onCanvas('here', '新子项目', [node('local-pic', 'image', '手机'), node('local-voice', 'audio', '手机')]),
    ])
    const prompt = '[素材引用]\n@手机 参考音@手机；\n@钥匙。'
    const saved = resolveVideoAssetPrompt({ prompt, scene: 'SC03' }, directory, '新子项目', 'here')
    expect(saved.meta.videoAssetBindings?.map(b => [b.canvasId, b.nodeId])).toEqual([
      ['here', 'local-pic'], ['here', 'local-voice'], ['other', 'only-there'],
    ])
    const remotePin = { ...saved.meta.videoAssetBindings![0], id: 'node:other:remote-pic', canvasId: 'other', nodeId: 'remote-pic' }
    expect(resolveVideoAssetPrompt({ prompt: '[素材引用]\n@手机', bindings: [remotePin] }, directory, '新子项目', 'here')
      .meta.videoAssetBindings?.[0]).toMatchObject(remotePin)
  })

  it('orders physically owned nodes before imported scene usages when browsing the target canvas ID', () => {
    const remote = onCanvas('library', '资产库', [real('on-library-board', '同名资产')])
    const here = onCanvas('a', '本子项目', [node('belongs-here', 'image', '同名资产')])
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'a', canvases: [remote, here].map(({ nodes, ...entry }) =>
      ({ ...entry, snapshot: { nodes, edges: [] }, createdAt: 0, updatedAt: 0 })) })
    useGenerationCanvasStore.setState({ isReady: true, nodes: here.nodes })
    const args = { projectId: 'p', expectedCanvasId: 'a', assets: [card], scene: 'a', limit: 1 }
    expect(readCanvasVideoAssetCatalog(args)).toMatchObject({ assets: [{ nodeId: 'belongs-here' }], nextOffset: 1 })
    expect(readCanvasVideoAssetCatalog({ ...args, offset: 1 })).toMatchObject({ assets: [{ nodeId: 'on-library-board' }] })
  })
  it('uses an exact local role image first and resolves other role aliases through the library scene assignment', () => {
    const roleNames = ['ROBIN LANE', 'ALEX FINCH']
    const training = { ...card, aliases: roleNames, roleNames, name: '训练装', sceneIds: ['03'], canvasIds: ['a'], sceneCanvases: { '03': 'a' } }
    const old = { ...training, id: 'past', name: 'ROBIN LANE', sceneIds: ['01'], canvasIds: ['b'], sceneCanvases: { '01': 'b' }, imageUrl: 'project://past.png' }
    const local = node('legacy', 'image', old.name, { result: image(old.imageUrl), meta: { dramaAssetId: old.id } })
    const canvases = [onCanvas('a', '1-3', [local]), onCanvas('b', '1-1', [])]
    const assets = mergeVideoAssetCatalog([training, old], canvases)
    for (const [tag, id] of [['ROBIN LANE', old.id], ['Alex Finch', training.id]]) {
      const result = resolveVideoAssetPrompt({ prompt: '[素材引用]\n@' + tag + '；' }, assets, '1-3', 'a')
      expect(result.meta.videoAssetBindings?.[0].id).toBe(id)
    }
    const another = { ...training, id: 'second', name: '备用装' }
    expect(() => resolveVideoAssetPrompt({ prompt: '[素材引用]\n@Alex Finch；' },
      mergeVideoAssetCatalog([training, old, another], canvases), '1-3', 'a')).toThrow('对应多个资产')
  })
  it('parses only scene labels and explicit episode-scene headings', () => {
    for (const label of ['SCENE 03', 'SC03', '第 03 场', 'SCENE 03 · 镜头', '03']) expect(videoSceneNumber(label)).toBe('3')
    for (const label of ['1-3', '０１－０３', '第 01 集 第 03 场']) expect(videoSceneNumber(label)).toBe('1-3')
    expect(videoSceneMatchRank('SCENE 12A', ['12A 康复中心的下午'])).toBe(3)
    expect(videoSceneMatchRank('12A 康复中心的下午', ['场次12', '场次20'])).toBe(0)
    for (const other of ['节点 03', '镜头 03', '24 秒', '24秒', '24s', '3.5秒', '节点 03 · 24 秒', '门牌 03'])
      expect(videoSceneNumber(other)).toBeUndefined()
    expect(videoSceneMatchRank('1-3', ['SC03'])).toBe(2)
    expect(videoSceneMatchRank('1-3', ['03', '2-3'])).toBe(0)
    expect(videoSceneMatchRank('1-03', ['SCENE 1-3 · 防空洞'])).toBe(3)
  })

  it('finds unmapped short scene IDs after exact matches and excludes the other episode, even before canvas nodes exist', () => {
    const canvases = [onCanvas('one', '1-3', []), onCanvas('two', '2-3', [])]
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'one', canvases:
      canvases.map(({ nodes, ...entry }) => ({ ...entry, snapshot: { nodes, edges: [] }, createdAt: 0, updatedAt: 0 })) })
    useGenerationCanvasStore.setState({ isReady: true, nodes: [] })
    const library: DramaVideoAsset[] = [
      { ...card, id: 'look-1', name: '林岚1-3', sceneIds: ['SC03'], canvasIds: [], sceneCanvases: {} },
      { ...card, id: 'other', sceneIds: ['2-03'], canvasIds: [], sceneCanvases: {} },
      { ...card, id: 'mappedOther', sceneIds: ['03'], canvasIds: ['two'], sceneCanvases: { '03': 'two' } },
      { ...card, id: 'shortB', sceneIds: ['03'], canvasIds: [], sceneCanvases: {} },
      { ...card, id: 'exact', sceneIds: ['1-03'], canvasIds: [], sceneCanvases: {} },
    ]
    const result = readCanvasVideoAssetCatalog({ projectId: 'p', expectedCanvasId: 'one', scene: '1-3', assets: library })
    expect(result.assets.map(row => row.id)).toEqual(['exact', 'look-1', 'shortB'])
    expect(result.assets[1].name).toBe('林岚1-3')
    expect(result.assets[0]).not.toHaveProperty('imageUrl')
    expect(result.assets[0].hasReferenceMedia).toBe(true)
    const local = mergeVideoAssetCatalog([library[0]], [onCanvas('two', '2-3', [node('n', 'character', '改名', { meta: { dramaAssetId: 'look-1' } })])])
    expect(local.map(row => [row.name, videoSceneMatchRank('1-3', row.sceneIds)])).toEqual([['改名', 0]])
  })

  it('keeps renamed occurrences scoped to their own scenes and leaves the published spelling in the remaining scene', () => {
    const rows = mergeVideoAssetCatalog([card], [onCanvas('a', '厂房', [real('first', '林岚-进厂')]), onCanvas('b', '机坪', [real('second', '林岚-撤离')])])
    expect(rows.map(r => [r.id, r.name, r.canvasIds, r.sceneIds])).toEqual([
      [card.id, '林岚-进厂', ['a'], ['厂房', '03']], [card.id, '林岚-撤离', ['b'], ['机坪', '04']], [card.id, card.name, ['c'], ['05']],
    ])
    expect(rows[0].aliases).toEqual(expect.arrayContaining(['林岚', card.name, '林岚-旧标题', '岚姐']))
    expect(rows[0].aliases).not.toContain('林岚-撤离')
  })

  it('inherits remaining card usages on an independent asset canvas while binding its actual title, canvas and node', () => {
    const canvases = [onCanvas('library', '资产库/人物', [real('shared', '林岚常服')]),
      onCanvas('a', '1-3', [real('local', '林岚雨衣')]), onCanvas('b', '1-4', [])]
    const rows = mergeVideoAssetCatalog([card], canvases)
    const prompt = '[素材引用]\n@林岚 林岚；'
    expect(rows.map(row => row.name)).toEqual(['林岚常服', '林岚雨衣'])
    expect(rows[0]).toMatchObject({ nodeId: 'shared', canvasIds: ['library'], sceneIds: ['资产库/人物', '04', '05', '1-4'] })
    expect(resolveVideoAssetPrompt({ prompt }, rows, '1-4', 'b')).toMatchObject({
      prompt: '[素材引用]\n@林岚常服 林岚常服；', meta: { videoAssetBindings: [{ id: card.id, name: '林岚常服', canvasId: 'library', nodeId: 'shared' }] },
    })
    expect(resolveVideoAssetPrompt({ prompt }, rows, '1-3', 'a').prompt).toContain('@林岚雨衣')
    const two = mergeVideoAssetCatalog([card], [...canvases, onCanvas('other', '人物资产', [real('double', '林岚外套')])])
    expect(() => resolveVideoAssetPrompt({ prompt }, two, '1-4', 'b')).toThrow('对应多个资产')
    expect(resolveVideoAssetPrompt({ prompt }, two, '1-3', 'a').prompt).toContain('@林岚雨衣')
  })

  it('includes canvas-only assets and voices, ignores video shots, mirror duplicates and proxy nodes', () => {
    const rows = mergeVideoAssetCatalog([], [onCanvas('b', '机坪', [
      node('kit', 'image', '医药箱', { categoryId: 'prop' }),
      node('mirror', 'image', '医药箱', { categoryId: 'prop', meta: { classificationMirrorOf: 'kit' } }),
      node('voice', 'audio', '岚姐配音', { result: { ...image('file:///voice.wav'), type: 'audio' } }),
      node('shot', 'video', '林岚', { categoryId: 'cast', meta: { visualTag: 'character' } }),
      node('proxy', 'image', '旧的临时副本', { categoryId: 'cast', meta: { projectReferenceProxy: true } }),
    ])])
    expect(rows.map(r => [r.nodeId, r.name, r.category])).toEqual([['kit', '医药箱', 'prop'], ['voice', '岚姐配音', 'audio']])
    expect(rows[0].id).not.toBe(rows[1].id)
    expect(rows[1].imageUrl).toBe('file:///voice.wav')
  })

  it('connects an old imported image by its unique selected file, never guesses a card from a shared file or reused title', () => {
    const legacy = node('imported', 'image', '雨衣改名', { result: image(card.imageUrl!) })
    const canvas = onCanvas('a', '厂房', [legacy])
    expect(mergeVideoAssetCatalog([card], [canvas])[0]).toMatchObject({ id: card.id, name: '雨衣改名', category: 'character' })
    const second = { ...card, id: 'second', name: '替身' }
    expect(mergeVideoAssetCatalog([card, second], [canvas])[0].id).not.toBe(card.id)
    expect(mergeVideoAssetCatalog([card], [onCanvas('a', '厂房', [node('other', 'character', card.name)])])[0].id).not.toBe(card.id)
  })

  it('reads current unsaved titles, paginates after filtering by scene and never serves another project', () => {
    const canvases = [
      { id: 'a', name: '1-03', nodes: [real('first', '过期')] },
      { id: 'b', name: '1-04', nodes: [real('second', '另一场定妆')] },
    ]
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: 'a',
      canvases: canvases.map(({ nodes, ...entry }) => ({ ...entry, snapshot: { nodes, edges: [] }, createdAt: 0, updatedAt: 0 })) })
    useGenerationCanvasStore.setState({ isReady: true, nodes: [real('first', '雨衣改名'), node('voice', 'audio', '雨声')] })
    const args = { projectId: 'p', expectedCanvasId: 'b', assets: [card], scene: '1-3', offset: 0, limit: 1 }
    expect(readCanvasVideoAssetCatalog(args)).toMatchObject({ assets: [{ name: '雨衣改名' }], nextOffset: 1 })
    expect(readCanvasVideoAssetCatalog({ ...args, offset: 1 })).toMatchObject({ assets: [{ name: '雨声' }], nextOffset: null })
    expect(readCanvasVideoAssetCatalog({ ...args, scene: '03', offset: 1 })).toMatchObject({ assets: [{ name: '雨声' }], nextOffset: null })
    expect(readCanvasVideoAssetCatalog({ ...args, scene: '04' }).assets.map(asset => asset.name)).toEqual(['另一场定妆'])
    expect(readCanvasVideoAssetCatalog({ ...args, scene: 'b' }).assets.map(asset => asset.name)).toEqual(['另一场定妆'])
    expect(() => readCanvasVideoAssetCatalog({ ...args, projectId: 'other' })).toThrow('已切换')
    expect(() => readCanvasVideoAssetCatalog({ ...args, expectedCanvasId: 'missing' })).toThrow('已切换')
  })

  it('keeps an attached older image in its scene while a new plain-name reference resolves to the working image', () => {
    const old = { ...card, id: card.id + ':image:old', sourceAssetId: card.id, name: card.name + '-1', aliases: [], imageUrl: 'project://old.png' }
    const linked = node('old-node', 'asset', card.name, {
      result: image(old.imageUrl), meta: { dramaAssetId: card.id, dramaDisplayName: card.name, referenceTag: '@' + card.name },
    })
    const entries = mergeVideoAssetCatalog([card, old], [onCanvas('a', '1-3', [linked])])
    const { meta } = resolveVideoAssetPrompt({ prompt: '[素材引用]\n@' + card.name + '；@' + old.name + '；' }, entries, '1-3', 'a')
    expect(meta.videoAssetBindings?.map(b => [b.name, b.id])).toEqual([[card.name, card.id], [old.name, old.id]])
    expect(entries.find(row => row.id === card.id)?.imageUrl).toBe(card.imageUrl)
    expect(entries.find(row => row.id === old.id)).toMatchObject({ nodeId: 'old-node', imageUrl: old.imageUrl })
    expect(linked.result?.url).toBe(old.imageUrl)
  })

  it('retains a shot’s specific version binding after that candidate gets the official name', () => {
    const pinned = card.id + ':image:first'
    const original = card.name + '-2'
    const rows = [{ ...card, imageVersionId: pinned }, { ...card, id: 'other', name: original }]
    const { prompt, meta } = resolveVideoAssetPrompt({ prompt: '[素材引用]\n@' + original + '；',
      bindings: [{ id: pinned, name: original, tag: original }] }, rows, '03', 'a')
    expect(prompt).toContain('@' + card.name + '；')
    expect(meta.videoAssetBindings).toMatchObject([{ id: pinned, name: card.name, tag: original }])
  })
})
