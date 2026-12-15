import { describe, expect, it, vi } from 'vitest'
import { createMcpProtocol, type McpTransport } from './mcpProtocol'

// Phase 4 工具桥：Hermes 经 oxlyc MCP 自动铺画布草稿节点（图片/视频）。
// 验证 create_image_node / create_video_node 的 build 逻辑：
//  - 图片提示词 / 推荐模型 / 画面比例 / 分辨率 / 参考图 / 节点位置 → 全部落到 canvas.addNodes 入参；
//  - 只建草稿节点（不调 generate、不走 API、不扣费）——build 出的 method 是 canvas.addNodes。

type RpcMessage = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code?: number; message?: string } }

class CanvasNodeHarness {
  readonly invoke = vi.fn(async (method: string, params: Record<string, unknown>) => {
    if (method === 'canvas.scene') return { placed: ['diagram'] }
    if (method === 'canvas.addNodes') {
      const nodes = Array.isArray(params.nodes) ? params.nodes : []
      return { ids: nodes.map(() => `node-${Math.random().toString(36).slice(2)}`), cancelled: false }
    }
    if (method === 'canvas.addAssetGroups') {
      const groups = Array.isArray(params.groups) ? params.groups as Array<{ name?: string; nodes?: unknown[] }> : []
      return { groups: groups.map((group, index) => ({ groupId: `group-${index + 1}`, name: group.name, nodeIds: (group.nodes || []).map((_, nodeIndex) => `node-${index + 1}-${nodeIndex + 1}`) })) }
    }
    throw new Error(`意外的 invoke: ${method}`)
  })
  private protocol: ReturnType<typeof createMcpProtocol>
  private queue: RpcMessage[] = []
  private waiters: Array<(msg: RpcMessage) => void> = []

  constructor(canvasTaskAuthorization = false) {
    const transport: McpTransport = {
      canvasTaskAuthorization,
      send: (message) => {
        const msg = message as RpcMessage
        const waiter = this.waiters.shift()
        if (waiter) waiter(msg)
        else this.queue.push(msg)
      },
      invoke: this.invoke,
      isAppOpen: () => true,
    }
    this.protocol = createMcpProtocol(transport)
  }

  private next(timeoutMs = 5000): Promise<RpcMessage> {
    const queued = this.queue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('等待 MCP 消息超时')), timeoutMs)
      this.waiters.push((msg) => { clearTimeout(timer); resolve(msg) })
    })
  }

  async call(id: number, method: string, params?: Record<string, unknown>): Promise<RpcMessage> {
    this.protocol.handleIncoming({ jsonrpc: '2.0', id, method, params })
    const res = await this.next()
    expect(res.id).toBe(id)
    return res
  }
}

async function listTools(h: CanvasNodeHarness): Promise<Array<{ name: string; description?: string; inputSchema?: { required?: string[] } }>> {
  await h.call(1, 'initialize', { protocolVersion: '2025-11-25', capabilities: {} })
  const res = await h.call(2, 'tools/list')
  return (res.result as { tools: Array<{ name: string; description?: string; inputSchema?: { required?: string[] } }> }).tools
}

it('exposes prompt references to canvas assistants and forwards the chosen prompt nodes to generation', async () => {
  const h = new CanvasNodeHarness(true)
  const tools = await listTools(h)
  expect(tools.find(tool => tool.name === 'oxlyc_generate')?.inputSchema).toMatchObject({
    properties: { assetReference: { required: ['name', 'description', 'nodeIds'] } },
  })
  h.invoke.mockResolvedValueOnce({ placed: ['asset'] })
  const assetReference = { name: '怀表', description: '银壳，表盖磨损', nodeIds: ['shot'] }
  const args = { projectId: 'project', intent: 'image', prompt: '怀表特写', modelKey: 'image', vendor: 'fixture', assetReference }
  await h.call(3, 'tools/call', { name: 'oxlyc_generate', arguments: args })
  expect(h.invoke).toHaveBeenCalledWith('generate', expect.objectContaining(args))
})

