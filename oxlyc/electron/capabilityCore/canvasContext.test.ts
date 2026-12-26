import { describe, expect, it, vi } from 'vitest'
import { buildCanvasReadArgs } from '../shared/canvasContext'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { canvasContextResult, readCanvasContext } from './canvasContext'
import { readCanvas, type CanvasSnapshot } from './canvasGraph'
import { canvasPromptVersion } from './canvasReadView'
import { canvasRevision } from './canvasRevision'
import { updateCanvasTargetChoices } from './canvasTargetChoices'
import { dispatch } from './dispatcher'
import { createMcpProtocol } from './mcpProtocol'

function scene(): CanvasSnapshot {
  return {
    capabilityCanvasId: 'scene', capabilityCategoryId: 'shots', capabilitySceneName: '雨夜',
    capabilitySession: { selectedNodeIds: ['v', 'a', 'gone'], canUndo: true, canRedo: false },
    nodes: [
      { id: 'a', kind: 'text', title: 'Rain 2', prompt: '草稿', position: { x: 0, y: 0 },
        contentJson: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '编辑器里的雨夜' }] }] } },
      { id: 'v', kind: 'video', title: 'Rain', prompt: '未请求的正文', status: 'running', groupId: 'g',
        position: { x: 80, y: 120 }, meta: { apiKey: '私人数据' } },
      { id: 'i', kind: 'image', title: 'RAIN', position: { x: 20, y: 10 }, categoryId: 'assets',
        locked: true, result: { url: 'file:///secret.jpg', type: 'image' } },
      { id: 'f', kind: 'image', title: '失败', position: { x: 0, y: 10 },
        result: { downloadStatus: 'failed', url: 'file:///missing.jpg', type: 'image' } },
    ],
    edges: [{ id: '1', source: 'a', target: 'v' }, { id: '2', source: 'i', target: 'v' }],
  }
}

function page(doc: CanvasSnapshot, context: Record<string, unknown> = {}) {
  const result = canvasContextResult(readCanvasContext(doc, { projectId: 'p', context }))
  if (result.unchanged) throw new Error('expected a page')
  return result
}

