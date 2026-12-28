import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as catalogStore from '../catalog/catalogStore'
import * as shotModels from '../settings/shotBlockingModelPreferences'
import { CURRENT_CATALOG_VERSION } from '../catalog/types'
import { dispatch } from './dispatcher'
import { addNodes, emptyCanvasSnapshot, type CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { askCanvasUser, beginCanvasAssistantTurn, observeCanvasAssistantCall, scopedCanvasParams } from './canvasAssistantScope'
import { createMcpProtocol } from './mcpProtocol'
import { CANVAS_ASSISTANT_METHODS } from '../shared/canvasAssistant'
import { sanitizeCanvasChatActivities, type CanvasChatActivity } from '../shared/canvasChat'
import { __resetSpendGrantsForTests, assertAndConsumeSpendGrant } from '../spendGrant'
import type { RunTaskFn } from './core'
import { requestRenderer } from './rendererBridge'
import { VIDEO_ASSET_CATALOG_METHOD } from '../shared/videoAssetCatalogTool'

let projectRoot = ''
vi.mock('../projects/repository', () => ({ readProject: () => null, projectDirById: () => projectRoot, listProjects: () => [], createProject: vi.fn(), saveProject: vi.fn() }))
vi.mock('./rendererBridge', async (importOriginal) => ({
  ...await importOriginal<typeof import('./rendererBridge')>(),
  requestRenderer: vi.fn(async () => { throw new Error('Canvas task must not request a confirmation dialog') }),
}))
vi.mock('./crewDelivery', () => ({ crewDelivery: vi.fn() }))
vi.mock('./crewHandoff', () => ({ readCrewInput: vi.fn() }))
vi.mock('./crewWork', () => ({ crewWork: vi.fn() }))

const releases: Array<() => void> = []
beforeEach(() => { projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'canvas-authorization-')) })
afterEach(() => { for (const release of releases.splice(0)) release(); __resetSpendGrantsForTests(); vi.clearAllMocks(); fs.rmSync(projectRoot, { recursive: true, force: true }) })

it.each(['confirm', 'cancel', 'stop'] as const)('commits only an active and explicitly confirmed subproject deletion (%s)', async outcome => {
  const f = fixture(), method = 'canvas.deleteSubprojects', ids = ['s1', 's2']
  const approval = ids.map(id => ({ id, name: id, nodeIds: [] }))
  vi.mocked(requestRenderer).mockImplementationOnce(async () => {
    if (outcome === 'stop') f.release()
    return outcome === 'cancel' ? null : approval
  })
  if (outcome === 'confirm') vi.mocked(requestRenderer).mockResolvedValueOnce({ deleted: ids, nodeCount: 0 })
  const result = dispatch(method, scopedCanvasParams(f.scope, method, { canvasIds: ids, approval: ['forged'] }), f.context)
  if (outcome === 'stop') await expect(result).rejects.toThrow('过期')
  else if (outcome === 'cancel') await expect(result).resolves.toEqual({ cancelled: true })
  else {
    await expect(result).resolves.toEqual({ deleted: ids, nodeCount: 0 })
    expect(requestRenderer).toHaveBeenLastCalledWith(method, { projectId: f.scope.projectId, expectedCanvasId: f.scope.canvasId, canvasIds: ids, approval }, expect.any(Number))
  }
  expect(requestRenderer).toHaveBeenCalledTimes(outcome === 'confirm' ? 2 : 1)
})