it('advertises and passes typed shot positions through the Hermes MCP draft tool and rejects unbound or media-tag cues', async () => {
  expect((await listTools(new CanvasNodeHarness())).some(tool => tool.name === 'oxlyc_scene_canvas')).toBe(false)
  const h = new CanvasNodeHarness(true)
  const tools = await listTools(h)
  expect(tools.find(tool => tool.name === 'oxlyc_scene_canvas')?.inputSchema).toMatchObject({
    properties:{drafts:{items:{properties:{shotBlockingCue:{properties:{actors:{minItems:0,items:{required:['name','color','position']}}}}}}}}})
  const cue = {actors:[{name:'NOAH',color:'红色',position:'场地左侧',facing:'球门'}],appliesTo:'碰手套结束'}
  const draft = {kind:'image',key:'N01',title:'站位',prompt:'门前线稿',blockingForVideoNodeId:'video',shotBlockingCue:cue}
  const params = {projectId:'test',action:'place',scene:'fixture',drafts:[draft]}
  const call = (id:number, data:unknown) => h.call(id,'tools/call',{name:'oxlyc_scene_canvas',arguments:data})
  expect((await call(3,params)).result).not.toHaveProperty('isError',true)
  expect(h.invoke).toHaveBeenCalledWith('canvas.scene',{projectId:'test',request:{action:'place',scene:'fixture',drafts:[draft]}})
  const empty = {...draft,shotBlockingCue:{actors:[],appliesTo:'空冰场'}}
  expect((await call(4,{...params,drafts:[empty]})).result).not.toHaveProperty('isError',true)
  expect(h.invoke).toHaveBeenLastCalledWith('canvas.scene',{projectId:'test',request:{action:'place',scene:'fixture',drafts:[empty]}})
  for (const invalid of [{...draft,blockingForVideoNodeId:undefined},
    {...draft,shotBlockingCue:{actors:[{name:'NOAH',color:'红色',position:'@[asset:diagram]'}]}}]) {
    expect((await call(5,{...params,drafts:[invalid]})).result).toMatchObject({isError:true})
  }
  for (const [expected,actor] of [['姓名重复',{name:' no Ah ',color:'蓝'}],['线色重复',{name:'ADRIAN',color:' 红 '}]] as const) {
    const invalid = {...draft,shotBlockingCue:{actors:[...cue.actors,{...actor,position:'右侧'}]}}
    expect((await call(6,{...params,drafts:[invalid]})).result).toMatchObject({isError:true,content:[{text:expect.stringContaining(expected)}]})
  }
  expect(h.invoke).toHaveBeenCalledTimes(2)
})

