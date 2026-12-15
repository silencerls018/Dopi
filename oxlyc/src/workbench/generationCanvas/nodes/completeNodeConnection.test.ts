import { beforeEach, describe, expect, it } from 'vitest'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import { canCompleteNodeConnection, completeNodeConnection } from './completeNodeConnection'
import type { GenerationCanvasNode } from '../model/generationCanvasTypes'

// 捷径 B 集成测试（真 store + 真 orchestrator + 真路由，不 mock）。
// 地基收口（audit 2026-06-16 §1d）：**所有参考连线一律建有序持久边**——含数组参考槽（omni 角色参考）。
// 旧的 meta-only 写入 referenceImageUrls + cancelConnection 早退 + 权宜 toast 已删（P1）。

function imageNode(id: string, url?: string): GenerationCanvasNode {
  return {
    id, kind: 'image', title: id, position: { x: 0, y: 0 }, prompt: '',
    ...(url ? { result: { id: `${id}-r`, url } } : {}),
  } as GenerationCanvasNode
}
function textNode(id: string, text = ''): GenerationCanvasNode {
  return {
    id,
    kind: 'text',
    title: id,
    position: { x: 0, y: 0 },
    prompt: '',
    contentJson: { type: 'doc', content: text ? [{ type: 'paragraph', content: [{ type: 'text', text }] }] : [] },
  } as GenerationCanvasNode
}
function omniVideoNode(id: string): GenerationCanvasNode {
  return {
    id, kind: 'video', title: id, position: { x: 400, y: 0 }, prompt: '',
    meta: { modelKey: 'seedance-2', archetype: { id: 'seedance-2', modeId: 'omni' } },
  } as GenerationCanvasNode
}
function plainVideoNode(id: string): GenerationCanvasNode {
  return { id, kind: 'video', title: id, position: { x: 400, y: 0 }, prompt: '', meta: {} } as GenerationCanvasNode
}
function audioNode(id: string): GenerationCanvasNode {
  return { id, kind: 'audio', title: id, position: { x: 0, y: 0 }, prompt: '', meta: {} } as GenerationCanvasNode
}
function whiteboardNode(id: string): GenerationCanvasNode {
  return { id, kind: 'whiteboard', title: id, position: { x: 0, y: 0 }, prompt: '', meta: {} } as GenerationCanvasNode
}

function seed(nodes: GenerationCanvasNode[]) {
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], selectedNodeIds: [], groups: [] })
}
const refImages = (id: string) =>
  (useGenerationCanvasStore.getState().nodes.find((n) => n.id === id)?.meta?.referenceImageUrls as string[] | undefined)
const edgesTo = (id: string) => useGenerationCanvasStore.getState().edges.filter((e) => e.target === id)

beforeEach(() => seed([]))

it('draws a regular image edge for a blocking drawing with no mention, and treats a saved reference edge as the same connection', () => {
  const source={...imageNode('drawing'),result:{id:'r',type:'image' as const,url:'https://media.example/start.png'},meta:{sceneDraftKey:'shot-blocking:other',blockingForVideoNodeId:'other'}}
  const target={...plainVideoNode('video'),meta:{modelKey:'seedance-2.5',vendor:'sixhome',archetype:{id:'sixhome-video',modeId:'reference'}}}
  seed([source,target])
  const store=useGenerationCanvasStore.getState
  store().startConnection(source.id)
  expect(canCompleteNodeConnection(target.id)).toBe(true)
  completeNodeConnection(target.id)
  expect(edgesTo(target.id)).toMatchObject([{source:source.id,target:target.id,mode:'character_ref'}])
  expect(store().nodes.find(n=>n.id===target.id)?.prompt).toBe('')
  store().updateEdgeMode(edgesTo(target.id)[0].id,'reference')
  store().startConnection(source.id)
  completeNodeConnection(target.id)
  expect(edgesTo(target.id)).toMatchObject([{source:source.id,mode:'reference'}])
})

it('connecting ten images preserves the explicitly chosen video mode', () => {
  const sources = Array.from({ length: 10 }, (_, index) => imageNode(`image-${index}`, `https://cdn/${index}.png`))
  const target = { ...plainVideoNode('dst'), meta: { archetype: { id: 'libtv-seedance-25', modeId: 't2v' } } }
  seed([...sources, target])
  useGenerationCanvasStore.setState({ selectedNodeIds: sources.map(node => node.id) })
  useGenerationCanvasStore.getState().startConnection(sources[0].id)
  completeNodeConnection('dst')
  expect(edgesTo('dst').map(edge => edge.source)).toEqual(sources.map(node => node.id))
  expect(useGenerationCanvasStore.getState().nodes.find(node => node.id === 'dst')?.meta?.archetype).toMatchObject({ modeId: 't2v' })
})

