import { describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import type { GenerationCanvasNode } from '../generationCanvas/model/generationCanvasTypes'
import { useProjectCanvasStore } from '../project/projectCanvasStore'
import { attachSceneShotVersion } from './sceneProductionAttach'
import type { LibraryDocument } from './librarySession'
import { makeShotDirectory, orderedSceneProductionNodes, sceneShotReferences, sceneShotVersionAlternatives, sceneShotOutput } from './sceneProductionShotModel'

const node = (id: string, index?: number): GenerationCanvasNode => ({ id, kind: 'video', title: id, shotIndex: index,
  position: { x: 0, y: 0 }, prompt: '@红门 @未登记', meta: { archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' } } })
const card = { id: 'door', name: '红门', category: 'scene' as const, sourceName: '红门', canonicalName: '红门', prompt: '', sourcePrompt: '',
  scope: '', isLead: false, archived: false, states: [], subject: '', subjectId: '', variant: '', dependencies: [],
  usages: [{ sceneId: '01', sceneName: '', roleKey: '', roleName: '', fragment: '', fit: '', state: '' }] }
const img = (id: string) => ({ mediaKey: id, name: id, projectId: 'p', url: 'oxlyc-local://asset/p/' + id + '.png' })
const doc: LibraryDocument = { version: 1, sceneCanvases: { '01': 'target' }, layout: {}, library: { version: 1, title: '测试',
  assets: [card, { ...card, id: 'x', name: '无关场景', sourceName: '无关场景', canonicalName: '无关场景' }], scenes: [{ id: '01', name: '', fragments: [] }] },
  generation: { door: { status: 'ready', selected: img('new'), history: [img('new'), img('old')] } } }
const entry = (id: string, nodes: GenerationCanvasNode[]) => ({ id, name: id, updatedAt: 0, createdAt: 0, snapshot: { nodes, edges: [], groups: [] } })

describe('场次制作按真实镜头和素材版本接入', () => {
  it('读取存储镜号，排除首帧节点和资产锚；状态不充当成品', () => {
    const rows = [node('A', 7), node('B', 2), { ...node('图'), meta: { storyboardKeyframe: true } },
      { ...node('素材'), meta: { referenceSheet: true } }, { ...node('副本'), meta: { classificationMirrorOf: 'A' } }]
    expect(orderedSceneProductionNodes(rows).map(x => x.id)).toEqual(['B', 'A'])
    expect(sceneShotOutput({ ...rows[0], status: 'success' })).toBe('暂无成品')
  })
  it('只处理镜头提及的素材；在非当前场次接入真实边、更换版本且可撤销', () => {
    const shot = node('S', 1)
    const home = entry('elsewhere', [node('Other')]), target = entry('target', [shot])
    const entries = [home, target]
    useProjectCanvasStore.setState({ projectId: 'p', activeCanvasId: home.id, canvases: entries })
    const graph = useGenerationCanvasStore.getState
    graph().restoreSnapshot(home.snapshot)
    const directory = makeShotDirectory(doc, 'p')
    const model = sceneShotReferences(shot, [shot], [], target, entries, '01', directory)
    expect(model.intents.map(intent => intent.name)).toEqual(['红门', '未登记'])
    const choice = model.intents[0]
    const request = { projectId: 'p', sceneId: '01', canvasId: target.id, nodeId: shot.id, candidateKey: choice.candidates[0].key }
    expect(() => attachSceneShotVersion({ ...request, sceneId: '02' }, doc)).toThrow('关联已变化')
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(home.id)
    attachSceneShotVersion({ ...request, intentKey: choice.key }, doc)
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(target.id)
    expect(graph().edges.filter(e => e.target === shot.id)).toHaveLength(1)
    const live = () => sceneShotReferences(graph().nodes.find(n => n.id === shot.id)!, graph().nodes, graph().edges, target, entries, '01', directory)
    expect(live().connected.has(img('new').url)).toBe(true)
    const alternatives = sceneShotVersionAlternatives(live(), directory.cards, img('new').url)
    expect(alternatives.map(c => c.url)).toEqual([img('old').url])
    attachSceneShotVersion({ ...request, candidateKey: alternatives[0].key, replaceUrl: img('new').url }, doc)
    expect([...live().connected]).toEqual([img('old').url])
    graph().undo()
    expect([...live().connected]).toEqual([img('new').url])
    graph().updateNode(shot.id, { locked: true })
    expect(() => attachSceneShotVersion(request, doc)).toThrow('镜头已锁定')
  })
  it('同名的两个可用文件保留待选择状态，未出图的多词角色保留完整名字', () => {
    const shot = { ...node('S'), prompt: '@红门 @ROBIN LANE：入场' }
    const unseen = { ...card, id: 'D', name: 'ROBIN LANE', sourceName: 'ROBIN LANE', canonicalName: 'ROBIN LANE' }
    const duplicate = { ...card, id: 'otherDoor' }
    const directory = makeShotDirectory({ ...doc, library: { ...doc.library, assets: [card, duplicate, unseen] },
      generation: { ...doc.generation, otherDoor: { status: 'ready', selected: img('other'), history: [] } } }, 'p')
    const base = entry('target', [shot])
    const model = sceneShotReferences(shot, [shot], [], base, [base], '01', directory)
    expect(model.intents.map(i => [i.name, i.candidates.length])).toEqual([['红门', 2], ['ROBIN LANE', 0]])
    expect(model.connected.size).toBe(0)
  })
})
