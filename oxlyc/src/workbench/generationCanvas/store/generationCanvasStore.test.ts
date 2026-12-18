import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from './generationCanvasStore'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import type { GenerationCanvasNode, GenerationNodeResult, NodeGroup } from '../model/generationCanvasTypes'

function node(id: string, categoryId: GenerationCanvasNode['categoryId'], groupId?: string): GenerationCanvasNode {
  return {
    id,
    kind: 'image',
    title: id,
    position: { x: 10, y: 20 },
    prompt: `${id} prompt`,
    categoryId,
    ...(groupId ? { groupId } : {}),
  }
}

function group(id: string, categoryId: NodeGroup['categoryId'], nodeIds: string[] = []): NodeGroup {
  return {
    id,
    name: id,
    categoryId,
    nodeIds,
    createdAt: 1,
    updatedAt: 1,
  }
}

function imageResult(id: string, url: string): GenerationNodeResult {
  return { id, type: 'image', url, createdAt: 1 }
}

describe('connectToNode — 手动图片→图片与自动模式', () => {
  function archImageNode(id: string, modeId: string): GenerationCanvasNode {
    return { id, kind: 'image', title: id, position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots', meta: { archetype: { id: 'nano-banana', modeId } } }
  }

  it('从右侧输出连入空图片节点并自动进入改图', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [node('src', 'shots'), archImageNode('dst', 't2i')],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    useGenerationCanvasStore.getState().startConnection('src')
    const verdict = useGenerationCanvasStore.getState().connectToNode('dst')
    expect(verdict).toEqual({ ok: true })

    const state = useGenerationCanvasStore.getState()
    expect(state.edges).toHaveLength(1)
    const dst = state.nodes.find((n) => n.id === 'dst')
    expect((dst?.meta?.archetype as { modeId?: string } | undefined)?.modeId).toBe('edit')
    expect(state.pendingConnectionSourceId).toBe('')
    useGenerationCanvasStore.getState().deleteNode('src')
    expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === 'dst')?.meta?.archetype).toMatchObject({ modeId: 't2i' })
  })

  it('目标已有参考时仍支持手动图→图', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [node('src', 'shots'), archImageNode('dst', 'edit')],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    useGenerationCanvasStore.getState().startConnection('src')
    const verdict = useGenerationCanvasStore.getState().connectToNode('dst')
    expect(verdict).toEqual({ ok: true })
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
    const dst = useGenerationCanvasStore.getState().nodes.find((n) => n.id === 'dst')
    expect((dst?.meta?.archetype as { modeId?: string } | undefined)?.modeId).toBe('edit')
  })

  it('从目标左侧反向拖动时保持正确方向并切换改图', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [node('src', 'shots'), archImageNode('dst', 't2i')],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    useGenerationCanvasStore.getState().startConnection('dst', 'left')
    const verdict = useGenerationCanvasStore.getState().connectToNode('src')
    expect(verdict).toEqual({ ok: true })

    const state = useGenerationCanvasStore.getState()
    expect(state.edges).toHaveLength(1)
    const dst = state.nodes.find((n) => n.id === 'dst')
    expect((dst?.meta?.archetype as { modeId?: string } | undefined)?.modeId).toBe('edit')
  })
})

describe('边命令的唯一身份', () => {
  it('同两点多语义边改标签时只改命中的那一条', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [node('src', 'shots'), node('dst', 'shots')],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    const state = useGenerationCanvasStore.getState()
    state.connectNodes('src', 'dst', 'first_frame')
    state.connectNodes('src', 'dst', 'last_frame')
    const [first, last] = useGenerationCanvasStore.getState().edges
    expect(first?.id).not.toBe(last?.id)

    useGenerationCanvasStore.getState().updateEdgeMode(last!.id, 'style_ref')

    expect(useGenerationCanvasStore.getState().edges.map((edge) => edge.mode)).toEqual(['first_frame', 'style_ref'])
  })

  it('改为风格参考时保留用户选择的纯文生视频模式', () => {
    const source = { ...node('src', 'shots'), result: imageResult('result', 'style.png') }
    const target: GenerationCanvasNode = {
      id: 'video', kind: 'video', title: 'video', position: { x: 0, y: 0 },
      meta: { modelKey: 'bytedance/seedance-2', archetype: { id: 'seedance-2', modeId: 't2v' } },
    }
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [source, target],
      edges: [{ id: 'edge', source: 'src', target: 'video', mode: 'reference' }],
      selectedNodeIds: [],
      groups: [],
    })

    useGenerationCanvasStore.getState().updateEdgeMode('edge', 'style_ref')

    const updated = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'video')
    expect((updated?.meta?.archetype as { modeId?: string }).modeId).toBe('t2v')
  })
})

