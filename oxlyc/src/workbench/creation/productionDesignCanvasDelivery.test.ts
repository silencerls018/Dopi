import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { planTidyCategory } from '../generationCanvas/store/tidyCanvasLayout'
import { useWorkbenchStore } from '../workbenchStore'
import { deliverProductionDesignToCanvas, diagnoseProductionDesignCanvasPayload, parseProductionDesignCanvasPayload } from './productionDesignCanvasDelivery'
import { deliverDirectorPromptToCanvas, parseFinalVideoPromptsPayload } from './directorPromptCanvasDelivery'
import { videoTemplatePackage, videoTemplatePrompt } from '../../../electron/kanban/videoPromptTemplateFixtures'

const response = JSON.stringify({
  schema: 'production-design-canvas/v1',
  asset_groups: [{
    name: '人物｜张三',
    groupKey: 'req-1:1-1:character:张三',
    assetType: 'character',
    parentGroup: { key: 'req-1:1-1', name: '场 1-1｜凌晨便利店' },
    nodes: [{ assetId: 'req-1:1-1:character:张三:turnaround', referenceTag: '@张三人物三视图', title: '张三人物三视图', prompt: '张三人物三视图，正面、侧面、背面，白色背景', params: {} }],
  }],
})

describe('productionDesignCanvasDelivery', () => {
  beforeEach(() => {
    useGenerationCanvasStore.setState({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
    useWorkbenchStore.setState({ workspaceMode: 'creation', activeCategoryId: 'shots' })
  })

  it('保留真实资产名里的分隔符和括号，完整落成待生成节点并保持幂等', () => {
    const names = ['东京湾干裂海床｜全景', '武装市民（车队护送）', '难民·棱柱贴额']
    const input = JSON.parse(response)
    input.asset_groups[0].nodes = names.map((title, index) => ({
      assetId: `asset-${index}`, referenceTag: `@${title}`, title, prompt: `创作正文：${title}`,
    }))
    const diagnosis = diagnoseProductionDesignCanvasPayload(JSON.stringify(input))
    expect(diagnosis.issues).toEqual([])
    expect(diagnosis.payload?.asset_groups[0].nodes.map(node => node.title)).toEqual(names)
    expect(deliverProductionDesignToCanvas(diagnosis.payload!, { reveal: false }).createdNodes).toBe(3)
    expect(deliverProductionDesignToCanvas(diagnosis.payload!, { reveal: false }).skippedNodes).toBe(3)
    expect(useGenerationCanvasStore.getState().nodes.map(node => ({ title: node.title, status: node.status, tag: node.meta?.referenceTag })))
      .toEqual(names.map(title => ({ title, status: 'idle', tag: `@${title}` })))
  })

  it('同一场次的多个美术子组按整理画布的规则整批排版', () => {
    const base = parseProductionDesignCanvasPayload(response)!
    const payload = { ...base, asset_groups: ['张三', '李四'].map(name => ({
      ...base.asset_groups[0], name, groupKey: 'characters-' + name,
      nodes: ['正面', '侧面', '背面', '全景'].map((view, index) => ({
        assetId: name + view, referenceTag: '@' + name + view, title: name + view, prompt: name + view,
        params: { aspect_ratio: index === 3 ? '16:9' : '9:16' },
      })),
    })) }
    expect(deliverProductionDesignToCanvas(payload, { reveal: false }).createdNodes).toBe(8)
    const store = useGenerationCanvasStore.getState()
    const tidy = planTidyCategory(store, { mode: 'flow', categoryId: 'shots', targetAspect: 1.6 })
    expect(store.groups).toHaveLength(3)
    expect(tidy.summary.beforeOverlapCount).toBe(0)
    for (const node of store.nodes) expect(node.position).toEqual(tidy.positions.get(node.id))
  })

  it('指出坏节点的具体字段且不交付半包，不把引用名静默改成另一标题', () => {
    const input = JSON.parse(response)
    input.asset_groups[0].nodes.push({ assetId: 'broken', title: '真实资产', referenceTag: '@另一资产', prompt: '保留正文' })
    expect(diagnoseProductionDesignCanvasPayload(JSON.stringify(input))).toMatchObject({
      matched: true, payload: null,
      issues: [{ path: 'asset_groups[0].nodes[1].referenceTag', message: expect.stringContaining('应为 @真实资产') }],
    })
    input.asset_groups[0].nodes[1].referenceTag = '@真实 资产'
    expect(diagnoseProductionDesignCanvasPayload(JSON.stringify(input)).issues[0].message).toContain('引用名无效')
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })

  it('重复资产标识和不完整JSON有诊断，普通美术对话不报投递失败', () => {
    const input = JSON.parse(response)
    input.asset_groups[0].nodes.push({ ...input.asset_groups[0].nodes[0], title: '另一人物', referenceTag: '@另一人物' })
    expect(diagnoseProductionDesignCanvasPayload(JSON.stringify(input)).issues).toContainEqual({
      path: 'asset_groups[0].nodes[1].assetId', message: expect.stringContaining('资产标识重复'),
    })
    expect(diagnoseProductionDesignCanvasPayload('{"schema":"production-design-canvas/v1",')).toMatchObject({
      matched: true, payload: null, issues: [{ path: 'result', message: expect.stringContaining('完整 JSON') }],
    })
    expect(diagnoseProductionDesignCanvasPayload('我正在设计人物。')).toEqual({ matched: false, payload: null, issues: [] })
  })

  it('只接受明确的结构化美术交付，普通聊天不落画布', () => {
    expect(parseProductionDesignCanvasPayload('可以，我来分析。')).toBeNull()
    expect(parseProductionDesignCanvasPayload(response)?.asset_groups).toHaveLength(1)
    expect(parseProductionDesignCanvasPayload(JSON.stringify({
      schema: 'production-design-canvas/v1',
      assets: [{
        name: '场景｜雨夜窗前', groupKey: 'scene:rain', assetType: 'scene',
        parentGroup: { key: 'scene', name: '场 1｜雨夜窗前' },
        nodes: [{ assetId: 'scene-rain', referenceTag: '@雨夜窗前场景图', title: '雨夜窗前场景图', prompt: '雨夜窗前' }],
      }],
    }))?.asset_groups).toHaveLength(1)
    expect(parseProductionDesignCanvasPayload(JSON.stringify({
      schema: 'production-design-canvas/v1',
      asset_groups: [{
        name: '调度', groupKey: 'staging', assetType: 'staging', parentGroup: { key: 'scene', name: '场景' },
        nodes: [{ assetId: 'staging-1', referenceTag: '@staging_1', title: '站位图', prompt: '提示词' }],
      }],
    }))).toBeNull()
    expect(parseProductionDesignCanvasPayload(JSON.stringify({
      schema: 'production-design-canvas/v1',
      asset_groups: [{
        name: '场景｜雨夜窗前', groupKey: 'scene:rain', assetType: 'scene',
        parentGroup: { key: 'scene', name: '场 1｜雨夜窗前' },
        nodes: [{ assetId: 'scene-rain', referenceTag: '@loc_scene_v1', title: '雨夜窗前场景图', prompt: '雨夜窗前' }],
      }],
    }))).toBeNull()
    const duplicate = JSON.parse(response)
    duplicate.asset_groups[0].nodes.push({ ...duplicate.asset_groups[0].nodes[0], assetId: 'another-asset' })
    expect(parseProductionDesignCanvasPayload(JSON.stringify(duplicate))).toBeNull()
    const partial = JSON.parse(response)
    partial.asset_groups[0].nodes.push({ assetId: 'bad', title: '缺少标签', prompt: '提示词' })
    expect(parseProductionDesignCanvasPayload(JSON.stringify(partial))).toBeNull()
  })

  it('从旧交付的稳定 groupKey 恢复场次大组并保留全部资产', () => {
    const legacy = JSON.parse(response)
    delete legacy.asset_groups[0].parentGroup
    legacy.asset_groups[0].groupKey = 't_art:S01:character:张三'
    const payload = parseProductionDesignCanvasPayload(JSON.stringify(legacy))
    expect(payload?.asset_groups[0].parentGroup).toEqual({ key: 't_art:S01', name: '场次 S01' })
    expect(deliverProductionDesignToCanvas(payload!, { reveal: false }).createdNodes).toBe(1)
    expect(useGenerationCanvasStore.getState().groups.some(group => group.groupKey === 't_art:S01')).toBe(true)
  })

  it('本地创建场次大组、资产小组和 16:9 图片草稿，重试幂等更新', () => {
    const payload = parseProductionDesignCanvasPayload(response)
    expect(payload).not.toBeNull()
    const first = deliverProductionDesignToCanvas(payload!)
    const second = deliverProductionDesignToCanvas(payload!)
    const state = useGenerationCanvasStore.getState()
    const parent = state.groups.find((group) => group.groupKey === 'req-1:1-1')
    const child = state.groups.find((group) => group.groupKey === 'req-1:1-1:character:张三')

    expect(first).toMatchObject({ groups: 1, nodes: 1, createdNodes: 1 })
    expect(second).toMatchObject({ groups: 1, nodes: 0, updatedNodes: 0, skippedNodes: 1 })
    expect(state.nodes).toHaveLength(1)
    expect(parent).toMatchObject({ name: '场 1-1｜凌晨便利店', groupRole: 'scene-board' })
    expect(child).toMatchObject({ name: '人物｜张三', parentGroupId: parent?.id })
    expect(state.nodes[0]).toMatchObject({
      kind: 'image', title: '张三人物三视图', prompt: '张三人物三视图，正面、侧面、背面，白色背景',
      status: 'idle', groupId: child?.id, meta: { aspect_ratio: '16:9' },
    })
    expect(useWorkbenchStore.getState().workspaceMode).toBe('generation')

    useGenerationCanvasStore.getState().updateNodePrompt(state.nodes[0].id, '')
    const restored = deliverProductionDesignToCanvas(payload!)
    expect(restored).toMatchObject({ updatedNodes: 1, skippedNodes: 0 })
    expect(useGenerationCanvasStore.getState().nodes[0].prompt).toContain('张三人物三视图')
  })

  it('导演先交提示词、美术后交资产时也会自动补绑定', () => {
    const director = parseFinalVideoPromptsPayload(JSON.stringify(videoTemplatePackage(
      videoTemplatePrompt([8]).replaceAll('@林夏', '@张三人物三视图'), [8],
    )))!
    deliverDirectorPromptToCanvas(director, { deliveryKey: 'director-first', reveal: false })
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)

    deliverProductionDesignToCanvas(parseProductionDesignCanvasPayload(response)!, { reveal: false })
    const state = useGenerationCanvasStore.getState()
    const image = state.nodes.find((node) => node.kind === 'image')
    const video = state.nodes.find((node) => node.kind === 'video')
    expect(state.edges).toContainEqual(expect.objectContaining({ source: image?.id, target: video?.id, mode: 'character_ref' }))
    expect(video?.meta?.directorReferenceBindings).toEqual([
      { tag: '@张三人物三视图', assetId: 'req-1:1-1:character:张三:turnaround' },
    ])
  })

  it.each(['art-first', 'director-first'])('空引用按同轮明确镜头来源补真名与连线（%s）', order => {
    const input = JSON.parse(response)
    input.asset_groups[0].source_context_ids = ['ctx_room']
    const art = parseProductionDesignCanvasPayload(JSON.stringify(input))!
    const director = parseFinalVideoPromptsPayload(JSON.stringify(videoTemplatePackage(
      videoTemplatePrompt([8]).replace('@雨夜街道', 'scene（文字设定）').replace('@林夏', 'character（文字设定）'), [8],
    )))!
    const sourceScope = { rootTaskId: 'root', contextCuts: { ctx_room: ['CUT-01'] } }
    const deliverArt = () => deliverProductionDesignToCanvas(art, { reveal: false, sourceScope })
    const deliverVideo = () => deliverDirectorPromptToCanvas(director, { deliveryKey: 'final', rootTaskId: 'root', reveal: false })
    const first = order === 'art-first' ? deliverArt() : deliverVideo()
    expect(first.connectedEdges).toBe(0)
    const second = order === 'art-first' ? deliverVideo() : deliverArt()
    expect(second.connectedEdges).toBe(1)
    const state = useGenerationCanvasStore.getState()
    const video = state.nodes.find(node => node.kind === 'video')!
    expect(video.prompt).toContain('character（文字设定）')
    expect(video.prompt).toContain('- @张三人物三视图：张三人物三视图。')
    expect(video.meta?.directorReferenceBindings).toEqual([{ tag: '@张三人物三视图', assetId: art.asset_groups[0].nodes[0].assetId }])
    expect(deliverArt().connectedEdges).toBe(0)
    expect(useGenerationCanvasStore.getState().edges).toHaveLength(1)
  })

  it('同名镜头在另一根任务、未知语境或用户已修改正文时不自动加引用', () => {
    const input = JSON.parse(response)
    input.asset_groups[0].source_context_ids = ['ctx_room']
    const art = parseProductionDesignCanvasPayload(JSON.stringify(input))!
    const director = parseFinalVideoPromptsPayload(JSON.stringify(videoTemplatePackage(
      videoTemplatePrompt([8]).replace('@雨夜街道', 'scene（文字设定）').replace('@林夏', 'character（文字设定）'), [8],
    )))!
    deliverDirectorPromptToCanvas(director, { deliveryKey: 'final', rootTaskId: 'root', reveal: false })
    expect(deliverProductionDesignToCanvas(art, { reveal: false, sourceScope: { rootTaskId: 'other', contextCuts: { ctx_room: ['CUT-01'] } } }).connectedEdges).toBe(0)
    expect(deliverProductionDesignToCanvas(art, { reveal: false, sourceScope: { rootTaskId: 'root', contextCuts: {} } }).connectedEdges).toBe(0)
    const video = useGenerationCanvasStore.getState().nodes.find(node => node.kind === 'video')!
    useGenerationCanvasStore.getState().updateNode(video.id, { prompt: video.prompt.replace('眉间收紧', '用户亲自改写') })
    expect(deliverProductionDesignToCanvas(art, { reveal: false, sourceScope: { rootTaskId: 'root', contextCuts: { ctx_room: ['CUT-01'] } } }).connectedEdges).toBe(0)
    expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === video.id)?.prompt).toContain('用户亲自改写')
  })

  it('节点镜头来源覆盖组来源，非法来源有字段诊断', () => {
    const input = JSON.parse(response)
    input.asset_groups[0].source_cut_ids = ['cut_01']
    input.asset_groups[0].nodes[0].source_cut_ids = ['cut_02']
    const art = parseProductionDesignCanvasPayload(JSON.stringify(input))!
    deliverProductionDesignToCanvas(art, { reveal: false, sourceScope: { rootTaskId: 'root', contextCuts: {} } })
    expect(useGenerationCanvasStore.getState().nodes[0].meta?.assetSourceCutIds).toEqual(['cut_02'])
    input.asset_groups[0].nodes[0].source_cut_ids = ['cut_02', 'cut_02']
    expect(diagnoseProductionDesignCanvasPayload(JSON.stringify(input))).toMatchObject({
      payload: null, issues: [{ path: 'asset_groups[0].nodes[0].source_cut_ids' }],
    })
  })

  it('导演先落调度图、场景资产后到时自动补源帧连线', () => {
    const director = parseFinalVideoPromptsPayload(JSON.stringify({
      ...videoTemplatePackage(videoTemplatePrompt([8]).replaceAll('@雨夜街道', '@审讯室场景图')
        .replaceAll('@林夏', '@审讯室人物调度图'), [8]),
      staging_assets: [{
        assetId: 'director:staging:room', referenceTag: '@审讯室人物调度图', sourceReferenceTags: ['@审讯室场景图'],
        title: '审讯室人物调度图', prompt: '导演锁定的调度图提示词',
      }],
    }))!
    deliverDirectorPromptToCanvas(director, { deliveryKey: 'director-before-art', reveal: false })

    const scenePayload = parseProductionDesignCanvasPayload(JSON.stringify({
      schema: 'production-design-canvas/v1',
      asset_groups: [{
        name: '场景｜审讯室', groupKey: 'req:scene:room', assetType: 'scene',
        parentGroup: { key: 'req:scene', name: '场 1｜审讯室' },
        nodes: [{ assetId: 'scene-room', referenceTag: '@审讯室场景图', title: '审讯室场景图', prompt: '真实审讯室' }],
      }],
    }))!
    const delivered = deliverProductionDesignToCanvas(scenePayload, { reveal: false })
    const state = useGenerationCanvasStore.getState()
    const scene = state.nodes.find((node) => node.meta?.referenceTag === '@审讯室场景图')
    const staging = state.nodes.find((node) => node.meta?.referenceTag === '@审讯室人物调度图')
    const video = state.nodes.find((node) => node.kind === 'video')

    expect(delivered.connectedEdges).toBe(2)
    expect(state.edges).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: scene?.id, target: staging?.id, mode: 'reference' }),
      expect.objectContaining({ source: scene?.id, target: video?.id, mode: 'style_ref' }),
      expect.objectContaining({ source: staging?.id, target: video?.id, mode: 'reference' }),
    ]))
  })
})