describe('oxlyc-mcp · Phase 4 画布草稿节点工具', () => {
  it('tools/list 暴露 oxlyc_create_image_node / oxlyc_create_video_node，且必需 prompt', async () => {
    const h = new CanvasNodeHarness()
    const tools = await listTools(h)
    const image = tools.find((t) => t.name === 'oxlyc_create_image_node')
    const video = tools.find((t) => t.name === 'oxlyc_create_video_node')
    expect(image).toBeTruthy()
    expect(video).toBeTruthy()
    expect(image?.inputSchema?.required).toContain('projectId')
    expect(image?.inputSchema?.required).toContain('prompt')
    expect(video?.inputSchema?.required).toContain('projectId')
    expect(video?.inputSchema?.required).toContain('prompt')
    // 草稿节点工具绝不能是只读标注（它们是写画布操作，但免费可撤——由 Hermes 网关直放行）。
    expect(image?.description).toContain('只建草稿不调 API、不扣费')
    expect(video?.description).toContain('只建草稿不调 API、不扣费')
  })

  it('oxlyc_create_image_node → canvas.addNodes，铺满图片提示词/模型/比例/分辨率/参考图/位置', async () => {
    const h = new CanvasNodeHarness()
    await listTools(h)
    const res = await h.call(3, 'tools/call', {
      name: 'oxlyc_create_image_node',
      arguments: {
        projectId: 'p1',
        prompt: '夕阳下的海边，人物剪影',
        title: '镜头 1',
        modelKey: 'seedance-2',
        aspectRatio: '16:9',
        width: 1280,
        height: 720,
        references: ['oxlyc-local://ref.png'],
        x: 120,
        y: 240,
      },
    })
    const call = h.invoke.mock.calls[0]
    expect(call[0]).toBe('canvas.addNodes')
    const args = call[1] as { projectId: string; nodes: Array<Record<string, unknown>> }
    expect(args.projectId).toBe('p1')
    const node = args.nodes[0]
    expect(node.kind).toBe('image')
    expect(node.prompt).toBe('夕阳下的海边，人物剪影')
    expect(node.title).toBe('镜头 1')
    expect(node.modelKey).toBe('seedance-2')
    expect(node.x).toBe(120)
    expect(node.y).toBe(240)
    expect(node.references).toEqual(['oxlyc-local://ref.png'])
    expect(node.params).toEqual({ aspect_ratio: '16:9', width: 1280, height: 720 })
    // 成功返回节点 id
    const result = res.result as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0].text).ids).toHaveLength(1)
    // 只调了 canvas.addNodes，没调 generate（不扣费）
    expect(h.invoke.mock.calls.map((c) => c[0])).toEqual(['canvas.addNodes'])
  })

  it('oxlyc_create_asset_groups → 原子资产组方法，保留幂等键、资产类型和独立提示词', async () => {
    const h = new CanvasNodeHarness()
    const tools = await listTools(h)
    const tool = tools.find((item) => item.name === 'oxlyc_create_asset_groups')
    expect(tool?.inputSchema?.required).toEqual(expect.arrayContaining(['projectId', 'groups']))
    const res = await h.call(3, 'tools/call', {
      name: 'oxlyc_create_asset_groups',
      arguments: {
        projectId: 'p1',
        groups: [{
          name: '张三', groupKey: 'root-1:character:张三', assetType: 'character',
          nodes: [{ assetId: 'brief-1:character:张三:turnaround', title: '张三｜人物三视图', prompt: '完整三视图提示词', modelKey: 'soul-2', params: { aspect_ratio: '3:2' } }],
        }],
      },
    })
    expect(h.invoke).toHaveBeenCalledTimes(1)
    expect(h.invoke.mock.calls[0][0]).toBe('canvas.addAssetGroups')
    expect(h.invoke.mock.calls[0][1]).toMatchObject({ projectId: 'p1', groups: [{ name: '张三', assetType: 'character' }] })
    const result = res.result as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0].text).groups[0]).toMatchObject({ groupId: 'group-1', nodeIds: ['node-1-1'] })
  })

  it('oxlyc_create_video_node → canvas.addNodes，铺视频提示词/模型/比例/分辨率/时长', async () => {
    const h = new CanvasNodeHarness()
    await listTools(h)
    const res = await h.call(3, 'tools/call', {
      name: 'oxlyc_create_video_node',
      arguments: {
        projectId: 'p1',
        prompt: '雨夜街头，霓虹倒影，慢镜头',
        title: '镜头 2',
        modelKey: 'kling-2',
        aspectRatio: '9:16',
        width: 720,
        height: 1280,
        duration: 5,
        references: ['oxlyc-local://ref2.png'],
      },
    })
    const call = h.invoke.mock.calls[0]
    expect(call[0]).toBe('canvas.addNodes')
    const node = (call[1] as { nodes: Array<Record<string, unknown>> }).nodes[0]
    expect(node.kind).toBe('video')
    expect(node.prompt).toBe('雨夜街头，霓虹倒影，慢镜头')
    expect(node.modelKey).toBe('kling-2')
    expect(node.params).toEqual({ aspect_ratio: '9:16', width: 720, height: 1280, duration: 5 })
    expect(node.references).toEqual(['oxlyc-local://ref2.png'])
    const result = res.result as { content: Array<{ text: string }> }
    expect(JSON.parse(result.content[0].text).ids).toHaveLength(1)
  })

  it('可选字段缺省：不传比例/分辨率/参考图 → params 与 references 不出现', async () => {
    const h = new CanvasNodeHarness()
    await listTools(h)
    await h.call(3, 'tools/call', {
      name: 'oxlyc_create_image_node',
      arguments: { projectId: 'p1', prompt: '纯文字描述' },
    })
    const node = (h.invoke.mock.calls[0][1] as { nodes: Array<Record<string, unknown>> }).nodes[0]
    expect(node.params).toBeUndefined()
    expect(node.references).toBeUndefined()
    expect(node.modelKey).toBeUndefined()
  })

  it('oxlyc_add_nodes 透传 modelKey / params / x / y（扩展字段进 canvas.addNodes）', async () => {
    const h = new CanvasNodeHarness()
    await listTools(h)
    await h.call(3, 'tools/call', {
      name: 'oxlyc_add_nodes',
      arguments: {
        projectId: 'p1',
        nodes: [
          {
            kind: 'video',
            title: '镜头 3',
            prompt: '草原奔跑',
            modelKey: 'seedance-2',
            params: { aspect_ratio: '21:9', duration: 8 },
            x: 30,
            y: 90,
          },
        ],
      },
    })
    const node = (h.invoke.mock.calls[0][1] as { nodes: Array<Record<string, unknown>> }).nodes[0]
    expect(node.modelKey).toBe('seedance-2')
    expect(node.params).toEqual({ aspect_ratio: '21:9', duration: 8 })
    expect(node.x).toBe(30)
    expect(node.y).toBe(90)
  })
})