describe('generationCanvasStore snapshot normalization', () => {
  it('keeps the category when creating a node', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    const created = useGenerationCanvasStore.getState().addNode({
      kind: 'image',
      position: { x: 123, y: 456 },
      categoryId: 'scene',
    })

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === created.id)
    expect(created.categoryId).toBe('scene')
    expect(stateNode?.categoryId).toBe('scene')
    expect(stateNode?.position).toEqual({ x: 123, y: 456 })
  })

  it('keeps scene3d trajectory data in node meta across restore/read snapshot', () => {
    const scene3dState = {
      objects: [],
      cameras: [],
      trajectories: [
        {
          id: 'trajectory-1',
          name: '轨迹1',
          points: [
            { id: 'point-1', position: [0, 0, 0] },
            { id: 'point-2', position: [2, 0, 1] },
          ],
          curveControls: [{ segmentStartPointId: 'point-1', position: [1, 0, 1] }],
          tension: 0.5,
          closed: false,
          color: '#ef4444',
        },
      ],
      trajectoryBindings: [
        {
          id: 'binding-1',
          trajectoryId: 'trajectory-1',
          objects: [{ objectId: 'camera-1', offsetRatio: 0 }],
          startTime: 0,
          endTime: 3,
          direction: 'forward',
        },
      ],
      trajectoryGroups: [{ id: 'group-1', name: '组1', trajectoryIds: ['trajectory-1'] }],
      sceneTimeline: { totalDuration: 3 },
      environment: { preset: 'city', showGrid: true, showAxes: true, showSky: false, darkMode: false, backgroundColor: '#f6f3ee' },
      editorCamera: { position: [-5, 3, 6], target: [0, 1, 0], rotation: [0, 0, 0], mode: 'edit' },
    }

    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        {
          id: 'scene3d-1',
          kind: 'scene3d',
          title: '3D 场景',
          position: { x: 10, y: 20 },
          meta: { scene3dState },
        },
      ],
      edges: [],
      selectedNodeIds: ['scene3d-1'],
      groups: [],
    })

    const snapshot = useGenerationCanvasStore.getState().readSnapshot()
    expect(snapshot.nodes[0]?.meta?.scene3dState).toEqual(scene3dState)
  })

  it('drops removed semantic scene nodes from legacy snapshots', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('image-1', 'shots'),
        {
          id: 'semantic-1',
          kind: 'semanticScene',
          title: '语义场景',
          position: { x: 30, y: 40 },
        },
      ],
      edges: [
        { id: 'edge-image-semantic', source: 'image-1', target: 'semantic-1' },
      ],
      selectedNodeIds: ['semantic-1', 'image-1'],
      groups: [group('shots-group', 'shots', ['image-1', 'semantic-1'])],
    })

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.map((candidate) => candidate.id)).toEqual(['image-1'])
    expect(state.edges).toEqual([])
    // S5-b-0(session 摘除):重开项目不再恢复选区——选区是会话态不进项目文件
    expect(state.selectedNodeIds).toEqual([])
    expect(state.groups.find((candidate) => candidate.id === 'shots-group')?.nodeIds).toEqual(['image-1'])
  })
})

