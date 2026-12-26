import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { startRpcServer, type RpcServerHandle } from './rpcServer'
import { ensureToken } from './security'
import { projectDirById, readProject, saveProject } from '../projects/repository'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { handleCapabilityApply } from '../../src/workbench/capability/capabilityApplyHandler'

const tempRoots: string[] = []
let mockedDocumentsRoot = ''
let mockedUserDataRoot = ''
let server: RpcServerHandle | null = null
let token = ''
let openProjectId = ''
// 模拟渲染层在线 + 付费确认应答（测 hybrid 网关：窗口活着但项目没在前台）。
let rendererUp = false
let spendReply: { confirmed?: boolean } = { confirmed: true }
let planReply = true
let rendererOps: string[] = []
// 捕获最后一次 runTask 请求,断言 grantId 是否随请求下传(=付费确认是否真路由+铸令牌)。
let lastRunTaskReq: { extras?: Record<string, unknown> } | null = null
let beforeTaskCompletes: (() => void) | undefined
let afterBackgroundPlan: (() => void) | undefined

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => (name === 'documents' ? mockedDocumentsRoot : mockedUserDataRoot),
    getAppPath: () => process.cwd(),
  },
}))

// Hermes 网关（X-Hermes-oxlyc-Tools）把 canvas 读写转渲染层（app 开着实时刷画布）；
// hybrid 网关读写应走盘,绝不该把 canvas.* 转给渲染层。用一个内存快照区分：
// Hermes 网关测试的 canvas.read-doc / canvas.apply 有真实 store 语义（落进画布），
// hybrid 命中 canvas.* 即失败（见 hybrid 测试注释）。
let rendererCanvasSnapshot: { nodes: unknown[]; edges: unknown[]; capabilityCanvasId?: string } | null = null
vi.mock('./rendererBridge', async (importOriginal) => ({
  ...await importOriginal<typeof import('./rendererBridge')>(),
  isRendererAvailable: () => rendererUp,
  requestRenderer: async (op: string, payload: unknown) => {
    rendererOps.push(op)
    if (op === 'spend.confirm') return spendReply
    if (op === 'plan.confirm') return { confirmed: planReply }
    if (op === 'canvas.plan-background-scene') {
      const plan = await handleCapabilityApply(op, payload)
      afterBackgroundPlan?.()
      return plan
    }
    if (op === 'canvas.read-doc') {
      if (!rendererCanvasSnapshot) return { nodes: [], edges: [] }
      return rendererCanvasSnapshot
    }
    if (op === 'canvas.apply') {
      rendererCanvasSnapshot = (payload as { snapshot: { nodes: unknown[]; edges: unknown[] } }).snapshot
      return { ok: true }
    }
    // hybrid 网关读写应走盘,绝不该把 canvas.* 转给渲染层——命中即测试失败。
    throw new Error(`hybrid 不应调用渲染层 op: ${op}`)
  },
}))

function makeTempDir(name = 'oxlyc-rpc-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  tempRoots.push(dir)
  return dir
}

