import { describe, expect, it } from 'vitest'
import type { GenerationCanvasEdge, GenerationCanvasNode } from './generationCanvasTypes'
import {
  deriveLinkedMarkdownPromptNode,
  deriveLinkedMarkdownPromptNodes,
  linkedMarkdownNodePatch,
  parseLinkedMarkdownPrompts,
  sanitizeLinkedMarkdownPromptText,
  selectedLinkedMarkdownPrompt,
  syncLinkedMarkdownPromptTarget,
  syncLinkedMarkdownPromptTargets,
} from './linkedMarkdownPrompts'

function node(input: Partial<GenerationCanvasNode> & Pick<GenerationCanvasNode, 'id' | 'kind'>): GenerationCanvasNode {
  return {
    title: input.id,
    position: { x: 0, y: 0 },
    prompt: '',
    ...input,
  }
}

describe('linked Markdown prompt parsing', () => {
  it('only treats fenced code blocks as selectable prompts', () => {
    expect(
      parseLinkedMarkdownPrompts('# 镜头一\n```text\n雨夜近景\n```\n\n修正版衔接\n\n# 镜头二\n```TEXT\n清晨远景\n```'),
    ).toMatchObject([
      { title: '镜头一', text: '雨夜近景', kind: 'video' },
      { title: '镜头二', text: '清晨远景', kind: 'video' },
    ])
  })

  it('does not expose ordinary Markdown body such as 修正版衔接 in the selector', () => {
    expect(parseLinkedMarkdownPrompts('# 修正版衔接\n这里是给人看的正文，没有代码块')).toEqual([])
  })

  it('removes fences and a leftover TEXT label from legacy prompt metadata', () => {
    expect(sanitizeLinkedMarkdownPromptText('```TEXT\n天津街头的清晨\n```')).toBe('天津街头的清晨')
    expect(sanitizeLinkedMarkdownPromptText('TEXT\n天津街头的清晨')).toBe('天津街头的清晨')
  })

  it('skips structural titles and strips fenced-code syntax and language labels', () => {
    expect(
      parseLinkedMarkdownPrompts(
        '# 提示词库\n\n## 图片提示词 1\n```TEXT\n雨夜中的红色雨伞\n```\n\n## 声音提示词 1\n~~~text\n远处雷声逐渐靠近\n~~~',
      ),
    ).toMatchObject([
      { title: '图片提示词 1', text: '雨夜中的红色雨伞', kind: 'image' },
      { title: '声音提示词 1', text: '远处雷声逐渐靠近', kind: 'audio' },
    ])
  })

  it('does not turn a heading without a body into a prompt', () => {
    expect(parseLinkedMarkdownPrompts('# 只有标题')).toEqual([])
  })

  it('keeps the same titled selection after a refresh inserts another section', () => {
    const first = node({ id: 'md', kind: 'text' })
    const initial = linkedMarkdownNodePatch(first, '# A\n```text\nPrompt A\n```\n\n# B\n```text\nPrompt B\n```')
    const selectedB = (initial.meta?.markdownPromptOptions as Array<{ id: string; title: string }>).find(
      (item) => item.title === 'B',
    )!
    const current = node({
      id: 'md',
      kind: 'text',
      ...initial,
      meta: { ...(initial.meta || {}), markdownSelectedPromptId: selectedB.id },
    })
    const refreshed = linkedMarkdownNodePatch(
      current,
      '# NEW\n```text\nNew prompt\n```\n\n# A\n```text\nPrompt A2\n```\n\n# B\n```text\nPrompt B2\n```',
    )
    const refreshedNode = node({ id: 'md', kind: 'text', ...refreshed })

    expect(selectedLinkedMarkdownPrompt(refreshedNode)).toMatchObject({ title: 'B', text: 'Prompt B2' })
  })
})