describe('generationCanvasStore sidebar grouping actions', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('shot-1', 'shots'),
        node('cast-1', 'cast', 'cast-group'),
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [
        group('cast-group', 'cast', ['cast-1']),
        group('cast-group-2', 'cast', []),
        group('shots-group', 'shots', []),
      ],
    })
  })

  it('copies a node into another category as an independent derived node', () => {
    const copied = useGenerationCanvasStore.getState().copyNodeToCategory('cast-1', 'shots')

    expect(copied).toBeTruthy()
    expect(copied?.id).not.toBe('cast-1')
    expect(copied?.categoryId).toBe('shots')
    expect(copied?.groupId).toBeUndefined()
    expect(copied?.derivedFrom).toBe('cast-1')

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.categoryId).toBe('cast')
    expect(state.nodes.some((candidate) => candidate.id === copied?.id)).toBe(true)
  })

  it('moves same-category nodes into groups and removes them from prior groups', () => {
    useGenerationCanvasStore.getState().moveNodeToGroup('cast-1', 'cast-group-2')

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.categoryId).toBe('cast')
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.groupId).toBe('cast-group-2')
    expect(state.groups.find((candidate) => candidate.id === 'cast-group')?.nodeIds).toEqual([])
    expect(state.groups.find((candidate) => candidate.id === 'cast-group-2')?.nodeIds).toEqual(['cast-1'])
  })

  it('does not move an existing node into a group from another category', () => {
    useGenerationCanvasStore.getState().moveNodeToGroup('shot-1', 'cast-group-2')

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'shot-1')?.categoryId).toBe('shots')
    expect(state.nodes.find((candidate) => candidate.id === 'shot-1')?.groupId).toBeUndefined()
    expect(state.groups.find((candidate) => candidate.id === 'cast-group-2')?.nodeIds).toEqual([])
  })

  it('can copy a cross-category node and then place the copy in the target group', () => {
    const copied = useGenerationCanvasStore.getState().copyNodeToCategory('cast-1', 'shots')
    expect(copied).toBeTruthy()

    useGenerationCanvasStore.getState().moveNodeToGroup(copied?.id || '', 'shots-group')

    const state = useGenerationCanvasStore.getState()
    const source = state.nodes.find((candidate) => candidate.id === 'cast-1')
    const targetCopy = state.nodes.find((candidate) => candidate.id === copied?.id)
    expect(source?.categoryId).toBe('cast')
    expect(source?.groupId).toBe('cast-group')
    expect(targetCopy?.categoryId).toBe('shots')
    expect(targetCopy?.groupId).toBe('shots-group')
    expect(targetCopy?.derivedFrom).toBe('cast-1')
    expect(state.groups.find((candidate) => candidate.id === 'shots-group')?.nodeIds).toEqual([copied?.id])
  })

  it('removes a node from its group without changing its category', () => {
    useGenerationCanvasStore.getState().removeNodeFromGroup('cast-1')

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.categoryId).toBe('cast')
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.groupId).toBeUndefined()
    expect(state.groups.find((candidate) => candidate.id === 'cast-group')?.nodeIds).toEqual([])
  })

  it('creates and edits sidebar groups', () => {
    const created = useGenerationCanvasStore.getState().createGroup('shots', 'Board A')
    expect(created).toBeTruthy()

    useGenerationCanvasStore.getState().renameGroup(created?.id || '', 'Board B')
    useGenerationCanvasStore.getState().setGroupColor(created?.id || '', '#ffcc00')
    useGenerationCanvasStore.getState().setGroupCollapsed(created?.id || '', true)

    const groupState = useGenerationCanvasStore.getState().groups.find((candidate) => candidate.id === created?.id)
    expect(groupState?.categoryId).toBe('shots')
    expect(groupState?.name).toBe('Board B')
    expect(groupState?.color).toBe('#ffcc00')
    expect(groupState?.collapsed).toBe(true)
  })

  it('ungroups without deleting member nodes', () => {
    useGenerationCanvasStore.getState().ungroup('cast-group')

    const state = useGenerationCanvasStore.getState()
    expect(state.groups.some((candidate) => candidate.id === 'cast-group')).toBe(false)
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.groupId).toBeUndefined()
    expect(state.nodes.some((candidate) => candidate.id === 'cast-1')).toBe(true)
  })

  it('deletes a group with its member nodes when requested', () => {
    useGenerationCanvasStore.getState().deleteGroup('cast-group', true)

    const state = useGenerationCanvasStore.getState()
    expect(state.groups.some((candidate) => candidate.id === 'cast-group')).toBe(false)
    expect(state.nodes.some((candidate) => candidate.id === 'cast-1')).toBe(false)
  })

  it('deletes a single node and removes it from group membership', () => {
    useGenerationCanvasStore.getState().deleteNode('cast-1')

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.some((candidate) => candidate.id === 'cast-1')).toBe(false)
    expect(state.groups.find((candidate) => candidate.id === 'cast-group')?.nodeIds).toEqual([])
  })

  it('duplicates for regeneration as a derived node in the same category and group', () => {
    const duplicated = useGenerationCanvasStore.getState().duplicateNodeForRegeneration('cast-1')
    expect(duplicated).toBeTruthy()

    const state = useGenerationCanvasStore.getState()
    const duplicateState = state.nodes.find((candidate) => candidate.id === duplicated?.id)
    expect(duplicateState?.categoryId).toBe('cast')
    expect(duplicateState?.groupId).toBe('cast-group')
    expect(duplicateState?.derivedFrom).toBe('cast-1')
    expect(state.groups.find((candidate) => candidate.id === 'cast-group')?.nodeIds).toContain(duplicated?.id)
  })

  it('automatically tags new images from category canvases while leaving videos type-only', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    const castImage = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'cast' })
    const sceneImage = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'scene' })
    const propImage = useGenerationCanvasStore.getState().addNode({ kind: 'image', categoryId: 'prop' })
    const castVideo = useGenerationCanvasStore.getState().addNode({ kind: 'video', categoryId: 'cast' })

    expect(castImage.meta).toMatchObject({ visualTag: 'character', visualTagSource: 'category-default' })
    expect(sceneImage.meta).toMatchObject({ visualTag: 'scene', visualTagSource: 'category-default' })
    expect(propImage.meta).toMatchObject({ visualTag: 'prop', visualTagSource: 'category-default' })
    expect(castVideo.meta?.visualTag).toBeUndefined()
  })

  it('tags uploaded image assets after their real media type is known, but not uploaded videos', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    const imageAsset = useGenerationCanvasStore.getState().addNode({ kind: 'asset', categoryId: 'cast' })
    const videoAsset = useGenerationCanvasStore.getState().addNode({ kind: 'asset', categoryId: 'prop' })
    useGenerationCanvasStore.getState().updateNode(imageAsset.id, { result: imageResult('image-result', 'file:///role.png') })
    useGenerationCanvasStore.getState().updateNode(videoAsset.id, {
      result: { id: 'video-result', type: 'video', url: 'file:///prop.mp4', createdAt: 1 },
    })

    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === imageAsset.id)?.meta)
      .toMatchObject({ visualTag: 'character', visualTagSource: 'category-default' })
    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === videoAsset.id)?.meta?.visualTag)
      .toBeUndefined()
  })

  it('applies the category default when an image generation result completes', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [], edges: [], selectedNodeIds: [], groups: [] })
    const pendingAsset = useGenerationCanvasStore.getState().addNode({ kind: 'asset', categoryId: 'prop' })
    useGenerationCanvasStore.getState().addNodeResult(pendingAsset.id, imageResult('generated-prop', 'file:///generated-prop.png'))

    expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === pendingAsset.id)?.meta)
      .toMatchObject({ visualTag: 'prop', visualTagSource: 'category-default' })
  })

  it('keeps the storyboard node and creates one category mirror that shares its media result', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{ ...node('image-a', 'shots', 'shots-group'), result: imageResult('result-a', 'file:///image-a.png') }, node('image-b', 'shots')],
      edges: [{ id: 'edge-a-b', source: 'image-a', target: 'image-b' }],
      selectedNodeIds: ['image-a'],
      groups: [group('shots-group', 'shots', ['image-a'])],
    })
    useGenerationCanvasStore.getState().selectNodes(['image-a'])

    const mirrorIds = useGenerationCanvasStore.getState().applyVisualTagWithCategoryMirrors(['image-a'], 'character', 'cast')

    const state = useGenerationCanvasStore.getState()
    expect(mirrorIds).toHaveLength(1)
    expect(state.nodes.find((candidate) => candidate.id === 'image-a')).toMatchObject({
      categoryId: 'shots',
      groupId: 'shots-group',
      meta: { visualTag: 'character' },
    })
    expect(state.nodes.find((candidate) => candidate.id === mirrorIds[0])).toMatchObject({
      categoryId: 'cast',
      title: 'image-a',
      result: imageResult('result-a', 'file:///image-a.png'),
      meta: { visualTag: 'character', classificationMirrorOf: 'image-a' },
    })
    expect(state.edges).toEqual([{ id: 'edge-a-b', source: 'image-a', target: 'image-b' }])
    expect(state.selectedNodeIds).toEqual(['image-a'])
  })

  it('does not duplicate an existing category mirror and deleting the storyboard node leaves it intact', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{ ...node('image-a', 'shots'), result: imageResult('result-a', 'file:///image-a.png') }],
      edges: [],
      selectedNodeIds: ['image-a'],
      groups: [],
    })

    const [mirrorId] = useGenerationCanvasStore.getState().applyVisualTagWithCategoryMirrors(['image-a'], 'character', 'cast')
    const second = useGenerationCanvasStore.getState().applyVisualTagWithCategoryMirrors(['image-a'], 'character', 'cast')
    expect(second).toEqual([mirrorId])
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)

    useGenerationCanvasStore.getState().deleteNode('image-a')
    const mirror = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === mirrorId)
    expect(mirror).toMatchObject({
      categoryId: 'cast',
      result: imageResult('result-a', 'file:///image-a.png'),
      meta: { classificationMirrorOf: 'image-a' },
    })
  })

  it('右键完整复制节点时保留结果，并克隆所有入边和出边', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('asset-a', 'shots'),
        node('asset-b', 'shots'),
        { ...node('target', 'shots', 'shot-group'), result: imageResult('result-1', 'file:///target.png') },
        node('downstream', 'shots'),
      ],
      edges: [
        { id: 'e1', source: 'asset-a', target: 'target', mode: 'character_ref', order: 0 },
        { id: 'e2', source: 'asset-b', target: 'target', mode: 'style_ref', order: 1 },
        { id: 'e3', source: 'target', target: 'downstream', mode: 'reference', order: 0 },
      ],
      selectedNodeIds: [],
      groups: [group('shot-group', 'shots', ['target'])],
    })

    const copied = useGenerationCanvasStore.getState().duplicateNodeWithConnections('target')
    expect(copied?.result).toEqual(imageResult('result-1', 'file:///target.png'))

    const state = useGenerationCanvasStore.getState()
    const adjacent = state.edges.filter((edge) => edge.source === copied?.id || edge.target === copied?.id)
    expect(adjacent.map(({ source, target, mode }) => ({ source, target, mode }))).toEqual([
      { source: 'asset-a', target: copied?.id, mode: 'character_ref' },
      { source: 'asset-b', target: copied?.id, mode: 'style_ref' },
      { source: copied?.id, target: 'downstream', mode: 'reference' },
    ])
    expect(state.groups.find((candidate) => candidate.id === 'shot-group')?.nodeIds).toContain(copied?.id)
    expect(state.selectedNodeIds).toEqual([copied?.id])
  })

  it('多选右键复制时保留组内连线与所有外部连线', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('outside-in', 'shots'),
        node('selected-a', 'shots'),
        node('selected-b', 'shots'),
        node('outside-out', 'shots'),
      ],
      edges: [
        { id: 'e1', source: 'outside-in', target: 'selected-a', mode: 'reference', order: 0 },
        { id: 'e2', source: 'selected-a', target: 'selected-b', mode: 'reference', order: 0 },
        { id: 'e3', source: 'selected-b', target: 'outside-out', mode: 'reference', order: 0 },
      ],
      selectedNodeIds: [],
      groups: [],
    })

    const copied = useGenerationCanvasStore.getState().duplicateNodesWithConnections(['selected-a', 'selected-b'])
    expect(copied).toHaveLength(2)
    const copiedA = copied.find((candidate) => candidate.derivedFrom === 'selected-a')
    const copiedB = copied.find((candidate) => candidate.derivedFrom === 'selected-b')
    expect(copiedA).toBeTruthy()
    expect(copiedB).toBeTruthy()

    const state = useGenerationCanvasStore.getState()
    expect(state.edges.map(({ source, target }) => ({ source, target }))).toEqual(expect.arrayContaining([
      { source: 'outside-in', target: copiedA?.id },
      { source: copiedA?.id, target: copiedB?.id },
      { source: copiedB?.id, target: 'outside-out' },
    ]))
    expect(state.selectedNodeIds).toEqual(copied.map((candidate) => candidate.id))
  })

  it('groups selected nodes in the active category and removes prior group membership', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('cast-1', 'cast', 'cast-group'),
        node('cast-2', 'cast'),
        node('shot-1', 'shots'),
      ],
      edges: [],
      selectedNodeIds: ['cast-1', 'cast-2', 'shot-1'],
      groups: [group('cast-group', 'cast', ['cast-1'])],
    })
    // S5-b-0:restoreSnapshot 不再恢复选区——按真实用户流显式选中再成组
    useGenerationCanvasStore.getState().selectNode('cast-1')
    useGenerationCanvasStore.getState().selectNode('cast-2', true)
    useGenerationCanvasStore.getState().selectNode('shot-1', true)

    const created = useGenerationCanvasStore.getState().groupSelectedNodes('cast')

    const state = useGenerationCanvasStore.getState()
    expect(created).toBeTruthy()
    expect(created?.nodeIds).toEqual(['cast-1', 'cast-2'])
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.groupId).toBe(created?.id)
    expect(state.nodes.find((candidate) => candidate.id === 'cast-2')?.groupId).toBe(created?.id)
    expect(state.nodes.find((candidate) => candidate.id === 'shot-1')?.groupId).toBeUndefined()
    expect(state.groups.find((candidate) => candidate.id === 'cast-group')?.nodeIds).toEqual([])
  })

  it('moves all nodes in a group together', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { ...node('cast-1', 'cast', 'cast-group'), position: { x: 10, y: 20 } },
        { ...node('cast-2', 'cast', 'cast-group'), position: { x: 40, y: 60 } },
        { ...node('shot-1', 'shots'), position: { x: 100, y: 120 } },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [group('cast-group', 'cast', ['cast-1', 'cast-2', 'shot-1'])],
    })

    useGenerationCanvasStore.getState().moveGroupNodes('cast-group', { x: 5, y: -10 })

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.position).toEqual({ x: 15, y: 10 })
    expect(state.nodes.find((candidate) => candidate.id === 'cast-2')?.position).toEqual({ x: 45, y: 50 })
    expect(state.nodes.find((candidate) => candidate.id === 'shot-1')?.position).toEqual({ x: 100, y: 120 })
  })

  it('can move a group without emitting drag preview events', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { ...node('cast-1', 'cast', 'cast-group'), position: { x: 10, y: 20 } },
        { ...node('cast-2', 'cast', 'cast-group'), position: { x: 40, y: 60 } },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [group('cast-group', 'cast', ['cast-1', 'cast-2'])],
    })

    const captured: CanvasShadowEvent[] = []
    setCanvasEventSinkForTests((events) => captured.push(...events))
    try {
      useGenerationCanvasStore.getState().moveGroupNodes('cast-group', { x: 5, y: -10 }, { persist: false, emit: false })
      expect(useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'cast-1')?.position).toEqual({ x: 15, y: 10 })
      expect(captured).toEqual([])

      useGenerationCanvasStore.getState().moveGroupNodes('cast-group', { x: 1, y: 0 }, { persist: false })
      expect(captured.some((event) => event.type === 'canvas.node.moved')).toBe(true)
    } finally {
      setCanvasEventSinkForTests(null)
    }
  })

  it('moves legacy shots nodes without explicit category when grouped', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { ...node('legacy-shot-1', undefined), position: { x: 10, y: 20 }, groupId: 'shots-group' },
        { ...node('legacy-shot-2', undefined), position: { x: 40, y: 60 }, groupId: 'shots-group' },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [group('shots-group', 'shots', ['legacy-shot-1', 'legacy-shot-2'])],
    })

    useGenerationCanvasStore.getState().moveGroupNodes('shots-group', { x: 5, y: 5 })

    const state = useGenerationCanvasStore.getState()
    expect(state.nodes.find((candidate) => candidate.id === 'legacy-shot-1')?.position).toEqual({ x: 15, y: 25 })
    expect(state.nodes.find((candidate) => candidate.id === 'legacy-shot-2')?.position).toEqual({ x: 45, y: 65 })
  })

  it('ungroups multiple groups as one undoable operation', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        node('cast-1', 'cast', 'cast-group'),
        node('cast-2', 'cast', 'cast-group-2'),
      ],
      edges: [],
      selectedNodeIds: ['cast-1', 'cast-2'],
      groups: [group('cast-group', 'cast', ['cast-1']), group('cast-group-2', 'cast', ['cast-2'])],
    })

    useGenerationCanvasStore.getState().ungroupGroups(['cast-group', 'cast-group-2'])
    let state = useGenerationCanvasStore.getState()
    expect(state.groups).toEqual([])
    expect(state.nodes.every((candidate) => !candidate.groupId)).toBe(true)

    useGenerationCanvasStore.getState().undo()
    state = useGenerationCanvasStore.getState()
    expect(state.groups.map((candidate) => candidate.id)).toEqual(['cast-group', 'cast-group-2'])
    expect(state.nodes.find((candidate) => candidate.id === 'cast-1')?.groupId).toBe('cast-group')
    expect(state.nodes.find((candidate) => candidate.id === 'cast-2')?.groupId).toBe('cast-group-2')
  })
})