it('connecting an image cannot displace an uploaded first frame', () => {
  seed([imageNode('source', 'https://cdn/new.png'), { ...plainVideoNode('dst'), meta: { archetype: { id: 'libtv-seedance-25', modeId: 'i2v' }, firstFrameUrl: 'https://cdn/upload.png' } }])
  useGenerationCanvasStore.getState().startConnection('source')
  expect(canCompleteNodeConnection('dst')).toBe(false)
  completeNodeConnection('dst')
  expect(edgesTo('dst')).toHaveLength(0)
})

it('batch first/last frames stop at capacity, preserve order and create no duplicate or dangling edges', () => {
  const sources = ['a', 'b', 'c'].map(id => imageNode(id, `${id}.png`))
  const target = { ...plainVideoNode('dst'), meta: { archetype: { id: 'libtv-seedance-25', modeId: 'firstlast' } } }
  seed([...sources, target])
  useGenerationCanvasStore.setState({ selectedNodeIds: ['a', 'b', 'c'] })
  useGenerationCanvasStore.getState().startConnection('a')
  completeNodeConnection('dst')
  expect(edgesTo('dst').map(edge => [edge.source, edge.mode])).toEqual([['a', 'first_frame'], ['b', 'last_frame']])
  useGenerationCanvasStore.getState().startConnection('a')
  completeNodeConnection('dst')
  expect(edgesTo('dst')).toHaveLength(2)
  expect(useGenerationCanvasStore.getState().pendingConnectionSourceId).toBe('')
})

it('left batch handle connects one source to all selected destinations without self-links', () => {
  seed([imageNode('source', 'source.png'), omniVideoNode('a'), omniVideoNode('b')])
  useGenerationCanvasStore.setState({ selectedNodeIds: ['a', 'b'] })
  useGenerationCanvasStore.getState().startConnection('a', 'left')
  completeNodeConnection('source')
  expect(edgesTo('a').map(edge => edge.source)).toEqual(['source'])
  expect(edgesTo('b').map(edge => edge.source)).toEqual(['source'])
  useGenerationCanvasStore.getState().startConnection('a', 'left')
  completeNodeConnection('b')
  expect(useGenerationCanvasStore.getState().edges).toHaveLength(2)
})

it('batch skips incompatible items even if the first selected source is incompatible', () => {
  seed([audioNode('audio'), imageNode('image', 'image.png'), imageNode('target')])
  useGenerationCanvasStore.setState({ selectedNodeIds: ['audio', 'image'] })
  useGenerationCanvasStore.getState().startConnection('audio')
  expect(canCompleteNodeConnection('target')).toBe(true)
  completeNodeConnection('target')
  expect(edgesTo('target').map(edge => edge.source)).toEqual(['image'])
})

