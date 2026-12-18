import { describe, expect, it } from 'vitest'
import { addManualAsset } from '../../../electron/shared/drama/sceneSupplements'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import type { LibraryDocument } from './librarySession'
import { attachSceneFinalReferences } from './sceneProductionFinalAttach'
import { crewSceneUnitNumber, makeShotDirectory, orderedSceneProductionNodes, sceneFinalReferenceChoices, sceneProductionLists,
  sceneShotReferences } from './sceneProductionShotModel'

function shot(id: string, y = 0): GenerationCanvasNode {
  return { id, title: id, kind: 'video', position: { x: 0, y }, prompt: '@红门 @圆钟',
    meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } }
}

const image = (name: string) => ({ name, projectId: 'p', mediaKey: name, url: 'oxlyc-local://asset/p/' + name + '.png' })
function book(): LibraryDocument {
  const names = ['红门', '圆钟', '台灯']
  return { version: 1, layout: {}, sceneCanvases: { '1': 'target' }, library: {
    version: 1, title: '钟楼', scenes: [{ id: '1', name: '钟楼', fragments: [] }],
    assets: names.map(name => ({ name, id: name, category: 'scene', sourceName: name, canonicalName: name,
      prompt: '', sourcePrompt: '', scope: '', isLead: false, archived: false, states: [], subject: '', subjectId: '',
      variant: '', dependencies: [], usages: [{ sceneId: '1', sceneName: '', roleKey: '', roleName: '', fragment: '', fit: '', state: '' }] })),
  }, generation: Object.fromEntries(names.map(name => [name, { status: 'ready', selected: image(name), history: [image(name)] }])) }
}
const entry = (id: string, nodes: GenerationCanvasNode[]) =>
  ({ id, name: id, createdAt: 0, updatedAt: 0, snapshot: { nodes, edges: [], groups: [] } })
function prepare(node: GenerationCanvasNode, doc = book(), extra: GenerationCanvasNode[] = []) {
  const target = entry('target', [node, ...extra])
  const directory = makeShotDirectory(doc, 'p')
  const model = sceneShotReferences(node, target.snapshot.nodes, [], target, [target], '1', directory)
  return { target, directory, model, choices: sceneFinalReferenceChoices(node, model, directory.cards, '1') }
}

describe('按场制作视图与审片顺序分开', () => {
  it('分组内按交付的段号排列，无编号的视频仍可选，原图和导出顺序不变', () => {
    const segment = (number: number, y: number, run = 'A') => ({ ...shot(run + number, y),
      meta: { crewItemId: 'unit:unit-' + number, crewKey: 'same', crewRunId: run } })
    const other = { ...shot('第 9 段', 5), shotIndex: 1 }
    const nodes = [segment(10, 1), segment(4, 2), segment(2, 3), segment(1, 4, 'B'), other, { ...shot('图'), kind: 'image' as const, shotIndex: 2 }]
    const order = () => orderedSceneProductionNodes(nodes).map(row => row.id)
    const original = order()
    const { videos, images } = sceneProductionLists(nodes)
    expect(videos.map(row => row.id)).toEqual(['A2', 'A4', 'A10', 'B1', '第 9 段'])
    expect(images.map(row => row.id)).toEqual(['图'])
    expect(order()).toEqual(original)
    expect(crewSceneUnitNumber(other)).toBeUndefined()
    expect(crewSceneUnitNumber({ ...other, meta: { crewItemId: 'unit:unit-3' } })).toBeUndefined()
    expect(crewSceneUnitNumber({ ...other, meta: { crewItemId: 'unit:unit-3', crewKey: 'C', crewSuperseded: true } })).toBeUndefined()
  })
})