describe('generationCanvasStore clipboard paste placement', () => {
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        { ...node('copy-a', 'shots'), position: { x: 100, y: 200 } },
        { ...node('copy-b', 'shots'), position: { x: 260, y: 240 } },
      ],
      edges: [{ id: 'edge-copy-a-copy-b', source: 'copy-a', target: 'copy-b' }],
      selectedNodeIds: [],
      groups: [],
    })
  })

  it('pastes copied nodes at the requested canvas position while preserving their relative layout', () => {
    const store = useGenerationCanvasStore.getState()
    store.selectNode('copy-a')
    store.selectNode('copy-b', true)
    store.copySelectedNodes()
    store.pasteNodes({ x: 500, y: 600 })

    const pasted = useGenerationCanvasStore.getState().nodes.filter((candidate) => candidate.id.includes('-copy-'))
    expect(pasted.map((candidate) => candidate.position)).toEqual([
      { x: 500, y: 600 },
      { x: 660, y: 640 },
    ])
    expect(useGenerationCanvasStore.getState().edges).toEqual([{ id: 'edge-copy-a-copy-b', source: 'copy-a', target: 'copy-b' }])
  })

  it('keeps a plain copy independent after the source is edited, removed and the document reopened', () => {
    const store = useGenerationCanvasStore.getState()
    const original = {
      ...node('hero', 'cast', 'cast-group'), locked: true,
      result: imageResult('chosen', 'oxlyc-local://asset/test/chosen.png'),
      history: [imageResult('old', 'oxlyc-local://asset/test/old.png')],
      references: ['input'], meta: { dramaFollowCardId: 'card', modelKey: 'fixture' },
    }
    store.restoreSnapshot({
      nodes: [node('input', 'cast'), original, { ...node('existing', 'shots'), shotIndex: 7 }],
      edges: [{ id: 'input-link', source: 'input', target: 'hero' }],
      groups: [group('cast-group', 'cast', ['hero'])],
    })
    store.selectNode('input')
    store.copySelectedNodes(['hero'])
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['input'])
    store.setNodeLocked('hero', false)
    store.updateNodePrompt('hero', 'edited after copying')
    store.pasteNodes({ x: 1800, y: 1400 }, 'shots')
    const [copyId] = useGenerationCanvasStore.getState().selectedNodeIds
    const readCopy = () => useGenerationCanvasStore.getState().nodes.find(n => n.id === copyId)!
    expect(readCopy()).toMatchObject({ categoryId: 'shots', shotIndex: 8, prompt: original.prompt,
      result: original.result, history: [], references: [], runs: [] })
    expect(readCopy().meta?.dramaFollowCardId).toBeUndefined()
    expect(readCopy().groupId).toBeUndefined()
    expect(readCopy().derivedFrom).toBeUndefined()
    expect(readCopy().locked).toBeFalsy()
    expect(useGenerationCanvasStore.getState().edges).toEqual([{ id: 'input-link', source: 'input', target: 'hero' }])
    store.deleteNode('hero')
    const saved = JSON.parse(JSON.stringify(store.readDocumentSnapshot()))
    store.restoreSnapshot(saved)
    expect(readCopy()).toMatchObject({ result: original.result, prompt: original.prompt, categoryId: 'shots' })
    expect(useGenerationCanvasStore.getState().edges).toEqual([])
    expect(useGenerationCanvasStore.getState().hasClipboard).toBe(false)
    store.pasteNodes(undefined, 'cast')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(3)
  })

  it('pastes the same batch into custom categories without links, then undoes and redoes it as one edit', () => {
    const store = useGenerationCanvasStore.getState()
    store.copySelectedNodes(['copy-a', 'copy-b'])
    store.pasteNodes({ x: 50, y: 80 }, 'custom-story')
    const first = store.readSnapshot()
    const pasted = first.nodes.slice(2)
    expect(pasted.map(n => n.categoryId)).toEqual(['custom-story', 'custom-story'])
    expect(pasted.every(n => n.shotIndex === undefined)).toBe(true)
    expect(first.edges).toHaveLength(1)
    expect(first.selectedNodeIds).toEqual(pasted.map(n => n.id))
    store.undo()
    expect(store.readSnapshot().nodes).toEqual(first.nodes.slice(0, 2))
    store.redo()
    expect(store.readSnapshot().nodes).toEqual(first.nodes)
    store.pasteNodes({ x: 50, y: 80 }, 'custom-story')
    const again = store.readSnapshot().nodes.slice(4)
    expect(again.map(n => n.title)).toEqual(pasted.map(n => n.title))
    expect(again[0].id).not.toBe(pasted[0].id)
    expect(again[0].position).not.toEqual(pasted[0].position)
    expect(again[1].position.x - again[0].position.x).toBe(160)
    expect(again[1].position.y - again[0].position.y).toBe(40)
    expect(store.readSnapshot().edges).toEqual(first.edges)
  })
})

