import { describe, expect, it } from 'vitest'
import { planCanvasLayout } from '../shared/canvasWorkflowLayout'

import {
  addAssetGroups,
  addNodes,
  connectNodes,
  deleteNodes,
  emptyCanvasSnapshot,
  normalizeSnapshot,
  readCanvas,
  setNodePrompt,
} from './canvasGraph'

describe('capabilityCore/canvasGraph', () => {
  it.each(['model3d', 'panorama'])('refuses to create a retired %s via the assistant', kind => {
    expect(() => addNodes(emptyCanvasSnapshot(), [{ kind }])).toThrow('未知画布节点类型')
  })

  it('numbers only new shots in creation order with or without an interactive category', () => {
    const original = { ...emptyCanvasSnapshot(), capabilityCanvasId: 'one', capabilityCategoryId: 'shots',
      nodes: [{ id: 'existing', title: 'A', kind: 'image', position: { x: 0, y: 0 }, shotIndex: 7 }] }
    const { nodes } = addNodes(original, [
      { kind: 'image', x: 500, y: 300 }, { kind: 'text' },
      { kind: 'image', meta: { referenceSheet: true } },
      { kind: 'image', meta: { storyboardKeyframe: true } },
      { kind: 'video', x: 0, y: 0 },
    ]).snapshot
    expect(nodes.map(n => n.shotIndex)).toEqual([7, 8, undefined, undefined, undefined, 9])
    expect(nodes[0]).toEqual(original.nodes[0])
    const custom = addNodes({ ...original, capabilityCategoryId: 'my-board' }, [{ kind: 'image' }]).snapshot.nodes[1]
    expect(custom.categoryId).toBe('my-board')
    expect(custom.shotIndex).toBeUndefined()
    const fork = addNodes(original, [{ kind: 'image' }], 'cast').snapshot.nodes[1]
    expect(fork.categoryId).toBe('cast')
    expect(fork.shotIndex).toBeUndefined()
    const other = addNodes({ ...emptyCanvasSnapshot(), capabilityCanvasId: 'two' },
      ['scene', 'audio', 'character', 'shot', 'keyframe'].map(kind => ({ kind }))).snapshot
    expect(other.nodes.map(n => n.categoryId)).toEqual(['scene', 'audio', 'cast', 'shots', 'shots'])
    expect(other.nodes.map(n => n.shotIndex)).toEqual([undefined, undefined, undefined, 1, 2])
  })

  it('keeps an independent writing instruction when revising the displayed body', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'text', prompt: '第一场' }])
    built.snapshot.nodes[0].prompt = '接着写第二场'
    expect(readCanvas(built.snapshot).nodes[0].prompt).toBe('第一场')
    const revised = setNodePrompt(built.snapshot, built.ids[0], '雨夜，第一场')
    expect(revised.snapshot.nodes[0].prompt).toBe('接着写第二场')
    expect(readCanvas(revised.snapshot).nodes[0].prompt).toBe('雨夜，第一场')
  })
  it('text delivery writes the document body consumed by the editor, including later rewrites', () => {
    const markdown = '# 图片提示词\n\n## 01 雪景\n\nNatural soft light.\n\n## 02 竹林\n\nSnow-covered bamboo.'
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'text', title: 'prompts.md', prompt: markdown }])
    expect(built.snapshot.nodes[0].contentJson).toMatchObject({ type: 'doc', content: [
      { type: 'heading', content: [{ text: '图片提示词' }] },
      { type: 'heading', content: [{ text: '01 雪景' }] },
      { type: 'paragraph', content: [{ text: 'Natural soft light.' }] },
      { type: 'heading', content: [{ text: '02 竹林' }] },
      { type: 'paragraph', content: [{ text: 'Snow-covered bamboo.' }] },
    ] })
    const rewritten = setNodePrompt(built.snapshot, built.ids[0], 'Updated body')
    expect(rewritten.snapshot.nodes[0].contentJson).toEqual({ type: 'doc', content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Updated body' }] },
    ] })
    expect(setNodePrompt(rewritten.snapshot, built.ids[0], '').snapshot.nodes[0].contentJson)
      .toEqual({ type: 'doc', content: [] })
    expect(built.snapshot.nodes[0].prompt).toBe(markdown)
    const image = addNodes(emptyCanvasSnapshot(), [{ kind: 'image', prompt: markdown }])
    expect(setNodePrompt(image.snapshot, image.ids[0], 'Updated').snapshot.nodes[0]).not.toHaveProperty('contentJson')
  })

  it('addNodes 给每个节点稳定唯一 id 且不重叠堆原点', () => {
    const { snapshot, ids } = addNodes(emptyCanvasSnapshot(), [
      { kind: 'text', prompt: '一句脚本' },
      { kind: 'image', title: '镜头 1' },
    ])
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)
    expect(snapshot.nodes).toHaveLength(2)
    expect(snapshot.nodes[0].kind).toBe('text')
    expect(snapshot.nodes[0].prompt).toBe('一句脚本')
    expect(snapshot.nodes[1].title).toBe('镜头 1')
    // Unconnected media and text use the same lanes as workflow tidy.
    expect(snapshot.nodes[0].position.y).toBeGreaterThan(snapshot.nodes[1].position.y + snapshot.nodes[1].size!.height)
  })

  it('addNodes 不可变——原快照不被改写', () => {
    const before = emptyCanvasSnapshot()
    addNodes(before, [{ kind: 'text' }])
    expect(before.nodes).toHaveLength(0)
  })

  it('addNodes 支持推荐模型 / 生成参数 / 参考图 / 显式坐标（Phase 4 画布草稿节点）', () => {
    const { snapshot, ids } = addNodes(emptyCanvasSnapshot(), [
      {
        kind: 'image',
        title: '镜头 1',
        prompt: '夕阳下的海边，人物剪影',
        modelKey: 'seedance-2',
        params: { aspect_ratio: '16:9', width: 1280, height: 720 },
        references: ['oxlyc-local://ref.png'],
        x: 120,
        y: 240,
      },
    ])
    expect(ids).toHaveLength(1)
    const node = snapshot.nodes[0]
    expect(node.kind).toBe('image')
    expect(node.meta?.modelKey).toBe('seedance-2')
    expect(node.meta?.aspect_ratio).toBe('16:9')
    expect(node.meta?.width).toBe(1280)
    expect(node.meta?.height).toBe(720)
    expect(node.references).toEqual(['oxlyc-local://ref.png'])
    expect(node.position).toEqual({ x: 120, y: 240 })
    // 无坐标时由工作流整理器决定起点。
    const auto = addNodes(emptyCanvasSnapshot(), [{ kind: 'video', modelKey: 'kling' }])
    expect(auto.snapshot.nodes[0].position.y).toBeGreaterThan(0)
    expect(auto.snapshot.nodes[0].meta?.modelKey).toBe('kling')
  })

  it('addNodes 合并 meta 与 params，params 优先', () => {
    const { snapshot } = addNodes(emptyCanvasSnapshot(), [
      {
        kind: 'image',
        meta: { modelKey: 'a', style: '写实' },
        modelKey: 'b',
        params: { aspect_ratio: '9:16' },
      },
    ])
    const node = snapshot.nodes[0]
    // 显式 modelKey 覆盖 meta 里的同名项；style 保留。
    expect(node.meta?.modelKey).toBe('b')
    expect(node.meta?.style).toBe('写实')
    expect(node.meta?.aspect_ratio).toBe('9:16')
  })

  it('addAssetGroups 原子创建美术组与图片草稿，并按资产类型进入对应子画布', () => {
    const specs: Parameters<typeof addAssetGroups>[1] = [
      {
        name: '张三',
        groupKey: 'root-1:character:张三',
        assetType: 'character',
        nodes: [
          { assetId: 'brief-1:character:张三:turnaround', title: '张三｜人物三视图', prompt: '三视图提示词', modelKey: 'soul-2', params: { aspect_ratio: '3:2' } },
          { assetId: 'brief-1:character:张三:expressions', title: '张三｜表情表', prompt: '表情表提示词' },
        ],
      },
      {
        name: '便利店',
        groupKey: 'root-1:scene:便利店',
        assetType: 'scene',
        nodes: [{ assetId: 'brief-1:scene:便利店:establishing', title: '便利店｜空场建立图', prompt: '空场提示词' }],
      },
    ]
    const result = addAssetGroups(emptyCanvasSnapshot(), specs)
    expect(result.groups).toHaveLength(2)
    expect(result.snapshot.nodes).toHaveLength(3)
    const characterGroup = result.snapshot.groups?.find((group) => group.name === '张三')
    const sceneGroup = result.snapshot.groups?.find((group) => group.name === '便利店')
    expect(characterGroup?.categoryId).toBe('cast')
    expect(sceneGroup?.categoryId).toBe('scene')
    expect(characterGroup?.nodeIds).toHaveLength(2)
    for (const id of characterGroup?.nodeIds || []) {
      expect(result.snapshot.nodes.find((node) => node.id === id)).toMatchObject({ kind: 'image', groupId: characterGroup?.id, categoryId: 'cast', status: 'idle' })
    }
    expect(result.snapshot.nodes[0].meta).toMatchObject({ assetId: 'brief-1:character:张三:turnaround', modelKey: 'soul-2', aspect_ratio: '3:2' })
    expect(result.snapshot.nodes[0].position.x).not.toBe(result.snapshot.nodes[1].position.x)
    // A group in the cast tab must not move the first scene in another tab.
    const sceneAlone = addAssetGroups(emptyCanvasSnapshot(), [specs[1]])
    expect(result.snapshot.nodes[2].position).toEqual(sceneAlone.snapshot.nodes[0].position)
  })

  it('addAssetGroups 用 groupKey + assetId 幂等更新，不重复创建组或节点', () => {
    const spec = {
      name: '红色购物篮',
      groupKey: 'root-1:prop:红色购物篮',
      assetType: 'prop' as const,
      nodes: [{ assetId: 'brief-1:prop:basket:standard', title: '红色购物篮｜道具设定图', prompt: '旧提示词' }],
    }
    const first = addAssetGroups(emptyCanvasSnapshot(), [spec])
    const second = addAssetGroups(first.snapshot, [{ ...spec, nodes: [{ ...spec.nodes[0], prompt: '新提示词' }] }])
    expect(second.snapshot.groups).toHaveLength(1)
    expect(second.snapshot.nodes).toHaveLength(1)
    expect(second.groups[0].groupId).toBe(first.groups[0].groupId)
    expect(second.groups[0].nodeIds).toEqual(first.groups[0].nodeIds)
    expect(second.snapshot.nodes[0].prompt).toBe('新提示词')
    expect(second.snapshot.nodes[0]).toMatchObject({ categoryId: 'prop', groupId: first.groups[0].groupId })
  })

  it('addAssetGroups 的单节点资产直接归入场次大组，默认 16:9 且重试幂等', () => {
    const spec = {
      name: '人物｜张三',
      groupKey: 'request-1:1-1:character:张三',
      assetType: 'character' as const,
      parentGroup: { key: 'request-1:scene:1-1', name: '场 1-1｜凌晨便利店' },
      nodes: [{ assetId: 'request-1:1-1:张三:turnaround', title: '张三｜人物三视图', prompt: '完整三视图提示词' }],
    }
    const first = addAssetGroups(emptyCanvasSnapshot(), [spec])
    const second = addAssetGroups(first.snapshot, [spec])
    expect(first.snapshot.groups).toHaveLength(1)
    const parent = first.snapshot.groups?.find((group) => group.groupKey === spec.parentGroup.key)
    expect(parent).toMatchObject({ name: '场 1-1｜凌晨便利店', categoryId: 'shots', nodeIds: [first.snapshot.nodes[0].id] })
    expect(first.snapshot.nodes[0]).toMatchObject({ categoryId: 'shots', groupId: parent?.id, status: 'idle', meta: { aspect_ratio: '16:9' } })
    expect(second.snapshot.groups).toHaveLength(1)
    expect(second.snapshot.nodes).toHaveLength(1)
    const expanded = addAssetGroups(second.snapshot, [{ ...spec, nodes: [...spec.nodes, { assetId: 'expressions', title: '表情' }] }])
    expect(expanded.snapshot.nodes).toHaveLength(2)
    expect(expanded.snapshot.groups?.find(g => g.id === parent?.id)?.nodeIds).toEqual([])
    expect(expanded.snapshot.groups?.find(g => g.parentGroupId === parent?.id)?.nodeIds).toEqual(expanded.snapshot.nodes.map(n => n.id))
    expect(expanded.snapshot.nodes[0].position).toEqual(first.snapshot.nodes[0].position)
  })

  it('uses the same wrapping and spacing as workflow tidy for an agent batch', () => {
    const specs = Array.from({ length: 12 }, (_, i) => ({ kind: 'image', title: String(i), params: { aspect_ratio: '16:9' } }))
    const { snapshot, ids, autoIds } = addNodes(emptyCanvasSnapshot(), specs)
    const plan = planCanvasLayout(snapshot)
    expect(autoIds).toEqual(ids)
    expect(snapshot.nodes.map(n => n.position)).toEqual(ids.map(id => plan.positions.get(id)))
    expect(new Set(snapshot.nodes.map(n => n.position.x)).size).toBeGreaterThan(1)
    expect(new Set(snapshot.nodes.map(n => n.position.y)).size).toBeGreaterThan(1)
    expect(plan.summary.beforeOverlapCount).toBe(0)
  })

  it('respects complete coordinates and avoids collisions on partial coordinates and later batches', () => {
    const prior = addNodes(emptyCanvasSnapshot(), [{ kind: 'image', x: 500, y: 0 }]).snapshot
    prior.nodes[0].locked = true
    const result = addNodes(prior, [{ kind: 'image', x: 500 }, { kind: 'image', x: 500 },
      { kind: 'image' }, { kind: 'image', x: 160, y: 1300 }])
    expect(result.snapshot.nodes[0]).toEqual(prior.nodes[0])
    expect(result.snapshot.nodes[4].position).toEqual({ x: 160, y: 1300 })
    expect(planCanvasLayout(result.snapshot).summary.beforeOverlapCount).toBe(0)
    expect(() => addNodes(prior, [{ kind: 'image', x: Infinity }])).toThrow('坐标')
  })

  it('connectNodes 按 target 入边数赋递增 order（保住 character1..N 顺序）', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image' }, { kind: 'image' }, { kind: 'video' }])
    const [a, b, target] = built.ids
    const { snapshot, edgeIds } = connectNodes(built.snapshot, [
      { source: a, target, mode: 'character_ref' },
      { source: b, target, mode: 'character_ref' },
    ])
    expect(edgeIds).toHaveLength(2)
    const edges = snapshot.edges.filter((edge) => edge.target === target)
    expect(edges.map((edge) => edge.order)).toEqual([0, 1])
  })

  it('connectNodes 跳过不存在端点 / 自连 / 重复，并给出原因', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image' }, { kind: 'video' }])
    const [a, b] = built.ids
    const first = connectNodes(built.snapshot, [{ source: a, target: b }])
    const second = connectNodes(first.snapshot, [
      { source: a, target: b }, // 重复
      { source: a, target: 'ghost' }, // 端点不存在
      { source: a, target: a }, // 自连
    ])
    expect(second.edgeIds).toHaveLength(0)
    expect(second.skipped.map((item) => item.reason).sort()).toEqual(['不能自连', '端点节点不存在', '重复连线'])
  })

  it('connectNodes 非法 mode 落回 reference', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image' }, { kind: 'video' }])
    const { snapshot } = connectNodes(built.snapshot, [{ source: built.ids[0], target: built.ids[1], mode: 'bogus' }])
    expect(snapshot.edges[0].mode).toBe('reference')
  })

  it('setNodePrompt 改提示词与标题；未知节点 changed=false', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'text' }])
    const ok = setNodePrompt(built.snapshot, built.ids[0], '新提示', '新标题')
    expect(ok.changed).toBe(true)
    expect(ok.snapshot.nodes[0].prompt).toBe('新提示')
    expect(ok.snapshot.nodes[0].title).toBe('新标题')
    const miss = setNodePrompt(built.snapshot, 'ghost', 'x')
    expect(miss.changed).toBe(false)
  })

  it('deleteNodes 同时清掉关联入边出边，无悬挂边', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image' }, { kind: 'video' }, { kind: 'image' }])
    const [a, b, c] = built.ids
    const connected = connectNodes(built.snapshot, [
      { source: a, target: b },
      { source: c, target: b },
    ])
    const { snapshot, deleted } = deleteNodes(connected.snapshot, [b])
    expect(deleted).toEqual([b])
    expect(snapshot.nodes.map((node) => node.id).sort()).toEqual([a, c].sort())
    expect(snapshot.edges).toHaveLength(0)
  })

  it('normalizeSnapshot 把坏数据降级为空，过滤无 id 的节点/边', () => {
    expect(normalizeSnapshot(null).nodes).toHaveLength(0)
    const dirty = normalizeSnapshot({
      nodes: [{ id: 'n1', kind: 'text', title: 't', position: { x: 0, y: 0 } }, { kind: 'broken' }],
      edges: [{ id: 'e1', source: 'n1', target: 'n2' }, { id: 'bad' }],
    })
    expect(dirty.nodes).toHaveLength(1)
    expect(dirty.edges).toHaveLength(1)
  })

  it('readCanvas 只暴露决策所需精简字段，不灌 raw', () => {
    const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'text', prompt: 'p', title: 't' }])
    const view = readCanvas(built.snapshot)
    expect(view.nodes[0]).toMatchObject({ kind: 'text', prompt: 'p', title: 't', status: 'idle', hasResult: false })
    expect(view.nodes[0]).not.toHaveProperty('raw')
  })

  it('readCanvas 暴露分组和节点归属，供美术重试前查重', () => {
    const built = addAssetGroups(emptyCanvasSnapshot(), [{
      name: '张三', groupKey: 'r:character:张三', assetType: 'character',
      nodes: [{ assetId: 'a1', title: '张三｜人物三视图', prompt: 'p' }],
    }])
    const view = readCanvas(built.snapshot)
    expect(view.groups[0]).toMatchObject({ name: '张三', categoryId: 'cast', groupKey: 'r:character:张三' })
    expect(view.nodes[0]).toMatchObject({ categoryId: 'cast', groupId: view.groups[0].id })
  })
})
