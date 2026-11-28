import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from '../model/generationCanvasTypes'
import { buildMentionCandidates, planMentionInsert } from './mentionCandidates'
import type { PromptMentionReference } from '../../assets/promptMentions'

function imageNode(id: string, title: string, url?: string): GenerationCanvasNode {
  return {
    id, kind: 'image', title, position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
    ...(url ? { result: { id: `${id}-r`, type: 'image', url, createdAt: 1 } } : {}),
  } as GenerationCanvasNode
}
function videoNode(id: string, title: string, url: string): GenerationCanvasNode {
  return {
    id, kind: 'video', title, position: { x: 0, y: 0 }, prompt: '', categoryId: 'shots',
    result: { id: `${id}-r`, type: 'video', url, createdAt: 1 },
  } as GenerationCanvasNode
}
function audioNode(id: string, title: string, url: string): GenerationCanvasNode {
  return {
    id, kind: 'audio', title, position: { x: 0, y: 0 }, prompt: '', categoryId: 'audio',
    result: { id: `${id}-r`, type: 'audio', url, createdAt: 1 },
  } as GenerationCanvasNode
}
// 候选名由调用方按档案措辞给（6home：图1 / 音频1；其余档案走 i18n 通用措辞）。
const currentLabel = (reference: PromptMentionReference) => `${reference.kind}${reference.index}`
const build = (over: Partial<Parameters<typeof buildMentionCandidates>[0]> = {}) =>
  buildMentionCandidates({
    target: imageNode('target', '镜头 1'),
    nodes: [imageNode('target', '镜头 1')],
    edges: [] as GenerationCanvasEdge[],
    libraryAssets: [],
    query: '',
    currentLabel,
    ...over,
  })

describe('buildMentionCandidates — 三组候选', () => {
  it('画布上已出图的节点进「canvas」组，带 sourceNodeId（选中要建边）', () => {
    const target = imageNode('target', '镜头 1')
    const src = imageNode('a', '女主定妆', 'https://x/a.png')
    const got = build({ target, nodes: [target, src] })
    expect(got).toEqual([
      { key: 'canvas:a', url: 'https://x/a.png', label: '女主定妆', group: 'canvas', assetKind: 'image', sourceNodeId: 'a' },
    ])
  })

  it('素材库图进「library」组', () => {
    const got = build({ libraryAssets: [{ id: 'as1', name: '王家卫色调.jpg', url: 'oxlyc-local://x/1.jpg', kind: 'image' }] })
    expect(got).toHaveLength(1)
    expect(got[0]).toMatchObject({ group: 'library', label: '王家卫色调.jpg' })
  })

  it('目标节点自己不进候选（不能 @ 自己）', () => {
    const target = imageNode('target', '镜头 1', 'https://x/self.png')
    expect(build({ target, nodes: [target] })).toEqual([])
  })

  it('还没生成的节点不进候选 —— 它没有 URL，而 mention 的身份就是 URL', () => {
    const target = imageNode('target', '镜头 1')
    expect(build({ target, nodes: [target, imageNode('a', '还没跑')] })).toEqual([])
  })

  it('视频节点进入多媒体候选并保留 video 类型', () => {
    const target = imageNode('target', '镜头 1')
    const got = build({ target, nodes: [target, videoNode('v', '一段视频', 'https://x/v.mp4')] })
    expect(got).toEqual([{ key: 'canvas:v', url: 'https://x/v.mp4', label: '一段视频', group: 'canvas', assetKind: 'video', sourceNodeId: 'v' }])
  })

  it('已连到全能参考的音频出现在当前参考，可插入音频编号', () => {
    const target = {
      ...videoNode('target', '镜头 1', 'https://x/out.mp4'),
      meta: { archetype: { id: 'seedance-2', modeId: 'omni' } },
    } as GenerationCanvasNode
    const audio = audioNode('a', '角色台词', 'https://x/voice.mp3')
    const edges = [{ id: 'e1', source: 'a', target: 'target', mode: 'reference' }] as GenerationCanvasEdge[]
    const got = build({ target, nodes: [target, audio], edges })
    expect(got[0]).toMatchObject({ group: 'current', assetKind: 'audio', url: 'https://x/voice.mp3', referenceIndex: 0 })
  })

  it('同一个 URL 在画布和素材库都出现时只留一条（画布优先，它能建边）', () => {
    const target = imageNode('target', '镜头 1')
    const src = imageNode('a', '女主定妆', 'oxlyc-local://x/1.png')
    const got = build({
      target,
      nodes: [target, src],
      libraryAssets: [{ id: 'as1', name: '同一张', url: 'oxlyc-local://x/1.png', kind: 'image' }],
    })
    expect(got).toHaveLength(1)
    expect(got[0]?.group).toBe('canvas')
  })
})

describe('buildMentionCandidates — 搜索', () => {
  const target = imageNode('target', '镜头 1')
  const nodes = [target, imageNode('a', '女主定妆', 'https://x/a.png'), imageNode('b', '天台远景', 'https://x/b.png')]

  it('按名字过滤', () => {
    expect(build({ target, nodes, query: '女主' }).map((c) => c.label)).toEqual(['女主定妆'])
  })

  it('大小写不敏感', () => {
    const withEn = [target, imageNode('c', 'HeroShot', 'https://x/c.png')]
    expect(build({ target, nodes: withEn, query: 'heroshot' })).toHaveLength(1)
  })

  it('空 query 全给', () => {
    expect(build({ target, nodes, query: '   ' })).toHaveLength(2)
  })

  it('没有匹配 → 空', () => {
    expect(build({ target, nodes, query: '不存在的' })).toEqual([])
  })
})

describe('buildMentionCandidates — 完整素材', () => {
  it('不截断超过 24 条的候选', () => {
    const target = imageNode('target', '镜头 1')
    const many = Array.from({ length: 60 }, (_, i) => imageNode(`n${i}`, `图 ${i}`, `https://x/${i}.png`))
    expect(build({ target, nodes: [target, ...many] })).toHaveLength(60)
  })
})

describe('planMentionInsert — 选中后该干什么', () => {
  it('已是参考 → 直接插 chip，编号 = 下标+1', () => {
    expect(planMentionInsert({ key: 'k', url: 'u', label: '图片2', group: 'current', assetKind: 'image', referenceIndex: 1 }))
      .toEqual({ kind: 'insert', url: 'u', index: 2, assetKind: 'image' })
  })

  it('画布节点 → 先建边', () => {
    expect(planMentionInsert({ key: 'k', url: 'u', label: 'x', group: 'canvas', assetKind: 'audio', sourceNodeId: 'a' }))
      .toEqual({ kind: 'connect', sourceNodeId: 'a', url: 'u', assetKind: 'audio' })
  })

  it('素材库 → 落上传参考槽', () => {
    expect(planMentionInsert({ key: 'k', url: 'u', label: 'x', group: 'library', assetKind: 'video' }))
      .toEqual({ kind: 'attach', url: 'u', assetKind: 'video' })
  })

  it('canvas 组丢了 sourceNodeId → 退化成 attach，不产生「连了个寂寞」的边', () => {
    expect(planMentionInsert({ key: 'k', url: 'u', label: 'x', group: 'canvas', assetKind: 'image' }))
      .toEqual({ kind: 'attach', url: 'u', assetKind: 'image' })
  })
})