describe('generationCanvasStore result history', () => {
  it.each(['scene', 'cast', 'prop'])('automatically separates a batch in %s and retains earlier history and selection', (categoryId) => {
    const previous = { ...imageResult('previous', 'https://cdn/previous.png'), createdAt: 1 }
    const batch = [0, 1, 2, 3].map((index) => ({ ...imageResult(`batch-${index}`, `https://cdn/${index}.png`), createdAt: 2 }))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{ ...node('image-1', categoryId), result: previous, history: [previous], meta: { ratio: '16:9' } }],
      edges: [], selectedNodeIds: ['image-1'], groups: [],
    })
    useGenerationCanvasStore.getState().selectNode('image-1')
    useGenerationCanvasStore.getState().addNodeResult('image-1', { ...batch[0], batchResults: batch.slice(1) })
    const state = useGenerationCanvasStore.getState()
    expect(state.nodes).toHaveLength(4)
    expect(state.nodes.map((entry) => entry.result?.id)).toEqual(batch.map((entry) => entry.id))
    expect(state.nodes.every((entry) => entry.categoryId === categoryId)).toBe(true)
    expect(state.nodes[0].history?.map((entry) => entry.id)).toEqual(['batch-0', 'previous'])
    expect(state.selectedNodeIds).toEqual(['image-1'])
    const positions = state.nodes.map((entry) => `${entry.position.x},${entry.position.y}`)
    expect(new Set(positions).size).toBe(4)
  })

  it('expands one multi-image task into a primary result and switchable history', () => {
    const primary = imageResult('batch-0', 'https://cdn/0.png')
    const batchResults = [1, 2, 3].map((index) => imageResult(`batch-${index}`, `https://cdn/${index}.png`))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{ ...node('image-1', 'shots'), status: 'running' }],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    useGenerationCanvasStore.getState().addNodeResult('image-1', { ...primary, batchResults })

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    expect(stateNode?.result?.id).toBe('batch-0')
    expect(stateNode?.result?.batchResults).toBeUndefined()
    expect(stateNode?.history?.map((entry) => entry.id)).toEqual(['batch-0', 'batch-1', 'batch-2', 'batch-3'])
  })

  it('keeps the previous main image when a new result is added', () => {
    const first = imageResult('r-old', 'https://cdn/old.png')
    const next = imageResult('r-new', 'https://cdn/new.png')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        {
          ...node('image-1', 'shots'),
          result: first,
          history: [],
          status: 'success',
        },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    useGenerationCanvasStore.getState().addNodeResult('image-1', next)

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    expect(stateNode?.result?.id).toBe('r-new')
    expect(stateNode?.history?.map((entry) => entry.id)).toEqual(['r-new', 'r-old'])
  })

  it('keeps all eight images from two four-image batches without a stack limit', () => {
    const batch = (prefix: string) => [0, 1, 2, 3].map((index) => imageResult(`${prefix}-${index}`, `https://cdn/${prefix}-${index}.png`))
    const first = batch('first')
    const second = batch('second')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{ ...node('image-1', 'shots'), status: 'running' }],
      edges: [], selectedNodeIds: [], groups: [],
    })

    useGenerationCanvasStore.getState().addNodeResult('image-1', { ...first[0], batchResults: first.slice(1) })
    useGenerationCanvasStore.getState().addNodeResult('image-1', { ...second[0], batchResults: second.slice(1) })

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    expect(stateNode?.history?.map((entry) => entry.id)).toEqual([
      'second-0', 'second-1', 'second-2', 'second-3',
      'first-0', 'first-1', 'first-2', 'first-3',
    ])
  })

  it('separates a four-image stack into four independently selectable nodes', () => {
    const results = [0, 1, 2, 3].map((index) => imageResult(`batch-${index}`, `https://cdn/${index}.png`))
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [{
        ...node('image-1', 'shots'),
        size: { width: 320, height: 180 },
        result: results[0],
        history: results,
        status: 'success',
      }],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    const nodeIds = useGenerationCanvasStore.getState().splitNodeImageResults('image-1')
    const state = useGenerationCanvasStore.getState()

    expect(nodeIds).toHaveLength(4)
    expect(state.nodes).toHaveLength(4)
    expect(state.selectedNodeIds).toEqual([])
    expect(state.nodes.map((candidate) => candidate.result?.id)).toEqual(results.map((result) => result.id))
    expect(state.nodes.every((candidate) => candidate.history?.length === 1)).toBe(true)
    expect(new Set(state.nodes.map((candidate) => `${candidate.position.x},${candidate.position.y}`)).size).toBe(4)
  })

  it('can switch the main image while keeping the previous one in history', () => {
    const first = imageResult('r-old', 'https://cdn/old.png')
    const next = imageResult('r-new', 'https://cdn/new.png')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        {
          ...node('image-1', 'shots'),
          result: next,
          history: [next, first],
          status: 'success',
        },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    useGenerationCanvasStore.getState().updateNode('image-1', {
      result: first,
      history: [first, next],
      status: 'success',
      error: undefined,
    })

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    expect(stateNode?.result?.id).toBe('r-old')
    expect(stateNode?.history?.map((entry) => entry.id)).toEqual(['r-old', 'r-new'])
  })

  it('can switch the main image using a fresh result object from history', () => {
    const first = imageResult('r-old', 'https://cdn/old.png')
    const next = imageResult('r-new', 'https://cdn/new.png')
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        {
          ...node('image-1', 'shots'),
          result: next,
          history: [next, first],
          status: 'success',
        },
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })

    const latest = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    const target = latest?.history?.find((entry) => entry.id === 'r-old')
    expect(target).toBeTruthy()

    useGenerationCanvasStore.getState().updateNode('image-1', {
      result: { ...target! },
      history: [{ ...target! }, next],
      status: 'success',
      error: undefined,
    })

    const stateNode = useGenerationCanvasStore.getState().nodes.find((candidate) => candidate.id === 'image-1')
    expect(stateNode?.result).not.toBe(target)
    expect(stateNode?.result?.id).toBe('r-old')
    expect(stateNode?.result?.url).toBe('https://cdn/old.png')
    expect(stateNode?.history?.map((entry) => entry.id)).toEqual(['r-old', 'r-new'])
  })
})