describe('completeNodeConnection — 捷径 B（地基收口：数组参考也建有序边）', () => {
  it('image source(有结果) → omni target：建有序 character_ref 边(order 0)，不写 meta-only，不弹 toast', () => {
    seed([imageNode('src', 'https://cdn/x.png'), omniVideoNode('dst')])
    useGenerationCanvasStore.getState().startConnection('src')
    completeNodeConnection('dst')
    const edges = edgesTo('dst')
    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({ source: 'src', target: 'dst', mode: 'character_ref', order: 0 })
    expect(refImages('dst')).toBeUndefined() // 不再写 meta-only
    expect(useGenerationCanvasStore.getState().pendingConnectionSourceId).toBe('')
  })

  it('N 张图连 omni target → N 条 character_ref 边、order 递增(0,1,2)保 character1..N', () => {
    seed([
      imageNode('a', 'https://cdn/a.png'),
      imageNode('b', 'https://cdn/b.png'),
      imageNode('c', 'https://cdn/c.png'),
      omniVideoNode('dst'),
    ])
    const store = useGenerationCanvasStore.getState()
    for (const src of ['a', 'b', 'c']) { store.startConnection(src); completeNodeConnection('dst') }
    const edges = edgesTo('dst')
    expect(edges.map((e) => [e.source, e.order])).toEqual([['a', 0], ['b', 1], ['c', 2]])
    expect(edges.every((e) => e.mode === 'character_ref')).toBe(true)
  })

  it('框选多张图后从任一已选节点向目标拖线 → 一次建立全部有序参考边', () => {
    const sources = [
      imageNode('a', 'https://cdn/a.png'),
      imageNode('b', 'https://cdn/b.png'),
      imageNode('c', 'https://cdn/c.png'),
    ]
    const dst = omniVideoNode('dst')
    seed([...sources, dst])
    useGenerationCanvasStore.setState({ selectedNodeIds: ['a', 'b', 'c'] })

    useGenerationCanvasStore.getState().startConnection('b', 'right')
    completeNodeConnection('dst')

    expect(edgesTo('dst').map((edge) => [edge.source, edge.mode, edge.order])).toEqual([
      ['a', 'character_ref', 0],
      ['b', 'character_ref', 1],
      ['c', 'character_ref', 2],
    ])
    expect(useGenerationCanvasStore.getState().pendingConnectionSourceId).toBe('')
  })

  it('多选时从左侧输入端反向连线仍只连接当前节点，不误批量连接', () => {
    const a = imageNode('a', 'https://cdn/a.png')
    const b = imageNode('b', 'https://cdn/b.png')
    const dst = omniVideoNode('dst')
    seed([a, b, dst])
    useGenerationCanvasStore.setState({ selectedNodeIds: ['a', 'b'] })

    useGenerationCanvasStore.getState().startConnection('dst', 'left')
    completeNodeConnection('a')

    expect(edgesTo('dst').map((edge) => edge.source)).toEqual(['a'])
  })

  it('普通 video target(无档案) → 回退首帧边（单帧 i2v 行为不变）', () => {
    seed([imageNode('src', 'https://cdn/x.png'), plainVideoNode('dst')])
    useGenerationCanvasStore.getState().startConnection('src')
    completeNodeConnection('dst')
    const edges = edgesTo('dst')
    expect(edges).toHaveLength(1)
    expect(edges[0]).toMatchObject({ source: 'src', target: 'dst', mode: 'first_frame', order: 0 })
    expect(refImages('dst')).toBeUndefined()
  })

  it('source 还没生成(无结果 URL) → 仍建边（按能力校验通过，槽显示「已连接·待生成」），清 pending', () => {
    // 收口后：边语义按 kind（image 可作参考）校验，与「源是否已出图」解耦——边先建，
    // resolveReferenceSlots 显示为 pending-generation（不再「连线没用」）。
    seed([imageNode('src'), omniVideoNode('dst')])
    useGenerationCanvasStore.getState().startConnection('src')
    completeNodeConnection('dst')
    expect(edgesTo('dst')).toMatchObject([{ source: 'src', target: 'dst', mode: 'character_ref' }])
    expect(refImages('dst')).toBeUndefined()
    expect(useGenerationCanvasStore.getState().pendingConnectionSourceId).toBe('')
  })

  it('text source → image target：建 prompt 上下文边，不要求文本有参考结果', () => {
    seed([textNode('txt', '画面说明'), imageNode('dst')])
    useGenerationCanvasStore.getState().startConnection('txt')
    completeNodeConnection('dst')
    expect(edgesTo('dst')).toMatchObject([{ source: 'txt', target: 'dst', mode: 'reference' }])
    expect(useGenerationCanvasStore.getState().pendingConnectionSourceId).toBe('')
  })

  it('image source → existing image target：支持已有图片互连', () => {
    seed([imageNode('src', 'https://cdn/x.png'), imageNode('dst')])
    useGenerationCanvasStore.getState().startConnection('src')
    expect(canCompleteNodeConnection('dst')).toBe(true)
    completeNodeConnection('dst')
    expect(edgesTo('dst')).toHaveLength(1)
  })

  it('同一 source 连两次 → connectNodes 去重(同 source+target+mode)，只一条边', () => {
    seed([imageNode('src', 'https://cdn/x.png'), omniVideoNode('dst')])
    const store = useGenerationCanvasStore.getState()
    store.startConnection('src'); completeNodeConnection('dst')
    store.startConnection('src'); completeNodeConnection('dst')
    expect(edgesTo('dst')).toHaveLength(1)
  })

  it('image source → whiteboard target：建编辑交接边，不误报模型参考槽已满', () => {
    seed([imageNode('src', 'https://cdn/x.png'), whiteboardNode('board')])
    useGenerationCanvasStore.getState().startConnection('src')
    expect(canCompleteNodeConnection('board')).toBe(true)
    completeNodeConnection('board')
    expect(edgesTo('board')).toMatchObject([{ source: 'src', target: 'board', mode: 'reference' }])
  })

  it('手动拉线的悬停判定与松手建边共用同一方向规则', () => {
    const image = imageNode('image', 'https://cdn/x.png')
    const audio = audioNode('audio')
    const videoA = plainVideoNode('video-a')
    const videoB = plainVideoNode('video-b')
    seed([image, audio, videoA, videoB])

    const store = useGenerationCanvasStore.getState()
    store.startConnection('video-a')
    expect(canCompleteNodeConnection('audio')).toBe(false)
    completeNodeConnection('audio')
    expect(edgesTo('audio')).toHaveLength(0)

    useGenerationCanvasStore.getState().startConnection('audio')
    expect(canCompleteNodeConnection('video-a')).toBe(true)
    completeNodeConnection('video-a')
    expect(edgesTo('video-a')).toMatchObject([{ source: 'audio', target: 'video-a' }])

    useGenerationCanvasStore.getState().startConnection('video-a')
    expect(canCompleteNodeConnection('video-b')).toBe(true)

    useGenerationCanvasStore.getState().cancelConnection()
    useGenerationCanvasStore.getState().startConnection('image')
    expect(canCompleteNodeConnection('video-b')).toBe(true)
    expect(canCompleteNodeConnection('audio')).toBe(false)
  })
})