describe('filtered canvas context and update checks', () => {
  it('locates generation references without exposing metadata or treating a node as proof of delivery', () => {
    const doc = scene()
    const query = { hasGenerationTask: true, status: 'running' }
    const before = page(doc, query)
    expect(before.matched).toBe(0)
    doc.nodes[1].meta = { capabilityGenerationId: 'generation-sensitive', providerTaskId: 'secret' }
    doc.nodes[2].meta = { capabilityGenerationId: '../malformed' }
    const found = page(doc, { ...query, since: before.viewToken })
    expect(found.nodes.map(n => n.id)).toEqual(['v'])
    expect(found.instruction).toContain('勿重复生成')
    expect(JSON.stringify(found)).not.toMatch(/generation-sensitive|secret|capabilityGenerationId|providerTaskId/)
    expect(page(doc, { hasGenerationTask: false }).nodes.map(n => n.id)).toEqual(['a', 'i', 'f'])
    expect(page(doc, { hasGenerationTask: true, selectedOnly: true, kind: 'image' }).matched).toBe(0)
    expect(() => page(doc, { hasGenerationTask: 'true' })).toThrow()
  })

  it('matches actual usable results, not failed downloads, and projects only explicitly requested fields', () => {
    const doc = scene()
    const before = structuredClone(doc)
    const first = page(doc)
    expect(first).toMatchObject({
      revision: canvasRevision(doc), totalNodes: 4, totalEdges: 2, selectedCount: 2,
      selectionSource: 'live', canUndo: true, canRedo: false, activeCategoryId: 'shots',
      byKind: [{ name: 'image', count: 2 }, { name: 'text', count: 1 }, { name: 'video', count: 1 }],
    })
    expect(JSON.stringify(first)).not.toMatch(/私人数据|正文|草稿|编辑器|file:|position|meta/)
    expect(page(doc, { hasResult: true, locked: true, categoryId: 'assets' }).nodes.map(n => n.id)).toEqual(['i'])
    expect(page(doc, { kind: 'image', hasResult: false }).nodes.map(n => n.id)).toEqual(['f'])
    expect(page(doc, { status: 'running', kind: 'video', groupId: 'g' }).nodes.map(n => n.id)).toEqual(['v'])
    expect(page(doc, { selectedOnly: true }).nodes.map(n => n.id)).toEqual(['v', 'a'])
    const verified = page(doc, { nodeIds: ['v', 'gone', 'a', 'a'], include: ['version', 'promptSummary', 'edges', 'layout'] })
    expect(verified).toMatchObject({ missingNodeIds: ['gone'], matched: 2, nodes: [
      { id: 'v', inputs: { count: 2, nodeIds: ['a', 'i'] }, position: { x: 80, y: 120 } },
      { id: 'a', promptSummary: '编辑器里的雨夜', version: canvasPromptVersion('编辑器里的雨夜'), outputs: { nodeIds: ['v'] } },
    ] })
    expect(doc).toEqual(before)
  })

  it('honors exact-first matching, keeps tied choices and does not let a filtered page clear a tie', () => {
    const doc = scene()
    const search = { query: 'rain' }
    const result = page(doc, search)
    expect(result.nodes.map(n => n.id)).toEqual(['v', 'i', 'a'])
    expect(result.exactCount).toBe(2)
    expect(result.instruction).toContain('同名')
    const ties = updateCanvasTargetChoices(undefined, { context: search }, result)
    expect(ties).toMatchObject([{ canvasId: 'scene', nodes: [{ id: 'v' }, { id: 'i' }] }])
    const narrowed = { ...search, kind: 'image' }
    expect(updateCanvasTargetChoices(ties, { context: narrowed }, page(doc, narrowed))).toEqual(ties)
  })

  it('does not carry IDs from a saved or unrelated selection into a background canvas', () => {
    const doc = scene()
    delete doc.capabilitySession
    doc.selectedNodeIds = ['i']
    expect(page(doc, { selectedOnly: true })).toMatchObject({ selectionSource: 'unavailable', nodes: [] })
    expect(readCanvasContext(doc, { expectedCanvasId: 'other', context: { selectedOnly: true } }, ['v']))
      .toMatchObject({ selectionSource: 'unavailable', nodes: [] })
  })

  it('binds pagination and polling to the project, graph, session and filters', () => {
    const doc = scene()
    const first = page(doc, { limit: 2 })
    const query = { limit: 2, cursor: first.nextCursor }
    expect(page(doc, query)).toMatchObject({ nodes: [{ id: 'i' }, { id: 'f' }], nextCursor: null })
    expect(() => page(doc, { ...query, kind: 'video' })).toThrow('cursor')
    expect(() => readCanvasContext(doc, { projectId: 'other', context: query })).toThrow('cursor')
    const poll = { projectId: 'p', context: { since: first.viewToken, limit: 2 } }
    expect(readCanvasContext(doc, poll)).toEqual({
      view: 'context', unchanged: true, revision: first.revision, viewToken: first.viewToken, targetCanvasId: 'scene',
    })
    doc.capabilitySession!.selectedNodeIds = ['a']
    expect(() => page(doc, query)).toThrow('cursor')
    expect(readCanvasContext(doc, poll)).toMatchObject({ unchanged: false, selectedCount: 1, revision: first.revision })
    doc.capabilitySession!.selectedNodeIds = ['v', 'a', 'gone']
    doc.nodes[2].title = 'Changed'
    expect(() => page(doc, query)).toThrow('cursor')
    expect(page(doc).revision).not.toEqual(first.revision)
  })

  it('keeps dense, long-identifier pages bounded and covers every item once', () => {
    const doc = scene()
    doc.nodes = Array.from({ length: 130 }, (_, i) => ({
      id: String(i) + 'n'.repeat(250), kind: 'image', title: '超长标题'.repeat(100), position: { x: i, y: 0 },
    }))
    doc.edges = doc.nodes.flatMap(node => doc.nodes.slice(0, 10).map(other => ({
      id: node.id + other.id, source: node.id, target: other.id,
    })))
    const ids = []
    let cursor: string | null = null
    do {
      const result = page(doc, { include: ['edges'], limit: 50, cursor: cursor ?? undefined })
      expect(Buffer.byteLength(JSON.stringify(result))).toBeLessThan(18 * 1024)
      expect(result.nodes[0].outputs).toMatchObject({ count: 10, nodeIds: doc.nodes.slice(0, 6).map(n => n.id) })
      ids.push(...result.nodes.map(n => n.id))
      cursor = result.nextCursor
    } while (cursor)
    expect(ids).toEqual(doc.nodes.map(n => n.id))
  })

  it('rejects invalid selectors, mixed modes, raw legacy results and unexpected metadata', () => {
    for (const context of [null, [], { limit: 51 }, { kind: 1 }, { include: ['meta'] }, { nodeIds: [] }, { query: '' },
      { custom: true }, { cursor: 'untrusted' }, { cursor: 'a'.repeat(64) + '.1', since: 'a'.repeat(64) }]) {
      expect(() => buildCanvasReadArgs({ context })).toThrow()
    }
    expect(() => buildCanvasReadArgs({ nodeId: 'a', context: {} })).toThrow('nodeId')
    expect(() => canvasContextResult(readCanvas(scene()))).toThrow('context')
    const result = page(scene())
    const extra = { ...result, path: 'secret', nodes: result.nodes.map(n => ({ ...n, prompt: 'secret', meta: { path: 'secret' } })) }
    expect(canvasContextResult(extra)).toEqual(result)
  })

  it('keeps real turn IDs when foreground selection changes and rejects late calls', async () => {
    const doc = scene()
    const scope = { projectId: 'p', canvasId: 'scene', threadId: 'context' }
    const stop = beginCanvasAssistantTurn({ ...scope, agent: 'hermes', selectedNodeIds: ['i'] })
    const params = scopedCanvasParams(scope, 'canvas.read', { context: { selectedOnly: true } })
    const gateway = { readDoc: vi.fn(async () => doc), apply: vi.fn(), confirmPlan: vi.fn(), confirmSpend: vi.fn() }
    const ctx = { makeGateway: () => gateway, runTask: vi.fn() }
    try {
      expect(await dispatch('canvas.read', params, ctx)).toMatchObject({ selectionSource: 'turn', nodes: [{ id: 'i' }] })
      expect(gateway.readDoc).toHaveBeenCalledWith('scene', { forContext: true })
      expect(gateway.apply).not.toHaveBeenCalled()
    } finally { stop() }
    await expect(dispatch('canvas.read', params, ctx)).rejects.toThrow('过期')
  })

  it('executes a filtered public MCP call through the dispatcher and refuses a legacy raw RPC reply', async () => {
    const doc = scene()
    const gateway = { readDoc: vi.fn(async () => doc), apply: vi.fn(), confirmPlan: vi.fn(), confirmSpend: vi.fn() }
    const ctx = { makeGateway: () => gateway, runTask: vi.fn() }
    const call = (raw: boolean) => new Promise<{ isError?: boolean; content: { text: string }[] }>(resolve => {
      const protocol = createMcpProtocol({
        send: message => resolve((message as { result: never }).result), isAppOpen: () => true,
        invoke: async (method, params) => raw ? readCanvas(doc) : dispatch(method, params, ctx),
      })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
        name: 'oxlyc_read_canvas', arguments: { projectId: 'p', context: { status: 'running' } },
      } })
    })
    expect(JSON.parse((await call(false)).content[0].text)).toMatchObject({ matched: 1, nodes: [{ id: 'v' }] })
    const fallback = await call(true)
    expect(fallback.isError).toBe(true)
    expect(JSON.stringify(fallback)).not.toContain('未请求的正文')
  })
})