describe('selectNodesInRect (框选 AABB)', () => {
  // 节点默认 200x200（无 size 时回退 300x220，这里显式给 size 控制几何）
  function sized(id: string, categoryId: GenerationCanvasNode['categoryId'], x: number, y: number): GenerationCanvasNode {
    return { ...node(id, categoryId), position: { x, y }, size: { width: 100, height: 100 } }
  }
  beforeEach(() => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [
        sized('a', 'shots', 0, 0), // 0..100
        sized('b', 'shots', 300, 300), // 300..400
        sized('c', 'cast', 50, 50), // 50..150，但属于别的分类
      ],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
  })

  it('只选中与矩形相交且同分类的节点', () => {
    useGenerationCanvasStore.getState().selectNodesInRect({ x1: -20, y1: -20, x2: 120, y2: 120 }, 'shots')
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['a'])
  })

  it('框到分类外的节点不选（cast 不在 shots 框选里）', () => {
    useGenerationCanvasStore.getState().selectNodesInRect({ x1: 40, y1: 40, x2: 160, y2: 160 }, 'shots')
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['a'])
  })

  it('反向拖（x2<x1）归一化后仍正确相交', () => {
    useGenerationCanvasStore.getState().selectNodesInRect({ x1: 420, y1: 420, x2: 280, y2: 280 }, 'shots')
    expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(['b'])
  })

  it('additive 与现有选区并集', () => {
    useGenerationCanvasStore.getState().selectNode('b')
    useGenerationCanvasStore.getState().selectNodesInRect({ x1: -10, y1: -10, x2: 110, y2: 110 }, 'shots', true)
    expect([...useGenerationCanvasStore.getState().selectedNodeIds].sort()).toEqual(['a', 'b'])
  })
})

describe('updateNodes', () => {
  it('applies a bulk edit with one persist revision and one undo step', () => {
    useGenerationCanvasStore.getState().restoreSnapshot({
      nodes: [node('a', 'shots'), node('b', 'shots')],
      edges: [],
      selectedNodeIds: [],
      groups: [],
    })
    const beforeRevision = useGenerationCanvasStore.getState().persistRevision

    useGenerationCanvasStore.getState().updateNodes([
      { nodeId: 'a', patch: { meta: { modelKey: 'model-a' } } },
      { nodeId: 'b', patch: { meta: { modelKey: 'model-b' } } },
    ])

    let state = useGenerationCanvasStore.getState()
    expect(state.persistRevision).toBe(beforeRevision + 1)
    expect(state.nodes.map((candidate) => candidate.meta?.modelKey)).toEqual(['model-a', 'model-b'])

    state.undo()
    state = useGenerationCanvasStore.getState()
    expect(state.nodes.map((candidate) => candidate.meta?.modelKey)).toEqual([undefined, undefined])
  })
})