it('reads the published asset IDs before resolving current canvas names, using only the bound project', async () => {
  const f = fixture()
  const asset = { id: 'look-a', name: '林岚（制服）', canonicalName: '林岚', subject: '林岚', category: 'character', usages: [{ sceneId: '1-4' }] }
  fs.mkdirSync(path.join(projectRoot, '.oxlyc'))
  fs.writeFileSync(path.join(projectRoot, '.oxlyc', 'drama-assets.json'), JSON.stringify({ version: 1, revision: 1, projectId: f.scope.projectId, document: { library: { assets: [asset] } } }))
  const args = { scene: '1-4', offset: 0, limit: 100 }
  const page = { assets: [{ id: 'look-a', name: '林岚（手改的制服名）' }], nextOffset: null }
  vi.mocked(requestRenderer).mockResolvedValueOnce(page)
  expect(await dispatch(VIDEO_ASSET_CATALOG_METHOD, scopedCanvasParams(f.scope, VIDEO_ASSET_CATALOG_METHOD, args), f.context)).toEqual(page)
  expect(requestRenderer).toHaveBeenCalledWith(VIDEO_ASSET_CATALOG_METHOD, { ...args, projectId: f.scope.projectId,
    expectedCanvasId: f.scope.canvasId, assets: [expect.objectContaining({ id: 'look-a', name: asset.name, sceneIds: ['1-4'] })] }, expect.any(Number))
  expect(() => scopedCanvasParams(f.scope, VIDEO_ASSET_CATALOG_METHOD, { projectId: 'another' })).toThrow('其他项目')
  await expect(dispatch(VIDEO_ASSET_CATALOG_METHOD, { projectId: f.scope.projectId }, f.context)).rejects.toThrow('过期')
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.runTask).not.toHaveBeenCalled()
})

it.each(['asset feedback', 'drama draft', 'awaiting answer'])('keeps %s on its original canvas for explicit and implicit node reads', async mode => {
  const scope = { projectId: 'restricted-context', canvasId: 'original',
    ...(mode === 'asset feedback' && { assetFeedback: 'inspect' as const }),
    ...(mode === 'drama draft' && { threadId: 'drama-draft-12345678-1234-1234-1234-123456789abc' }) }
  releases.push(beginCanvasAssistantTurn(scope))
  if (mode === 'awaiting answer') askCanvasUser(scopedCanvasParams(scope, 'canvas.ask', { question: '选择哪一项？',
    options: [{ id: 'a', label: 'A', value: 'A' }, { id: 'b', label: 'B', value: 'B' }] }))
  const locateNode = vi.fn(async () => 'other'), readDoc = vi.fn(async () => ({ ...emptyCanvasSnapshot(), capabilityCanvasId: 'original' }))
  const gateway = { locateNode, readDoc, apply: vi.fn(), confirmSpend: vi.fn(), confirmPlan: vi.fn() }
  const context = { makeGateway: () => gateway, runTask: vi.fn() }
  const read = (args: Record<string, unknown>) => dispatch('canvas.read', scopedCanvasParams(scope, 'canvas.read', args), context)
  await expect(read({ targetCanvasId: 'other', nodeId: 'other-node' })).rejects.toThrow('本次绑定')
  expect(readDoc).not.toHaveBeenCalled()
  await expect(read({ nodeId: 'other-node' })).rejects.toThrow('找不到节点')
  expect(locateNode).not.toHaveBeenCalled()
  expect(readDoc).toHaveBeenCalledWith('original')
})

function fixture(onActivity?: (activity: CanvasChatActivity) => void) {
  const scope = { projectId: 'authorization-project', canvasId: 'authorization-canvas' }
  const built = addNodes(emptyCanvasSnapshot(), [{ kind: 'image', title: 'Fixture', prompt: 'Synthetic generation task' }])
  let snapshot: CanvasSnapshot = { ...built.snapshot, capabilityCanvasId: scope.canvasId }
  const activities: CanvasChatActivity[] = [], order: string[] = []
  const release = beginCanvasAssistantTurn(scope, activity => {
    activities.push(activity); if (activity.kind === 'notice') order.push('notice'); onActivity?.(activity)
  })
  releases.push(release)
  const gateway: ProjectGateway = {
    readDoc: vi.fn(async () => structuredClone(snapshot)),
    apply: vi.fn(async next => { snapshot = structuredClone(next) }),
    confirmSpend: vi.fn(async () => null), confirmPlan: vi.fn(async () => false),
  }
  const grants: Array<{ grantId: string; nodeId: string }> = []
  const runTask = vi.fn<RunTaskFn>(async payload => {
    const extras = (payload.request as { extras: { grantId: string; nodeId: string } }).extras
    grants.push(extras); assertAndConsumeSpendGrant(extras.grantId, extras.nodeId)
    order.push('runTask')
    return { status: 'succeeded', assets: [], raw: { text: 'Synthetic response' } }
  })
  const args = { projectId: scope.projectId, nodeId: built.ids[0], intent: 'image', vendor: 'fixture-vendor', modelKey: 'fixture-model' }
  return { scope, gateway, activities, release, runTask, grants, order, args,
    params: scopedCanvasParams(scope, 'generate', args), context: { makeGateway: () => gateway, runTask }, snapshot: () => snapshot }
}