describe('一次接入唯一、可信的本场定稿图', () => {
  it('只接入提示词所需的定稿，撤销一次还原全部引用和提示词', () => {
    const node = shot('take')
    const doc = book()
    const { target, choices } = prepare(node, doc)
    expect(choices.map(c => c.url)).toEqual([image('红门').url, image('圆钟').url])
    const home = entry('other', [shot('otherShot')])
    const state = useGenerationCanvasStore.getState
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: home.id, canvases: [home, target] })
    state().restoreSnapshot(home.snapshot)
    const request = { projectId: 'p', canvasId: target.id, nodeId: node.id, sceneId: '1', choices }
    const changed = book()
    changed.generation.红门.selected = image('新定稿')
    expect(() => attachSceneFinalReferences(request, changed)).toThrow('已变化')
    expect(() => attachSceneFinalReferences({ ...request, choices: [choices[0], choices[0]] }, doc)).toThrow('已变化')
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(home.id)
    expect(attachSceneFinalReferences(request, doc)).toContain('已接入 2 张')
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(target.id)
    expect(state().edges).toHaveLength(2)
    expect(state().nodes.find(item => item.id === node.id)?.prompt).toContain('@[asset:')
    expect(() => attachSceneFinalReferences(request, doc)).toThrow('已变化')
    state().undo()
    expect(state().edges).toEqual([])
    expect(state().nodes.find(item => item.id === node.id)?.prompt).toBe(node.prompt)
  })

  it('候选图、跨场、同名歧义及手动指定的引用均不代选', () => {
    const node = shot('take')
    const doc = book()
    delete doc.generation.红门.selected
    doc.library.assets[1].usages[0].sceneId = '2'
    expect(prepare(node, doc).choices).toEqual([])
    const duplicate = book()
    duplicate.library.assets.push({ ...duplicate.library.assets[0], id: 'another' })
    expect(prepare(node, duplicate).choices.map(c => c.url)).toEqual([image('圆钟').url])
    const pinned = { ...node, meta: { ...node.meta, videoAssetBindings: [{ name: '红门', id: '红门', imageUrl: image('红门').url }] } }
    expect(prepare(pinned).choices.map(c => c.url)).toEqual([image('圆钟').url])
  })

  it('接入顺序跟随原文，不按素材名称的长短排列', () => {
    const doc = book()
    doc.library.assets[1].name = '墙上的圆钟'
    const { choices } = prepare({ ...shot('take'), prompt: '@红门 @墙上的圆钟' }, doc)
    expect(choices.map(c => c.url)).toEqual([image('红门').url, image('圆钟').url])
  })

  it('带旧空模板的镜头也可接入本场定稿，已手选或主动移除的除外', () => {
    const empty: GenerationCanvasNode = { id: 'local', kind: 'image', title: '红门', categoryId: 'scene',
      position: { x: 0, y: 0 }, status: 'idle', meta: { groupKey: 'board:scene:group', assetId: 'draft-red' } }
    const row = { id: 'draft-red', nodeId: empty.id, canvasId: 'target', name: empty.title, tag: empty.title }
    const node = shot('take')
    const check = (meta: Record<string, unknown>) => prepare({ ...node, prompt: '[素材引用]\n@红门 红门，打开；',
      meta: { ...node.meta, videoAssetBindings: [row], ...meta } }, book(), [empty]).choices
    expect(check({}).map(c => c.url)).toEqual([image('红门').url])
    expect(check({ videoAssetBindings: [{ ...row, referencePolicy: 'pinned' }] })).toEqual([])
    expect(check({ magicReferencePendingChoices: [{ name: row.name, mediaKind: 'image' }] })).toEqual([])
  })

  it('批量接入使用本场指定的状态，保留其他同名画布图的核对', () => {
    const node = { ...shot('take'), prompt: '@红门' }
    const doc = book()
    const { library, assetId } = addManualAsset(doc.library, { category: 'scene', name: '红门（夜晚）',
      variant: '夜晚', lookKind: 'state', lookOfId: '红门' }, ['1'], '', [])
    doc.library = library
    const selected = image('夜晚')
    doc.generation[assetId] = { status: 'ready', selected, history: [selected] }
    const original: GenerationCanvasNode = { ...shot('original'), kind: 'asset', title: '红门', meta: { dramaAssetId: '红门' },
      result: { id: 'origin', type: 'image', url: image('红门').url, createdAt: 1 } }
    expect(prepare(node, doc, [original]).choices.map(choice => choice.url)).toEqual([selected.url])
    const other = { ...original, id: 'independent', meta: {}, result: { ...original.result!, url: image('手选图片').url } }
    expect(prepare(node, doc, [original, other]).choices).toEqual([])
  })

  it('同名画布图必须先确认内容一致，已接入同图不再接入', () => {
    const node = { ...shot('take'), prompt: '@红门' }
    const local: GenerationCanvasNode = { ...shot('local'), kind: 'asset', title: '红门',
      result: { id: 'image', type: 'image', url: image('local').url, createdAt: 1 } }
    const { choices, model, directory } = prepare(node, book(), [local])
    expect(choices).toEqual([])
    const same = () => true
    expect(sceneFinalReferenceChoices(node, model, directory.cards, '1', same).map(c => c.url)).toEqual([image('红门').url])
    const occupied = { ...model, refs: [{ slot: '参考图', source: local, url: image('local').url, status: 'resolved' }] }
    expect(sceneFinalReferenceChoices(node, occupied, directory.cards, '1', same)).toEqual([])
  })

  it('锁定、运行中、已有成片或当前模式无参考图槽时不提供批量接入', () => {
    const node = shot('take')
    for (const change of [{ locked: true }, { status: 'queued' }, { status: 'running' }, { status: 'recoverable' },
      { result: { id: 'result', type: 'video', url: 'https://example.com/result.mp4', createdAt: 1 } }] as const) {
      expect(prepare({ ...node, ...change }).choices).toEqual([])
    }
    const plain = prepare({ ...node, meta: {} })
    expect(plain.model.supportsImageReferences).toBe(false)
    expect(plain.choices).toEqual([])
    const { model, directory } = prepare(node)
    expect(sceneFinalReferenceChoices(node, { ...model, imageReferenceCapacity: 1 }, directory.cards, '1')).toEqual([])
  })
})