describe('linked Markdown generation-node fill', () => {
  it.each(['image', 'video', 'audio'] as const)('protects edits, including cleared prompts, and explicitly resolves %s conflicts', (kind) => {
    const source = node({ id: 'md', kind: 'text', meta: { markdownPromptOptions: [{ id: 'p', title: '镜头', text: '新版' }] } })
    const nodes = [source, node({ id: 'target', kind, prompt: '手动修改', meta: {
      markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'p', markdownLastSyncedPrompt: '旧版',
    } })]
    const store = { nodes, edges: [{ id: 'e', source: 'md', target: 'target', mode: 'reference' }] as GenerationCanvasEdge[],
      updateNode(id: string, patch: Partial<GenerationCanvasNode>) {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
    }
    expect(syncLinkedMarkdownPromptTarget(store, 'md', 'target')).toBe(false)
    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(0)
    expect(nodes[1].prompt).toBe('手动修改')
    expect(nodes[1].meta?.markdownPromptSyncStatus).toBe('conflict')
    nodes[1].prompt = ''
    expect(syncLinkedMarkdownPromptTarget(store, 'md', 'target')).toBe(false)
    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(0)
    expect(syncLinkedMarkdownPromptTarget(store, 'md', 'target', 'assigned', true)).toBe(true)
    expect(nodes[1].prompt).toBe('新版')
    expect(nodes[1].meta?.markdownLastSyncedPrompt).toBe('新版')
    delete nodes[1].meta!.markdownLastSyncedPrompt
    nodes[1].prompt = '没有快照的旧项目'
    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(0)
    expect(nodes[1].prompt).toBe('没有快照的旧项目')
    nodes[0].meta = { markdownPromptOptions: [] }
    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(0)
    expect(nodes[1].prompt).toBe('没有快照的旧项目')
    expect(nodes[1].meta?.markdownPromptSyncStatus).toBe('missing')
  })
  const source = node({
    id: 'md',
    kind: 'text',
    meta: {
      markdownPromptOptions: [{ id: 'p2', title: '镜头二', text: '清晨远景，固定机位' }],
      markdownSelectedPromptId: 'p2',
    },
  })

  it('fills an empty video prompt and records its source', () => {
    const target = node({ id: 'video', kind: 'video' })
    const nodes = [source, target]
    const store = {
      nodes,
      edges: [{ id: 'e', source: 'md', target: 'video', mode: 'reference' }] as GenerationCanvasEdge[],
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
    }

    expect(syncLinkedMarkdownPromptTarget(store, 'md', 'video')).toBe(true)
    expect(nodes[1]).toMatchObject({
      prompt: '清晨远景，固定机位',
      meta: { markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'p2' },
    })
  })

  it('never copies legacy fence syntax or TEXT into a video prompt', () => {
    const legacySource = node({
      id: 'legacy-md',
      kind: 'text',
      meta: {
        markdownPromptOptions: [{ id: 'legacy', title: '天津视频', text: '```TEXT\n天津街头，镜头缓慢推进\n```' }],
        markdownSelectedPromptId: 'legacy',
      },
    })
    const target = node({ id: 'legacy-video', kind: 'video' })
    const nodes = [legacySource, target]
    const store = {
      nodes,
      edges: [] as GenerationCanvasEdge[],
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
    }

    expect(syncLinkedMarkdownPromptTarget(store, legacySource.id, target.id)).toBe(true)
    expect(nodes[1].prompt).toBe('天津街头，镜头缓慢推进')
  })

  it('does not overwrite a prompt written by the user', () => {
    const target = node({ id: 'video', kind: 'video', prompt: '我的手写提示词' })
    const nodes = [source, target]
    const store = {
      nodes,
      edges: [] as GenerationCanvasEdge[],
      updateNode: () => {
        throw new Error('must not update')
      },
    }

    expect(syncLinkedMarkdownPromptTarget(store, 'md', 'video')).toBe(false)
    expect(target.prompt).toBe('我的手写提示词')
  })

  it('refreshes each connected video with its own previously assigned prompt', () => {
    const multiSource = node({
      id: 'md',
      kind: 'text',
      meta: {
        markdownPromptOptions: [
          { id: 'one', title: '镜头一', text: '更新后的雨夜近景' },
          { id: 'two', title: '镜头二', text: '更新后的清晨远景' },
        ],
        markdownSelectedPromptId: 'two',
      },
    })
    const firstVideo = node({
      id: 'v1',
      kind: 'video',
      prompt: '旧的雨夜近景',
      meta: { markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'one', markdownLastSyncedPrompt: '旧的雨夜近景' },
    })
    const secondVideo = node({
      id: 'v2',
      kind: 'video',
      prompt: '旧的清晨远景',
      meta: { markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'two', markdownLastSyncedPrompt: '旧的清晨远景' },
    })
    const nodes = [multiSource, firstVideo, secondVideo]
    const store = {
      nodes,
      edges: [
        { id: 'e1', source: 'md', target: 'v1', mode: 'reference' },
        { id: 'e2', source: 'md', target: 'v2', mode: 'reference' },
      ] as GenerationCanvasEdge[],
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
    }

    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(2)
    expect(nodes[1].prompt).toBe('更新后的雨夜近景')
    expect(nodes[2].prompt).toBe('更新后的清晨远景')
  })

  it('preserves content when the assigned source prompt was removed', () => {
    const cleanSource = node({
      id: 'md',
      kind: 'text',
      meta: {
        markdownPromptOptions: [{ id: 'valid', title: '有效提示词', text: '真正的提示词', kind: 'video' }],
        markdownSelectedPromptId: 'valid',
      },
    })
    const target = node({
      id: 'video',
      kind: 'video',
      prompt: '修正版衔接',
      meta: { markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'removed-body-option' },
    })
    const nodes = [cleanSource, target]
    const store = {
      nodes,
      edges: [{ id: 'e', source: 'md', target: 'video', mode: 'reference' }] as GenerationCanvasEdge[],
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
    }

    expect(syncLinkedMarkdownPromptTargets(store, 'md')).toBe(0)
    expect(nodes[1].prompt).toBe('修正版衔接')
    expect(nodes[1].meta?.markdownPromptSyncStatus).toBe('missing')
  })
})

describe('linked Markdown prompt node derivation', () => {
  it('places adjacent portrait drafts side by side with their real width and gap', () => {
    const source = node({ id: 'md', kind: 'text', categoryId: 'shots', meta: {
      markdownPromptOptions: ['a', 'b'].map(id => ({ id, title: id, text: id, kind: 'image' })),
    } })
    const nodes = [source]
    deriveLinkedMarkdownPromptNodes({
      nodes, edges: [],
      addNode: input => {
        const target = node({ ...input, id: String(nodes.length) })
        nodes.push(target)
        return target
      },
      connectNodes: () => undefined, selectNodes: () => undefined, updateNode: () => undefined,
    }, source.id, { kind: 'image', aspectRatio: '9:16' })
    expect(nodes[1].meta).toMatchObject({ aspect_ratio: '9:16', aspect_ratio_user_set: true })
    expect(nodes[2].position.y).toBe(nodes[1].position.y)
    expect(nodes[2].position.x - nodes[1].position.x).toBeGreaterThanOrEqual(520 * 9 / 16 + 64)
  })

  it('creates one typed generation node per prompt and reuses them on the next click', () => {
    const source = node({
      id: 'md',
      kind: 'text',
      position: { x: 100, y: 80 },
      categoryId: 'shots',
      meta: {
        markdownPromptOptions: [
          { id: 'img', title: '图片一', text: '红色雨伞', kind: 'image' },
          { id: 'vid', title: '视频一', text: '缓慢推进', kind: 'video' },
          { id: 'aud', title: '声音一', text: '远处雷声', kind: 'audio' },
        ],
        markdownSelectedPromptId: 'img',
      },
    })
    const nodes = [source]
    const edges: GenerationCanvasEdge[] = []
    const createdKinds: string[] = []
    const store = {
      nodes,
      edges,
      addNode: (input: {
        kind: 'image' | 'video' | 'audio'
        title: string
        position: { x: number; y: number }
        meta?: Record<string, unknown>
      }) => {
        const created = node({ id: `n${nodes.length}`, ...input })
        nodes.push(created)
        createdKinds.push(input.kind)
        return created
      },
      connectNodes: (sourceNodeId: string, targetNodeId: string) => {
        edges.push({ id: `e${edges.length}`, source: sourceNodeId, target: targetNodeId, mode: 'reference' })
      },
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
      selectNodes: () => undefined,
    }

    expect(deriveLinkedMarkdownPromptNodes(store, 'md')).toMatchObject({ created: 3, reused: 0 })
    expect(createdKinds).toEqual(['image', 'video', 'audio'])
    expect(nodes.slice(1).map((item) => item.prompt)).toEqual(['红色雨伞', '缓慢推进', '远处雷声'])
    expect(nodes[2].meta?.preferredArchetypeModeId).toBe('omni')
    nodes[2] = { ...nodes[2], prompt: '手动修改的视频提示词' }
    expect(deriveLinkedMarkdownPromptNodes(store, 'md')).toMatchObject({ created: 0, reused: 3 })
    expect(nodes[2].prompt).toBe('手动修改的视频提示词')
    expect(nodes).toHaveLength(4)

    expect(deriveLinkedMarkdownPromptNode(store, 'md', 'vid')).toMatchObject({
      created: 0,
      reused: 1,
      nodeIds: ['n2'],
    })
    expect(nodes[2].prompt).toBe('手动修改的视频提示词')
    const videoEdgeIndex = edges.findIndex((edge) => edge.target === 'n2')
    edges.splice(videoEdgeIndex, 1)
    expect(deriveLinkedMarkdownPromptNode(store, 'md', 'vid')).toMatchObject({ created: 1, reused: 0 })
    expect(nodes).toHaveLength(5)
  })

  it('applies a shared node kind and aspect ratio without reusing targets of another kind', () => {
    const source = node({
      id: 'md',
      kind: 'text',
      meta: {
        markdownPromptOptions: [{ id: 'shot', title: '镜头', text: '雨夜街道', kind: 'video' }],
      },
    })
    const oldVideo = node({
      id: 'old-video',
      kind: 'video',
      meta: { markdownPromptSourceNodeId: 'md', markdownPromptOptionId: 'shot' },
    })
    const nodes = [source, oldVideo]
    const edges: GenerationCanvasEdge[] = [{ id: 'old-edge', source: 'md', target: 'old-video', mode: 'reference' }]
    const store = {
      nodes,
      edges,
      addNode: (input: {
        kind: 'image' | 'video' | 'audio'
        title: string
        position: { x: number; y: number }
        meta?: Record<string, unknown>
      }) => {
        const created = node({ id: `n${nodes.length}`, ...input })
        nodes.push(created)
        return created
      },
      connectNodes: (sourceNodeId: string, targetNodeId: string) => {
        edges.push({ id: `e${edges.length}`, source: sourceNodeId, target: targetNodeId, mode: 'reference' })
      },
      updateNode: (id: string, patch: Partial<GenerationCanvasNode>) => {
        const index = nodes.findIndex((item) => item.id === id)
        nodes[index] = { ...nodes[index], ...patch }
      },
      selectNodes: () => undefined,
    }

    expect(deriveLinkedMarkdownPromptNodes(store, 'md', { kind: 'image', aspectRatio: '21:9' })).toMatchObject({
      created: 1,
      reused: 0,
    })
    expect(nodes[2]).toMatchObject({ kind: 'image', prompt: '雨夜街道', meta: { aspect_ratio: '21:9' } })
    expect(deriveLinkedMarkdownPromptNodes(store, 'md', { kind: 'image', aspectRatio: '21:9' })).toMatchObject({
      created: 0,
      reused: 1,
    })
  })
})