async function rpc(method: string, params: Record<string, unknown> = {}, auth = token, headers: Record<string, string> = {}) {
  const res = await fetch(`http://127.0.0.1:${server!.port}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: `Bearer ${auth}` } : {}), ...headers },
    body: JSON.stringify({ method, params }),
  })
  return { status: res.status, body: (await res.json()) as { ok: boolean; result?: unknown; error?: string } }
}

beforeEach(async () => {
  mockedDocumentsRoot = makeTempDir('oxlyc-rpc-documents-')
  mockedUserDataRoot = makeTempDir('oxlyc-rpc-user-data-')
  vi.stubEnv('OXLYC_CAPABILITY_DIR', path.join(mockedUserDataRoot, 'caps'))
  delete process.env.OXLYC_PROJECTS_DIR
  openProjectId = ''
  rendererUp = false
  spendReply = { confirmed: true }
  planReply = true
  rendererOps = []
  rendererCanvasSnapshot = null
  lastRunTaskReq = null
  beforeTaskCompletes = undefined
  afterBackgroundPlan = undefined
  token = ensureToken()
  server = await startRpcServer({
    runTask: async (req) => {
      lastRunTaskReq = req.request as { extras?: Record<string, unknown> }
      beforeTaskCompletes?.()
      return { id: 't', status: 'succeeded', assets: [{ type: 'image', url: 'oxlyc-local://x' }] }
    },
    isProjectOpen: (id) => Boolean(openProjectId) && id === openProjectId,
  })
})

afterEach(async () => {
  if (server) await server.close()
  server = null
  delete process.env.OXLYC_PROJECTS_DIR
  vi.unstubAllEnvs()
  for (const root of tempRoots.splice(0)) fs.rmSync(root, { recursive: true, force: true })
})

describe('capabilityCore/rpcServer', () => {
  it('rejects browser-origin RPC, invalid params and oversized bodies', async () => {
    expect((await rpc('ping', {}, token, { origin: 'https://app.example' })).status).toBe(403)
    expect((await rpc('ping', [] as unknown as Record<string, unknown>)).status).toBe(400)
    expect((await rpc('ping', { payload: 'x'.repeat(8 * 1024 * 1024) })).status).toBe(413)
  })

  it('preserves split UTF-8 bytes through desktop forwarding', async () => {
    const name = '中文镜头🙂'
    const bytes = Buffer.from(JSON.stringify({ method: 'project.create', params: { name } }))
    const split = bytes.indexOf(Buffer.from(name)) + 1
    const result = await new Promise<{ result: { name: string } }>((resolve, reject) => {
      const req = http.request({
        host: '127.0.0.1', port: server!.port, path: '/rpc', method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      }, response => {
        let text = ''
        response.setEncoding('utf8')
        response.on('data', data => { text += data })
        response.on('end', () => resolve(JSON.parse(text)))
      })
      req.on('error', reject)
      req.write(bytes.subarray(0, split))
      req.end(bytes.subarray(split))
    })
    expect(result.result.name).toBe(name)
  })

  it('无 token / 错 token → 401', async () => {
    const noAuth = await rpc('ping', {}, '')
    expect(noAuth.status).toBe(401)
    const badAuth = await rpc('ping', {}, 'deadbeef')
    expect(badAuth.status).toBe(401)
  })

  it('对 token → ping ok', async () => {
    const res = await rpc('ping')
    expect(res.status).toBe(200)
    expect(res.body.ok).toBe(true)
  })

  it('stages and reuses a real PNG by authenticated RPC on a background canvas without any generation', async () => {
    const projectId=((await rpc('project.create',{name:'逐镜复用隔离测试'})).body.result as {id:string}).id
    const root=projectDirById(projectId)!
    const folder=path.join(root,'scene','images')
    fs.mkdirSync(folder,{recursive:true})
    fs.writeFileSync(path.join(root,'scene','.oxlyc-scene.json'),'{}')
    const file=path.join(folder,'source.png')
    fs.writeFileSync(file,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+rQh8AAAAASUVORK5CYII=','base64'))
    const url='oxlyc-local://asset/'+projectId+'/scene/images/source.png'
    const v=(id:string,shotIndex:number)=>({id,kind:'video',prompt:'正文',title:id,position:{x:0,y:0},shotIndex})
    const scene={nodes:[v('N05',1),v('N06',2),{id:'source',kind:'image',title:'站位',position:{x:0,y:0},status:'success',prompt:'镜头源',
      result:{id:'paid',type:'image',model:'fixture',url,taskId:'paid-original'},meta:{blockingForVideoNodeId:'N06',sceneDraftKey:'shot-blocking:N06'}}],edges:[]}
    const front={nodes:[v('N05',1)],edges:[]}
    const record=readProject(projectId)!
    saveProject(projectId,{...record,payload:{activeGenerationCanvasId:'front',generationCanvas:front,generationCanvases:[
      {id:'front',name:'前台同名',snapshot:front},{id:'scene',name:'后台真实目标',snapshot:scene}]}})
    const base={projectId,targetCanvasId:'scene'},cue={actors:[]}
    const stage={...base,drafts:[{videoId:'N05',cue,prompt:'空场'}]}
    expect((await rpc('canvas.stageShotBlocking',stage,'')).status).toBe(401)
    expect((await rpc('canvas.stageShotBlocking',{...stage,expectedCanvasId:'front'})).body.ok).toBe(false)
    const made=await rpc('canvas.stageShotBlocking',stage)
    expect(made.body.result).toMatchObject({targetCanvasId:'scene',changed:true})
    const reuse={...base,videoId:'N05',sourceVideoId:'N06',cue}
    expect((await rpc('canvas.reuseShotBlocking',reuse)).body.result).toMatchObject({changed:true,drafts:[{sourceImageNodeId:'source',sourceResultId:'paid'}]})
    expect((await rpc('canvas.reuseShotBlocking',reuse)).body.result).toMatchObject({changed:false})
    const payload=readProject(projectId)!.payload as {generationCanvas:unknown;generationCanvases:{snapshot:{nodes:unknown[]}}[]}
    expect(payload.generationCanvas).toEqual(front)
    expect(payload.generationCanvases[1].snapshot.nodes.at(-1)).toMatchObject({status:'success',result:{id:'paid',url,taskId:'paid-original'}})
    fs.unlinkSync(file)
    expect((await rpc('canvas.reuseShotBlocking',reuse)).body.ok).toBe(false)
    expect(lastRunTaskReq).toBeNull()
  })

  it('全链路：建项目 → 加节点 → 读画布', async () => {
    const created = await rpc('project.create', { name: 'RPC 项目' })
    const projectId = (created.body.result as { id: string }).id
    expect(projectId).toBeTruthy()

    const added = await rpc('canvas.addNodes', { projectId, nodes: [{ kind: 'text', prompt: 'hi' }] })
    expect(added.body.ok).toBe(true)
    const ids = (added.body.result as { ids: string[] }).ids
    expect(ids).toHaveLength(1)

    const read = await rpc('canvas.read', { projectId })
    expect((read.body.result as { nodes: unknown[] }).nodes).toHaveLength(1)
  })

  it('generate 经 RPC 走注入 runTask 落结果', async () => {
    const created = await rpc('project.create', { name: 'gen' })
    const projectId = (created.body.result as { id: string }).id
    const gen = await rpc('generate', { projectId, intent: 'image', prompt: 'cat', vendor: 'v', modelKey: 'm' })
    expect(gen.body.ok).toBe(true)
    expect((gen.body.result as { status: string }).status).toBe('succeeded')
  })

  it('A 模式无渲染层（测试环境）：改打开中的项目 → 降级磁盘网关，照常落盘（不再硬 409）', async () => {
    // 新路由：app 开着 + 项目打开 → 本应走渲染层网关实时应用；测试环境无渲染层可达，
    // 降级到磁盘网关直写盘（isRendererAvailable=false）。证明不再有「打开即拒绝」的死路。
    const created = await rpc('project.create', { name: '打开中的项目' })
    const projectId = (created.body.result as { id: string }).id
    openProjectId = projectId
    const added = await rpc('canvas.addNodes', { projectId, nodes: [{ kind: 'text', prompt: 'live' }] })
    expect(added.status).toBe(200)
    expect(added.body.ok).toBe(true)
    expect((added.body.result as { ids: string[] }).ids).toHaveLength(1)
    const read = await rpc('canvas.read', { projectId })
    expect((read.body.result as { nodes: unknown[] }).nodes).toHaveLength(1)
  })

  it('hybrid：窗口在线但项目没在前台 → 付费确认弹全局卡(经渲染层)，确认后铸令牌随 runTask 下传', async () => {
    // 治根：外部 MCP 生成到「非当前打开的项目」时，旧逻辑走磁盘网关 env 闸 → 秒退未确认(静默黑洞)。
    // 新逻辑：窗口在线 + 项目没在前台 → hybrid 网关 → confirmSpend 走渲染层弹卡。
    rendererUp = true
    spendReply = { confirmed: true }
    const created = await rpc('project.create', { name: '后台项目' })
    const projectId = (created.body.result as { id: string }).id
    // 注意:不设 openProjectId → 该项目不在前台。
    const gen = await rpc('generate', { projectId, intent: 'image', prompt: 'robot', vendor: 'v', modelKey: 'm' })
    expect(gen.body.ok).toBe(true)
    // 付费确认确实经渲染层(全局卡)路由,canvas 读写没走渲染层(hybrid 读写走盘)。
    expect(rendererOps).toContain('spend.confirm')
    expect(rendererOps.filter((op) => op.startsWith('canvas'))).toHaveLength(0)
    // 真人(模拟)确认 → 铸了令牌随请求下传 runTask(主进程硬闸据此核验消费)。
    expect(lastRunTaskReq?.extras?.grantId).toBeTruthy()
  })

  it('安全：付费确认被拒(confirmed:false) → 不铸令牌,请求不带 grantId(runTask 硬闸会拦)', async () => {
    rendererUp = true
    spendReply = { confirmed: false }
    const created = await rpc('project.create', { name: '后台项目-拒绝' })
    const projectId = (created.body.result as { id: string }).id
    await rpc('generate', { projectId, intent: 'image', prompt: 'robot', vendor: 'v', modelKey: 'm' })
    expect(rendererOps).toContain('spend.confirm')
    expect(lastRunTaskReq?.extras?.grantId).toBeUndefined()
  })

  it('未知方法 → 404', async () => {
    const res = await rpc('nope')
    expect(res.status).toBe(404)
  })

  describe('Phase 4 工具桥：Hermes 画布操作（X-Hermes-oxlyc-Tools: 1）', () => {
    it('lists, transfers and creates scenes for the original project after switching to another project with matching IDs', async () => {
      const projectId = ((await rpc('project.create', { name: '原画布任务' })).body.result as {id: string}).id
      const other = ((await rpc('project.create', { name: '当前画布' })).body.result as {id: string}).id
      const initial = (label: string) => ({ nodes: [{ id: 'shot', kind: 'video', title: label, prompt: label, position: { x: 0, y: 0 } }], edges: [], groups: [] })
      for (const [id, name] of [[projectId, '原故事'], [other, '另一部电影']]) {
        const record = readProject(id)!, snapshot = initial(name)
        saveProject(id, { ...record, payload: { generationCanvas: snapshot, activeGenerationCanvasId: 'same',
          generationCanvases: [{ id: 'same', name: '1-1', snapshot }] } })
      }
      openProjectId = other
      rendererUp = true
      rendererCanvasSnapshot = initial('另一个项目正在编辑的版本')
      const scope = { projectId, canvasId: 'same' }, close = beginCanvasAssistantTurn(scope)
      const call = (method: string, args: Record<string, unknown>) => rpc(method, scopedCanvasParams(scope, method, args), token, { 'x-hermes-oxlyc-tools': '1' })
      try {
        expect((await call('canvas.scene', { request: { action: 'list', scene: '1-1' } })).body.result).toMatchObject({ entries: [{ title: '原故事' }] })
        const placed = await call('canvas.scene', { request: { action: 'place', scene: '1-2', nodeIds: ['shot'] } })
        expect(placed.body.result).toMatchObject({ created: true, placed: ['shot'] })
        expect((await call('canvas.scene', { request: { action: 'list', scene: '1-2' } })).body.result).toMatchObject({ entries: [{ title: '原故事' }] })
        expect((await call('canvas.scene', { request: { action: 'list', scene: 'same' } })).body.result).toMatchObject({ entries: [] })
        expect(readProject(projectId)!.payload).toMatchObject({ activeGenerationCanvasId: 'same', generationCanvas: { nodes: [] } })
        const added = await call('canvas.addNodes', { nodes: [{ kind: 'image', title: '原项目手机', prompt: '背面' }] })
        const [id] = (added.body.result as {ids: string[]}).ids
        expect((await call('canvas.read', { nodeId: id })).body.result).toMatchObject({ targetCanvasId: 'same' })
        expect((await call('canvas.setPrompt', { nodeId: id, prompt: '正面' })).body.ok).toBe(true)
        expect((await call('canvas.videoAssetCatalog', { scene: 'same' })).body.result).toMatchObject({ assets: [{ name: '原项目手机', nodeId: id }] })
        afterBackgroundPlan = () => {
          const record = readProject(projectId)!
          const payload = record.payload as {generationCanvases: { id: string; name: string }[]}
          saveProject(projectId, { ...record, payload: { ...payload, generationCanvases: payload.generationCanvases.map(entry =>
            entry.id === 'same' ? { ...entry, name: '人工改名' } : entry) } })
        }
        expect((await call('canvas.scene', { request: { action: 'place', scene: '1-3', drafts: [{ key: 'a', title: '新镜', prompt: '慢推' }] } })).body.error).toContain('已变化')
        afterBackgroundPlan = close
        expect((await call('canvas.scene', { request: { action: 'place', scene: '1-3', drafts: [{ key: 'a', title: '新镜', prompt: '慢推' }] } })).body.error).toContain('停止或过期')
        expect((readProject(projectId)!.payload as {generationCanvases: unknown[]}).generationCanvases).toHaveLength(2)
        expect(readProject(other)!.payload).toMatchObject({ generationCanvas: initial('另一部电影') })
        expect(rendererCanvasSnapshot).toEqual(initial('另一个项目正在编辑的版本'))
      } finally { close() }
    })

    it('delivers an in-flight generation to disk after its original project leaves the foreground', async () => {
      const projectId = ((await rpc('project.create', { name: '运行中切换' })).body.result as {id: string}).id
      rendererUp = true
      openProjectId = projectId
      const node = { id: 'shared-id', title: '原镜头', kind: 'image', prompt: '生成原镜头', position: { x: 0, y: 0 } }
      rendererCanvasSnapshot = { nodes: [node], edges: [], capabilityCanvasId: 'legacy' }
      const newVisible = { nodes: [{ ...node, title: '切换后的镜头' }], edges: [] }
      beforeTaskCompletes = () => {
        const record = readProject(projectId)!
        saveProject(projectId, { ...record, payload: { generationCanvas: rendererCanvasSnapshot } })
        openProjectId = 'new-project'
        rendererCanvasSnapshot = newVisible
      }
      const result = await rpc('generate', { projectId, nodeId: node.id, vendor: 'fixture', modelKey: 'fixture', intent: 'image' },
        token, { 'x-hermes-oxlyc-tools': '1' })
      expect(result.body.result).toMatchObject({ status: 'succeeded', nodeId: node.id })
      expect(readProject(projectId)!.payload).toMatchObject({ generationCanvas: { nodes: [{ title: node.title, result: { type: 'image' } }] } })
      expect(rendererCanvasSnapshot).toEqual(newVisible)
    })
    it('Hermes 自动铺节点（≥2 个）不弹方案卡——免费可撤直放行，落进画布', async () => {
      rendererUp = true
      const created = await rpc('project.create', { name: 'Hermes 铺节点项目' })
      const projectId = (created.body.result as { id: string }).id
      openProjectId = projectId
      const added = await rpc(
        'canvas.addNodes',
        {
          projectId,
          nodes: [
            { kind: 'image', prompt: '镜头 1', modelKey: 'seedance-2', params: { aspect_ratio: '16:9' } },
            { kind: 'video', prompt: '镜头 2', modelKey: 'kling-2', params: { aspect_ratio: '9:16' } },
          ],
        },
        token,
        { 'x-hermes-oxlyc-tools': '1' },
      )
      expect(added.body.ok).toBe(true)
      // 免费操作不弹方案卡（rendererOps 里没有 plan.confirm）
      expect(rendererOps).not.toContain('plan.confirm')
      const ids = (added.body.result as { ids: string[] }).ids
      expect(ids).toHaveLength(2)
      // Hermes 网关写进渲染层 store（实时刷画布），快照里应有 2 个节点
      expect(rendererCanvasSnapshot?.nodes).toHaveLength(2)
    })

    it('writes a background Hermes project to its own persisted canvas while another project is open', async () => {
      rendererUp = true
      const created = await rpc('project.create', { name: '后台剧组交付' })
      const projectId = (created.body.result as { id: string }).id
      openProjectId = 'another-project'
      rendererCanvasSnapshot = { nodes: [{ id: 'untouched-current-node' }], edges: [] }
      const headers = { 'x-hermes-oxlyc-tools': '1' }
      const added = await rpc('canvas.addNodes', { projectId, nodes: [{ kind: 'video', prompt: '本项目最终提示词' }] }, token, headers)
      expect(added.body.ok).toBe(true)
      const read = await rpc('canvas.read', { projectId }, token, headers)
      expect((read.body.result as { nodes: unknown[] }).nodes).toHaveLength(1)
      expect(rendererCanvasSnapshot.nodes).toEqual([{ id: 'untouched-current-node' }])
      expect(rendererOps).not.toContain('canvas.apply')
      expect(rendererOps).not.toContain('canvas.read-doc')
      expect(rendererOps).not.toContain('plan.confirm')
    })

    it('preserves background scene deliveries across reopening without changing another scene', async () => {
      rendererUp = true
      openProjectId = 'another-project'
      const created = await rpc('project.create', { name: '后台多场次创作' })
      const projectId = (created.body.result as { id: string }).id
      const record = readProject(projectId)!
      const first = { nodes: [{ id: 'scene-one-node', kind: 'text', prompt: '第一场原文' }], edges: [] }
      const second = { nodes: [{ id: 'scene-two-node', kind: 'text', prompt: '第二场原文' }], edges: [] }
      saveProject(projectId, { ...record, payload: { generationCanvas: first,
        activeGenerationCanvasId: 'scene-two', generationCanvases: [
          { id: 'scene-one', name: '第一场', snapshot: first },
          { id: 'scene-two', name: '第二场', snapshot: second },
        ] } })
      const headers = { 'x-hermes-oxlyc-tools': '1' }
      const before = await rpc('canvas.read', { projectId }, token, headers)
      expect((before.body.result as { nodes: { id: string }[] }).nodes.map(node => node.id)).toEqual(['scene-two-node'])
      const added = await rpc('canvas.addNodes', { projectId, nodes: [{ kind: 'video', prompt: '第二场最终提示词' }] }, token, headers)
      expect(added.body.ok, JSON.stringify(added.body)).toBe(true)
      const payload = readProject(projectId)!.payload as { generationCanvas: { nodes: unknown[] }; generationCanvases: { id: string; snapshot: { nodes: unknown[] } }[] }
      expect(payload.generationCanvases[0].snapshot).toEqual(first)
      expect(payload.generationCanvases[1].snapshot.nodes).toHaveLength(2)
      expect(payload.generationCanvases[1].snapshot.nodes[0]).toMatchObject({
        id: 'scene-two-node', position: { x: 0, y: 0 }, prompt: '第二场原文',
      })
      expect(payload.generationCanvas).toEqual(payload.generationCanvases[1].snapshot)
      const reopened = await rpc('canvas.read', { projectId }, token, headers)
      expect((reopened.body.result as { nodes: unknown[] }).nodes).toHaveLength(2)
      expect(rendererOps.filter(op => op.startsWith('canvas'))).toHaveLength(0)
    })

    it('Hermes 生成（花钱）仍走渲染层确认卡，确认后铸令牌', async () => {
      rendererUp = true
      spendReply = { confirmed: true }
      const created = await rpc('project.create', { name: 'Hermes 生成项目' })
      const projectId = (created.body.result as { id: string }).id
      const gen = await rpc(
        'generate',
        { projectId, intent: 'image', prompt: 'robot', vendor: 'v', modelKey: 'm' },
        token,
        { 'x-hermes-oxlyc-tools': '1' },
      )
      expect(gen.body.ok).toBe(true)
      // 付费确认仍走渲染层（应用内确认卡），不因 Hermes 工具桥被绕过
      expect(rendererOps).toContain('spend.confirm')
      expect(lastRunTaskReq?.extras?.grantId).toBeTruthy()
    })

    it('Hermes 生成被拒 → 不铸令牌（不静默花钱）', async () => {
      rendererUp = true
      spendReply = { confirmed: false }
      const created = await rpc('project.create', { name: 'Hermes 拒绝项目' })
      const projectId = (created.body.result as { id: string }).id
      await rpc(
        'generate',
        { projectId, intent: 'image', prompt: 'robot', vendor: 'v', modelKey: 'm' },
        token,
        { 'x-hermes-oxlyc-tools': '1' },
      )
      expect(rendererOps).toContain('spend.confirm')
      expect(lastRunTaskReq?.extras?.grantId).toBeUndefined()
    })

    it('无 X-Hermes-oxlyc-Tools 头的普通客户端铺节点 ≥2 个仍弹方案卡（不扩大免费面）', async () => {
      rendererUp = true
      const created = await rpc('project.create', { name: '普通客户端项目' })
      const projectId = (created.body.result as { id: string }).id
      await rpc('canvas.addNodes', {
        projectId,
        nodes: [
          { kind: 'image', prompt: '镜头 1' },
          { kind: 'video', prompt: '镜头 2' },
        ],
      })
      // 普通客户端 → 渲染层网关 → 方案门弹卡（plan.confirm）
      expect(rendererOps).toContain('plan.confirm')
    })
  })
})