describe('canvas task authorization remains scoped to the active lease', () => {
  it('does not spend on three independent legacy 01B drafts sent in parallel by the assistant', async () => {
    const f = fixture()
    const catalog=vi.spyOn(catalogStore,'readCatalog').mockReturnValue({
      version:CURRENT_CATALOG_VERSION,vendors:[],mappings:[],apiKeysByVendor:{},models:[],
    })
    onTestFinished(()=>catalog.mockRestore())
    const nodes = ['N04','N05','N06'].flatMap(videoId => [
      { id:videoId, kind:'video', title:videoId, position:{x:0,y:0} },
      { id:'diagram-'+videoId, kind:'image', title:'站位', position:{x:0,y:0}, prompt:'同一听证室人物站位。',
        meta:{sceneDraftKey:'shot-blocking:'+videoId,blockingForVideoNodeId:videoId,modelVendor:'sixhome',modelKey:'gpt-image-2.5-sunburst'} },
    ])
    await f.gateway.apply({...f.snapshot(), nodes})
    const requests = ['N04','N05','N06'].map(videoId =>
      dispatch('generate', scopedCanvasParams(f.scope,'generate',{
        targetCanvasId:f.scope.canvasId,blockingForVideoNodeId:videoId,nodeId:'diagram-'+videoId,
        intent:'image',vendor:'sixhome',modelKey:'gpt-image-2.5-sunburst',
      }),f.context))
    const outcomes = await Promise.allSettled(requests)
    for (const result of outcomes) {
      expect(result.status).toBe('rejected')
      if (result.status==='rejected') expect(String(result.reason)).toContain('baseBlockingFromVideoNodeId')
    }
    expect(f.runTask).not.toHaveBeenCalled()
    expect(f.grants).toEqual([])
    expect(f.snapshot().nodes).toEqual(nodes)
  })
  it.each(['edit then reuse','reuse then edit'])('stages and executes one cross-canvas assistant turn: %s',async(sequenceType)=>{
    const f=fixture(), projectId=f.scope.projectId, canvasId='scene-01b'
    const holdFirst=sequenceType==='reuse then edit'
    const first='N06', move=holdFirst?'N04':'N05', hold=holdFirst?'N05':'N04'
    const sun='gpt-image-2.5-sunburst', gemini='gemini-3.0'
    const preferences=vi.spyOn(shotModels,'getShotBlockingModelPreferences').mockReturnValue({
      selected:{initial:{vendor:'sixhome',modelKey:sun},edit:{vendor:'sixhome',modelKey:gemini}},unavailable:{}})
    onTestFinished(()=>preferences.mockRestore())
    const catalog=vi.spyOn(catalogStore,'readCatalog').mockReturnValue({
      version:CURRENT_CATALOG_VERSION,vendors:[],mappings:[],apiKeysByVendor:{},
      models:['second-vendor','sixhome'].flatMap(vendorKey=>[sun,gemini].map(modelKey=>({
        modelKey,labelZh:modelKey===sun?'GPT Image 2.5 Sunburst':'Nano Banana Pro',kind:'image' as const,vendorKey,enabled:true,
      }))),
    })
    onTestFinished(()=>catalog.mockRestore())
    await f.gateway.apply({...f.snapshot(),capabilityCanvasId:canvasId,capabilitySceneName:'01B',
      nodes:['N04','N05','N06'].map(id=>({id,kind:'video',title:id,prompt:'[素材引用]\n[剧本原文]\n宁走入。',position:{x:0,y:0}}))})
    vi.mocked(requestRenderer).mockResolvedValue({canvasId})
    const run=vi.fn<RunTaskFn>(async payload=>{
      const request=payload.request as {extras:{grantId:string;nodeId:string;modelKey:string;referenceImages?:string[]}}
      const notice=f.activities.filter(activity=>activity.shotBlockingPlan?.canvasId===canvasId).at(-1)
      const currentRow=notice?.shotBlockingPlan?.rows.find(row=>row.imageId===request.extras.nodeId)
      expect(currentRow).toMatchObject({state:'authorized',modelKey:request.extras.modelKey})
      assertAndConsumeSpendGrant(request.extras.grantId,request.extras.nodeId)
      const file=request.extras.modelKey+'.png', folder=path.join(projectRoot,'assets','generated')
      fs.mkdirSync(folder,{recursive:true})
      fs.copyFileSync(path.resolve('tests/ux/fixtures/reference-a.png'),path.join(folder,file))
      return {id:'task-'+request.extras.modelKey,status:'succeeded',assets:[{type:'image',url:'oxlyc-local://asset/'+projectId+'/assets/generated/'+file}]}
    })
    const protocol=createMcpProtocol({send:vi.fn(),isAppOpen:()=>false,allowedMethods:CANVAS_ASSISTANT_METHODS,canvasTaskAuthorization:true,
      invoke:(method,args)=>{
        const scoped=scopedCanvasParams(f.scope,method,args)
        return observeCanvasAssistantCall(f.scope,method,scoped,()=>dispatch(method,scoped,{...f.context,runTask:run}))
      }})
    let sequence=0
    async function call(name:string,args:Record<string,unknown>) {
      const frame = await new Promise<{result:{isError?:boolean;content:Array<{text:string}>}}>(resolve=>{
        protocol.collectResponse(msg=>resolve(msg as Parameters<typeof resolve>[0]))
        protocol.handleIncoming({jsonrpc:'2.0',id:++sequence,method:'tools/call',params:{name,arguments:{projectId,...args}}})
      })
      if (frame.result.isError) throw Error(frame.result.content[0].text)
      return JSON.parse(frame.result.content[0].text)
    }
    const draft=(videoId:string,source?:string,reuse=false)=>({kind:'image',key:'shot-blocking:'+videoId,title:'站位',
      prompt:reuse?'人物原位未动，沿用前镜。':source?'宁向右门口移动，保留门与长桌。':'门与长桌用灰线，宁在桌左。',
      blockingForVideoNodeId:videoId,shotBlockingCue:{actors:[{name:'宁',color:'青绿色',position:videoId===move || (reuse && !holdFirst)?'右门口':'桌左',facing:'门外'}]},
      shotBlockingEndpoints:{startVideoId:source??videoId,endVideoId:reuse?source:videoId},
      ...(!reuse && {vendor:'sixhome',modelKey:source?gemini:sun}),...(source && (reuse?{reuseBlockingFromVideoNodeId:source}:{baseBlockingFromVideoNodeId:source}))})
    const place=(...drafts:ReturnType<typeof draft>[])=>call('oxlyc_scene_canvas',{action:'place',scene:canvasId,drafts})
    const a=draft(first), b=draft(move,holdFirst?hold:first), c=draft(hold,holdFirst?first:move,true)
    const {vendor:_,...ambiguous}=a
    await expect(place({...ambiguous,vendor:'second-vendor'})).rejects.toThrow('sixhome /')
    expect((await place(ambiguous)).blockingPlan).toMatchObject([{vendor:'sixhome',modelKey:sun}])
    const staged=await place(a,...(holdFirst?[c,b]:[b,c]))
    expect(staged.placed).toHaveLength(3)
    const startImage=staged.placed[0], moveImage=staged.placed[holdFirst?2:1], lastImage=staged.placed[holdFirst?1:2]
    const notice=f.activities.filter(activity=>activity.shotBlockingPlan?.canvasId===canvasId).at(-1)
    expect(notice?.shotBlockingPlan?.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({imageId:startImage,mode:'initial',modelLabel:'GPT Image 2.5 Sunburst'}),
      expect.objectContaining({imageId:moveImage,mode:'edit',modelLabel:'Nano Banana Pro',sourceTitle:holdFirst?hold:first}),
      expect.objectContaining({imageId:lastImage,mode:'reuse',sourceTitle:holdFirst?first:move}),
    ]))
    expect(run).not.toHaveBeenCalled()
    expect(f.snapshot().nodes.find(n=>n.id===startImage)?.meta).toMatchObject({modelVendor:'sixhome',modelKey:sun})
    expect(f.snapshot().nodes.find(n=>n.id===moveImage)?.meta).toMatchObject({modelVendor:'sixhome',modelKey:gemini})
    const generate=(videoId:string,imageId:string,modelKey:string)=>call('oxlyc_generate',
      {targetCanvasId:canvasId,blockingForVideoNodeId:videoId,nodeId:imageId,intent:'image',vendor:'sixhome',modelKey})
    expect((await generate(first,startImage,sun)).status).toBe('succeeded')
    if (holdFirst) await place(c)
    await place(b)
    expect((await generate(move,moveImage,gemini)).status).toBe('succeeded')
    if (!holdFirst) await place(c)
    const before=f.snapshot()
    const urls=[startImage,moveImage,lastImage].map(id=>(before.nodes.find(n=>n.id===id)!.result as {url:string}).url)
    expect(urls[0]).toContain(sun)
    expect(urls[1]).toContain(gemini)
    expect(urls[2]).toBe(urls[holdFirst?0:1])
    expect(run.mock.calls[0][0]).toMatchObject({vendor:'sixhome',request:{kind:'text_to_image',extras:{modelKey:sun}}})
    expect(run.mock.calls[1][0]).toMatchObject({vendor:'sixhome',request:{kind:'image_edit',extras:{modelKey:gemini,referenceImages:[urls[0]]}}})
    const startLine=before.nodes.find(n=>n.id===move)?.prompt?.split('\n').find(line=>line.includes('这是人物站位参考图（开场）'))
    expect(startLine).toContain('宁')
    expect(startLine).toContain('青绿色')
    expect(before.nodes.find(n=>n.id===move)?.prompt).toContain(encodeURIComponent(urls[0]))
    expect(before.nodes.find(n=>n.id===move)?.prompt).toContain(encodeURIComponent(urls[1]))
    expect(before.edges.filter(e=>e.target===move).map(e=>[e.source,e.mode])).toEqual([[holdFirst?lastImage:startImage,'character_ref'],[moveImage,'character_ref']])
    expect((await generate(first,startImage,sun)).status).toBe('succeeded')
    expect((await generate(move,moveImage,gemini)).status).toBe('succeeded')
    expect((await generate(hold,lastImage,gemini)).status).toBe('succeeded')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('resolves continuity through scoped scene_canvas and respects revoked or advisory turns before writing',async()=>{
    const f=fixture(),id=f.scope.canvasId,video={id:'v',kind:'video',title:'镜头',prompt:'原文',position:{x:0,y:0}}
    const existing={id:'i',kind:'image',title:'站位',position:{x:0,y:0},meta:{blockingForVideoNodeId:'v',sceneDraftKey:'shot-blocking:v'}}
    await f.gateway.apply({...f.snapshot(),nodes:[video,existing]})
    const request={action:'place',scene:id,drafts:[{kind:'image',key:'shot-blocking:v',title:'站位',prompt:'原稿',blockingForVideoNodeId:'v',
      blockingCueOnly:true,shotBlockingCue:{actors:[]}}]}
    const params=scopedCanvasParams(f.scope,'canvas.scene',{request})
    await expect(dispatch('canvas.scene',{projectId:f.scope.projectId,request},f.context)).rejects.toThrow('过期')
    vi.mocked(requestRenderer).mockResolvedValueOnce({canvasId:id})
    expect(await dispatch('canvas.scene',params,f.context)).toMatchObject({targetCanvasId:id,changed:true,placed:['i']})
    expect(f.snapshot().nodes[0].prompt).toContain('本镜无人入画')
    vi.mocked(requestRenderer).mockImplementationOnce(async()=>{f.release();return {canvasId:id}})
    await expect(dispatch('canvas.scene',params,f.context)).rejects.toThrow('过期')
    expect(f.runTask).not.toHaveBeenCalled()
    expect(()=>scopedCanvasParams(f.scope,'canvas.reuseShotBlocking',{})).toThrow('只能使用画布工具')
  })
  it.each([{ blockingCueOnly: true }, { baseBlockingFromVideoNodeId: 'free' }, { reuseBlockingFromVideoNodeId: 'free' }])(
    'defers only the video write when placing images and protects text-only batches for %o', async mode => {
      const f = fixture(), canvasId = f.scope.canvasId
      const model = { vendor:'sixhome', modelKey:'gemini-3.0' }
      const prefs = vi.spyOn(shotModels, 'getShotBlockingModelPreferences').mockReturnValue({ selected: { initial:model, edit:model }, unavailable:{} })
      onTestFinished(() => prefs.mockRestore())
      const nodes = ['free', 'busy'].flatMap(id => [
        { id, kind: 'video', title: id, prompt: '原文', position: { x: 0, y: 0 }, status: id === 'busy' ? 'running' : 'idle' },
        { id: 'image-' + id, kind: 'image', title: '站位', position: { x: 0, y: 0 }, meta: { blockingForVideoNodeId: id, sceneDraftKey: 'shot-blocking:' + id } },
      ])
      await f.gateway.apply({ ...f.snapshot(), capabilitySceneName: '冰场', nodes })
      const before = structuredClone(f.snapshot())
      const draft = (id: string) => ({ kind: 'image', key: 'shot-blocking:' + id, title: '站位', prompt: '草稿', blockingForVideoNodeId: id, shotBlockingCue: { actors: [] } })
      const endpoints = { startVideoId:'free', endVideoId:'busy' }
      const request = { action: 'place', scene: canvasId, drafts: [{ ...draft('free'), blockingCueOnly: true }, { ...draft('busy'), shotBlockingEndpoints:endpoints, ...mode }] }
      vi.mocked(requestRenderer).mockResolvedValueOnce({ canvasId })
      const result = await dispatch('canvas.scene', scopedCanvasParams(f.scope, 'canvas.scene', { request }), f.context)
      if ('blockingCueOnly' in mode) {
        expect(result).toMatchObject({ status: 'blocked', reason: 'generation_pending', videoId: 'busy', nodeId: 'busy',
          canvasId, scene: '冰场', changed: false, placed: [], message: expect.stringContaining('本批未写入') })
        expect(f.snapshot()).toEqual(before)
      } else {
        expect(result).toMatchObject({ changed:true, placed:['image-free','image-busy'],
          deferredVideoSync:[{ videoId:'busy',imageNodeId:'image-busy',reason:'generation_pending',nodeStatus:'running' }] })
        expect(f.snapshot().nodes.find(node=>node.id==='busy')).toEqual(before.nodes.find(node=>node.id==='busy'))
        expect(f.snapshot().nodes.find(node=>node.id==='image-busy')?.meta?.shotBlockingDeferredVideoSync).toMatchObject({
          cue:{actors:[]}, endpoints, baseEndpoints:null, baseCueLine:null, referenceMentions:true })
        vi.mocked(requestRenderer).mockResolvedValueOnce({ canvasId })
        expect(await dispatch('canvas.scene', scopedCanvasParams(f.scope, 'canvas.scene', { request }), f.context)).toMatchObject({ changed:false })
      }
      expect(f.runTask).not.toHaveBeenCalled()
    })
  it.each(['implicit', 'same', 'other'])('checks the bound canvas before spend and submits once through MCP (target=%s)', async target => {
    const f = fixture(), send = vi.fn()
    const args = target === 'implicit' ? f.args : { ...f.args, targetCanvasId: target === 'same' ? f.scope.canvasId : 'another-canvas' }
    const protocol = createMcpProtocol({ send, isAppOpen: () => false, allowedMethods: CANVAS_ASSISTANT_METHODS,
      canvasTaskAuthorization: true,
      invoke: (method, args) => dispatch(method, scopedCanvasParams(f.scope, method, args), f.context) })
    const result = await new Promise<Record<string, unknown>>(resolve => {
      protocol.collectResponse(frame => resolve(frame as Record<string, unknown>))
      protocol.handleIncoming({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: args } })
    })
    if (target === 'other') {
      expect(result).toMatchObject({ result: { isError: true, content: [{ text: expect.stringContaining('本轮画布助手绑定的画布') }] } })
      expect(f.runTask).not.toHaveBeenCalled()
      expect(f.gateway.apply).not.toHaveBeenCalled()
      expect(f.activities).toEqual([])
      return
    }
    expect(result).not.toHaveProperty('result.isError')
    expect(f.runTask).toHaveBeenCalledOnce(); expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
    expect(send.mock.calls.some(([frame]) => frame.method === 'elicitation/create')).toBe(false)
    expect(f.order).toEqual(['notice', 'runTask'])
    expect(f.activities).toHaveLength(1)
    expect(sanitizeCanvasChatActivities(f.activities)).toEqual(f.activities)
    expect(f.activities[0]).toMatchObject({ kind: 'notice', status: 'done', toolName: 'oxlyc_generate',
      references: [{ ...f.scope, kind: 'node', id: f.args.nodeId }] })
    expect(f.activities[0].message).toMatch(/fixture-vendor.*fixture-model.*额度或产生费用/)
    expect(() => assertAndConsumeSpendGrant(f.grants[0].grantId, f.grants[0].nodeId)).toThrow('用尽')
  })

  it('authorizes a reversible node plan only while the current canvas lease is valid', async () => {
    const f = fixture()
    const result = await dispatch('canvas.addNodes', scopedCanvasParams(f.scope, 'canvas.addNodes', {
      nodes: [{ kind: 'text', title: 'First' }, { kind: 'text', title: 'Second' }],
    }), f.context)
    expect(result).toMatchObject({ ids: [expect.any(String), expect.any(String)] })
    expect(f.gateway.confirmPlan).not.toHaveBeenCalled()
    f.release()
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.runTask).not.toHaveBeenCalled()
  })

  it('rechecks cancellation immediately after the cost notice and does not submit', async () => {
    const f = fixture(activity => { if (activity.kind === 'notice') f.release() })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.order).toEqual(['notice']); expect(f.runTask).not.toHaveBeenCalled()
  })

  it('rejects a stopped task after the running canvas update and before runTask', async () => {
    const f = fixture(), apply = f.gateway.apply
    f.gateway.apply = async (snapshot, expected) => {
      await apply(snapshot, expected)
      if (snapshot.nodes.some(node => node.status === 'running')) f.release()
    }
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('停止或过期')
    expect(f.runTask).not.toHaveBeenCalled()
  })

  it('revokes an unconsumed grant when stopped during asynchronous vendor preflight', async () => {
    const f = fixture()
    f.runTask.mockImplementationOnce(async payload => {
      const { grantId, nodeId } = (payload.request as { extras: { grantId: string; nodeId: string } }).extras
      f.release()
      await Promise.resolve()
      assertAndConsumeSpendGrant(grantId, nodeId)
      throw new Error('A stopped task reached the simulated vendor')
    })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('授权令牌无效')
  })

  it('preserves external gateway approval even while a canvas task has an active lease', async () => {
    const f = fixture()
    await expect(dispatch('generate', { ...f.args, expectedCanvasId: f.scope.canvasId, targetCanvasId: f.scope.canvasId }, f.context))
      .rejects.toThrow('此工具不支持指定其他目标画布')
    const result = await dispatch('canvas.addNodes', { projectId: f.scope.projectId, nodes: [{ kind: 'text' }, { kind: 'text' }] }, f.context)
    expect(result).toEqual({ ids: [], cancelled: true }); expect(f.gateway.confirmPlan).toHaveBeenCalledOnce()
    const external = createMcpProtocol({ send: () => {}, isAppOpen: () => true,
      invoke: (method, args) => dispatch(method, args, f.context) })
    const reply = await new Promise<{ result: { isError: boolean; content: Array<{ text: string }> } }>(resolve => {
      external.collectResponse(frame => resolve(frame as never))
      external.handleIncoming({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'oxlyc_generate', arguments: f.args } })
    })
    expect(reply.result.isError).toBe(true); expect(reply.result.content[0].text).toContain('缺少授权令牌')
    expect(f.gateway.confirmSpend).toHaveBeenCalledOnce(); expect(f.activities).toEqual([])
  })

  it('does not grant a switched canvas or accept the music analysis scope', async () => {
    const f = fixture(), read = f.gateway.readDoc
    f.gateway.readDoc = async () => ({ ...await read(), capabilityCanvasId: 'another-canvas' })
    await expect(dispatch('generate', f.params, f.context)).rejects.toThrow('画布已切换')
    expect(f.runTask).not.toHaveBeenCalled(); expect(f.activities).toEqual([])
    expect(() => beginCanvasAssistantTurn({ projectId: 'music-workbench', canvasId: 'music-analysis', scope: 'music' })).toThrow('非画布任务')
  })
})
