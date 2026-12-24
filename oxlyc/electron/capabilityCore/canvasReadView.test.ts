import { describe, expect, it, vi } from 'vitest'
import { addNodes, emptyCanvasSnapshot, readCanvas } from './canvasGraph'
import { canvasReadView } from './canvasReadView'
import { createMcpProtocol } from './mcpProtocol'

function fixture() {
  const built = addNodes(emptyCanvasSnapshot(), Array.from({ length: 20 }, (_, i) => ({
    kind: 'text', title: `镜${i + 1}`, prompt: `镜${i + 1}原文\n` + '女人蹲在地上大哭。\n"原句"😀'.repeat(450),
  })))
  return readCanvas(built.snapshot)
}

describe('MCP canvas overview and exact target prompts', () => {
  it('returns saved generation controls on the requested node only and keeps unrelated metadata private', () => {
    const snapshot = emptyCanvasSnapshot()
    const params = { aspect_ratio: '16:9', duration: '5', width: 1280, height: 720, fps: 24, seed: 0, resolution: '720p' }
    snapshot.nodes.push({ id: 'video', kind: 'video', title: '视频', position: { x: 0, y: 0 },
      meta: { ...params, steps: Infinity, cfgScale: { value: 1 }, privateNotes: 'private', crewHistory: 'original' } })
    const canvas = readCanvas(snapshot, 'video')
    const inspected = canvasReadView(canvas, { nodeId: 'video' })
    expect(inspected).toMatchObject({ nodeId: 'video', params })
    expect(JSON.stringify(inspected)).not.toMatch(/private|crewHistory|cfgScale|steps/u)
    expect(readCanvas(snapshot).nodes[0]).not.toHaveProperty('params')
    expect(JSON.stringify(canvasReadView(canvas, {}))).not.toContain('aspect_ratio')
  })

  it('reads the visible text document through the native tool even with an empty writing prompt', async () => {
    const snapshot = emptyCanvasSnapshot()
    snapshot.nodes.push({ id: 'selected', kind: 'text', title: '文本', position: { x: 0, y: 0 }, prompt: '',
      contentJson: { type: 'doc', content: [
        { type: 'paragraph', content: [{ type: 'text', text: '窗外' }, { type: 'text', text: '有星光。', marks: [{ type: 'bold' }] },
          { type: 'hardBreak' }, { type: 'text', text: '她转过头。' }] },
        { type: 'paragraph', content: [{ type: 'text', text: '镜头停住。' }] },
      ] } })
    const original = structuredClone(snapshot)
    const body = '窗外有星光。\n她转过头。\n镜头停住。'
    const replies: unknown[] = []
    const protocol = createMcpProtocol({ send: msg => replies.push(msg), nativeCanvasOverview: true,
      invoke: async () => readCanvas(snapshot), isAppOpen: () => true })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'oxlyc_read_canvas', arguments: { projectId: 'p', nodeId: 'selected' },
    } })
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    const reply = replies[0] as { result: { content: { text: string }[] } }
    expect(JSON.parse(reply.result.content[0].text)).toMatchObject({ prompt: body, totalCharacters: body.length, complete: true })
    expect(canvasReadView(readCanvas(snapshot), {}, { nativeOverview: true })).toMatchObject({
      nodes: [{ promptCharacters: body.length, prompt: body.replaceAll('\n', ' ') }],
    })
    expect(snapshot).toEqual(original)
  })
  it('preserves the exact original Markdown until the document is edited, including an explicit clear', () => {
    const prompt = '\n# 场次一\r\n\r\n**旧稿**\n第二行\n'
    const { snapshot } = addNodes(emptyCanvasSnapshot(), [{ kind: 'text', prompt }])
    expect(readCanvas(snapshot).nodes[0].prompt).toBe(prompt)
    snapshot.nodes[0].contentJson = { type: 'doc', content: [{ type: 'paragraph' }] }
    expect(readCanvas(snapshot).nodes[0].prompt).toBe('')
    delete snapshot.nodes[0].contentJson
    expect(readCanvas(snapshot).nodes[0].prompt).toBe(prompt)
  })
  it('gives the assistant the same shot usages as the selected node, including an @ with its line cut', () => {
    const diagram='file:///blocking.png'
    const snapshot=emptyCanvasSnapshot()
    snapshot.nodes=[
      {id:'v',kind:'video',title:'N14',position:{x:0,y:0},prompt:'[素材引用]\n结束站位图：@[asset:'+encodeURIComponent(diagram)+']'},
      {id:'i',kind:'image',title:'站位',position:{x:0,y:0},meta:{sceneDraftKey:'shot-blocking:v',blockingForVideoNodeId:'v'},
        result:{type:'image',id:'r',url:diagram}},
    ]
    for(const nodeId of ['v','i']) {
      const canvas=readCanvas(snapshot,nodeId)
      expect(canvasReadView(canvas,{nodeId})).toMatchObject({shotBlockingUsages:[
        {role:'end',imageId:'i',videoId:'v',historical:false,fileUrl:diagram},
      ]})
      expect(canvasReadView(canvas,{})).not.toHaveProperty('shotBlockingUsages')
    }
  })
  it('returns all 94 realistic layout records in one native page while keeping public pages small', () => {
    const snapshot = addNodes(emptyCanvasSnapshot(), Array.from({ length: 94 }, (_, i) => ({
      kind: i % 3 ? 'image' : 'text', title: `镜头${i + 1}：庭院对话与人物素材`, prompt: '不可覆盖的原始正文。'.repeat(400),
    }))).snapshot
    snapshot.nodes.forEach((node, i) => {
      node.position = { x: i * 460, y: i % 6 * 360 }; node.size = { width: 340 + i, height: 280 + i }
      node.categoryId = i % 2 ? 'characters' : 'shots'; node.groupId = i < 4 ? 'existing-group' : undefined; node.locked = i === 2
    })
    snapshot.groups = [{ id: 'existing-group', name: '已有组', categoryId: 'shots', nodeIds: snapshot.nodes.slice(0, 4).map(node => node.id), createdAt: 1, updatedAt: 1 }]
    const canvas = readCanvas(snapshot), before = structuredClone(canvas)
    const native = canvasReadView(canvas, {}, { nativeOverview: true })
    const normal = canvasReadView(canvas, {})
    if (!('nodes' in native) || !('nodes' in normal)) throw new Error('expected overviews')
    expect(native.nodes).toHaveLength(94); expect(native.nextOffset).toBeNull()
    expect(native).toMatchObject({ totalNodes: 94, promptsLoaded: false })
    expect(native.nodes.map(node => ({ ...node, prompt: undefined, promptCharacters: undefined, promptIsSummary: undefined })))
      .toEqual(normalizeLayout(canvas))
    expect(native.nodes.every(node => node.prompt.length <= 60 && node.promptIsSummary)).toBe(true)
    expect(native.groups[0]).toMatchObject({ categoryId: 'shots', nodeCount: 4 })
    expect(Buffer.byteLength(JSON.stringify(native))).toBeLessThan(64 * 1024)
    expect(normal.nodes.length).toBeLessThan(10); expect(canvas).toEqual(before)
  })
  it('keeps bounded native pagination discoverable and exact target versions unchanged', () => {
    const canvas = fixture(); canvas.nodes = Array.from({ length: 410 }, (_, i) => ({ ...canvas.nodes[i % 20], id: `node-${i}` }))
    const ids: string[] = []
    let offset: number | null = 0
    do {
      const view = canvasReadView(canvas, { offset }, { nativeOverview: true })
      if (!('nodes' in view)) throw new Error('expected overview')
      expect(view.nodes.length).toBeLessThanOrEqual(200); ids.push(...view.nodes.map(node => node.id)); offset = view.nextOffset
    } while (offset !== null)
    expect(ids).toEqual(canvas.nodes.map(node => node.id))
    const args = { nodeId: canvas.nodes[0].id }
    expect(canvasReadView(canvas, args, { nativeOverview: true })).toEqual(canvasReadView(canvas, args))
    expect(() => canvasReadView(canvas, { ...args, promptOffset: 3000 }, { nativeOverview: true })).toThrow('version')
  })
  it('keeps the same advertised tools while choosing the native overview only on the host transport', async () => {
    const canvas = fixture()
    const call = (nativeCanvasOverview: boolean, method: string, params = {}): Promise<{ result: { tools?: unknown[]; content?: { text: string }[] } }> => new Promise(resolve => {
      const protocol = createMcpProtocol({ send: message => resolve(message as never), invoke: async () => canvas,
        isAppOpen: () => true, nativeCanvasOverview })
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method, params })
    })
    const publicTools = await call(false, 'tools/list'), nativeTools = await call(true, 'tools/list')
    expect(nativeTools.result.tools).toEqual(publicTools.result.tools)
    const params = { name: 'oxlyc_read_canvas', arguments: { projectId: 'p', nativeCanvasOverview: true } }
    const normal = JSON.parse((await call(false, 'tools/call', params)).result.content![0].text)
    const native = JSON.parse((await call(true, 'tools/call', params)).result.content![0].text)
    expect(normal).toEqual(canvasReadView(canvas, params.arguments))
    expect(normal.promptsLoaded).toBeUndefined(); expect(native.promptsLoaded).toBe(false)
    expect(native.nodes).toHaveLength(20); expect(normal.nodes.length).toBeLessThan(10)
  })
  it('bounds large overviews and lets every node be found through pagination', () => {
    const canvas = fixture()
    const ids: string[] = []
    let offset: number | null = 0
    do {
      const view = canvasReadView(canvas, { offset })
      if (!('nodes' in view)) throw new Error('expected overview')
      expect(JSON.stringify(view).length).toBeLessThan(6000)
      expect(view.nodes.every((node) => node.prompt.length <= 60 && node.promptIsSummary)).toBe(true)
      ids.push(...view.nodes.map((node) => node.id))
      offset = view.nextOffset
    } while (offset !== null)
    expect(ids).toEqual(canvas.nodes.map((node) => node.id))
  })
  it('reads only mirror 5 and reconstructs its exact full text without modifying the canvas', () => {
    const canvas = fixture()
    const original = structuredClone(canvas)
    const node = canvas.nodes[4]
    let promptOffset: number | null = 0
    let version: string | undefined
    let text = ''
    do {
      const view = canvasReadView(canvas, { nodeId: node.id, promptOffset, version })
      if (!('prompt' in view)) throw new Error('expected prompt')
      expect(JSON.stringify(view).length).toBeLessThan(6000)
      text += view.prompt
      version = view.version
      promptOffset = view.nextOffset
    } while (promptOffset !== null)
    expect(text).toBe(node.prompt)
    expect(canvas).toEqual(original)
    canvas.nodes[4].prompt += 'changed'
    expect(() => canvasReadView(canvas, { nodeId: node.id, promptOffset: 3000, version })).toThrow('提示词已变化')
  })
  it('handles empty prompts and rejects invalid nodes, offsets and unversioned continuations', () => {
    const canvas = fixture()
    canvas.nodes[0].prompt = ''
    expect(canvasReadView(canvas, { nodeId: canvas.nodes[0].id })).toMatchObject({ prompt: '', complete: true, nextOffset: null })
    expect(() => canvasReadView(canvas, { nodeId: 'missing' })).toThrow('节点不存在')
    expect(() => canvasReadView(canvas, { offset: -1 })).toThrow('非负整数')
    expect(() => canvasReadView(canvas, { nodeId: canvas.nodes[1].id, promptOffset: 2 })).toThrow('version')
  })
  it('passes the target node ID through the MCP entry point to locate its canvas before reading the selected page', async () => {
    const canvas = fixture()
    const replies: unknown[] = []
    const invoke = vi.fn(async () => canvas)
    const protocol = createMcpProtocol({ send: (message) => replies.push(message), invoke, isAppOpen: () => true })
    protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
      name: 'oxlyc_read_canvas', arguments: { projectId: 'p', nodeId: canvas.nodes[5].id },
    } })
    await vi.waitFor(() => expect(replies).toHaveLength(1))
    const reply = replies[0] as { result: { content: { text: string }[] } }
    expect(JSON.parse(reply.result.content[0].text)).toMatchObject({ nodeId: canvas.nodes[5].id, complete: false })
    expect(invoke).toHaveBeenCalledExactlyOnceWith('canvas.read', { projectId: 'p', nodeId: canvas.nodes[5].id })
  })
})

function normalizeLayout(canvas: ReturnType<typeof readCanvas>) {
  return canvas.nodes.map(node => ({
    id: node.id, kind: node.kind, title: node.title.slice(0, 200), status: node.status,
    position: node.position, size: node.size, locked: node.locked, categoryId: node.categoryId, groupId: node.groupId,
    prompt: undefined, promptCharacters: undefined, promptIsSummary: undefined,
  }))
}
