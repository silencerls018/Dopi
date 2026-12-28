import fs from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import * as shotModels from '../settings/shotBlockingModelPreferences'

import {
  addProjectNodes,
  connectProjectNodes,
  createNamedProject,
  deleteProjectNodes,
  generateOnProject,
  listAllProjects,
  readProjectCanvas,
  referencesFromEdges,
  setProjectNodePrompt,
} from './core'
import { createDiskGateway, type PlanConfirmInfo, type ProjectGateway } from './gateway'
import { readGenerationActivity } from './rendererBridge'
import { dispatch } from './dispatcher'
import { normalizeSnapshot, type CanvasSnapshot } from './canvasGraph'
import { activateSceneFolder } from '../workspace/sceneFolder'
import { projectDirById, readProject, saveProject } from '../projects/repository'
import { inspectSceneBlocking, saveSceneBlocking } from '../sceneBlocking/store'
import { writeAsset } from '../assets/projectAssetStore'
import { listPendingGenerationDeliveries, readGenerationDelivery, saveGenerationDelivery } from './generationDeliveries'
import { shotDeliveryIdFor } from './adoptShotDelivery'
import * as sixhomeAudit from '../catalog/sixhomeReconcileShot'
import { writeDramaDocument } from '../dramaAssets/libraryStore'
import { buildDramaCardReference } from '../shared/drama/cardReference'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { canvasReadView } from './canvasReadView'
import { canvasChatReceipt } from './canvasChatReceipts'
import { blockingEditLineArtPrompt, blockingLineArtPrompt } from '../shared/blockingLineArt'
import { shotBlockingDrawingPrompt } from '../shared/shotBlockingDraft'
import { deferredShotVideoIntent } from '../shared/shotCueWriteBlockReason'
import { resolveFfmpegPath } from '../export/ffmpegPath'
import { materializeAssetToPath } from '../catalog/dreaminaInputFiles'
import { templateContext } from '../catalog/profileHttpRequest'
import { submitSixhomeImageTask } from '../catalog/sixhomeImageJobs'
import { SIXHOME_IMAGE_ENDPOINTS } from '../catalog/sixhomeImageContract'
import { SIXHOME_IMAGE_PARAM_MAP, SIXHOME_PARAM_MAP } from '../catalog/sixhomeVendor'
import * as sixhomeSession from '../catalog/sixhomeSession'
import * as modelCatalog from '../catalog/catalogStore'

describe('referencesFromEdges（连参考边=喂参考图，headless 兜底）', () => {
  const snap = {
    nodes: [
      { id: 'a', kind: 'image', result: { url: 'oxlyc-local://a.png' } },
      { id: 'b', kind: 'image' },
      { id: 'c', kind: 'image', url: 'oxlyc-local://c.png' },
    ],
    edges: [
      { id: 'e1', source: 'a', target: 'b', mode: 'reference', order: 1 },
      { id: 'e2', source: 'c', target: 'b', mode: 'character_ref', order: 0 },
    ],
    groups: [],
    selectedNodeIds: [],
  } as never
  it('收集指向目标节点的参考类入边的源资产，按 order 排', () => {
    expect(referencesFromEdges(snap, 'b')).toEqual(['oxlyc-local://c.png', 'oxlyc-local://a.png'])
  })
  it('无入边目标返回空', () => {
    expect(referencesFromEdges(snap, 'a')).toEqual([])
  })
  it('非参考类边（first_frame 等）不计入此兜底', () => {
    const s = { ...(snap as object), edges: [{ id: 'e', source: 'a', target: 'b', mode: 'first_frame', order: 0 }] } as never
    expect(referencesFromEdges(s, 'b')).toEqual([])
  })
})

const tempRoots: string[] = []
let mockedDocumentsRoot = ''
let mockedUserDataRoot = ''

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'documents') return mockedDocumentsRoot
      return mockedUserDataRoot
    },
    getAppPath: () => process.cwd(),
  },
}))

function makeTempDir(name = 'oxlyc-capcore-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), name))
  tempRoots.push(dir)
  return dir
}

beforeEach(() => {
  mockedDocumentsRoot = makeTempDir('oxlyc-capcore-documents-')
  mockedUserDataRoot = makeTempDir('oxlyc-capcore-user-data-')
  delete process.env.OXLYC_PROJECTS_DIR
})

afterEach(() => {
  delete process.env.OXLYC_PROJECTS_DIR
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true })
  }
})

describe('capabilityCore/core (磁盘网关：直写 project.json)', () => {
  function shotFixture() {
    const prefs=vi.spyOn(shotModels,'getShotBlockingModelPreferences').mockReturnValue({selected:{
      initial:{vendor:'sixhome',modelKey:'sixhome-image'},edit:{vendor:'sixhome',modelKey:'gpt-image-2.5-sunburst'}},unavailable:{}})
    onTestFinished(()=>prefs.mockRestore())
    const { id: projectId } = createNamedProject('逐镜站位测试')
    const position = { x: 0, y: 0 }
    const video = { id: 'video', title: '镜头 N01', kind: 'video', prompt: '视频原文', position }
    const image = { id: 'diagram', title: '镜头 N01 · 站位', kind: 'image', prompt: '门口站位', position,
      meta: { blockingForVideoNodeId: 'video', sceneDraftKey: 'shot-blocking:video', stagingComposition: true } }
    const foreground = { nodes: [video], edges: [], groups: [] }
    const background = { nodes: [video, image], edges: [], groups: [] }
    const record = readProject(projectId)!
    saveProject(projectId, { ...record, payload: { ...record.payload, generationCanvas: foreground, activeGenerationCanvasId: '01A',
      generationCanvases: [{ id: '01A', name: '01A', snapshot: foreground }, { id: '01B', name: '01B', snapshot: background }] } })
    const gateway = createDiskGateway(projectId), scope = { projectId, canvasId: '01A' }
    const params = { aspect_ratio: '16:9', resolution: '2160p', detail_level: 'medium', count: 1 }
    const args = { nodeId:'diagram', blockingForVideoNodeId:'video', targetCanvasId:'01B', vendor:'sixhome', modelKey:'sixhome-image',
      prompt:image.prompt, intent:'image' as const, params }
    return { projectId, scope, args, gateway, foreground }
  }
  it('keeps a timed-out 6home claim, rechecks the merchant after consent and submits its authorized retry once', async () => {
    const { gateway, projectId, args } = shotFixture()
    const grant = vi.fn(async () => 'fixture-grant')
    const ctx = {makeGateway:() => ({...gateway,confirmSpend:grant}),runTask:vi.fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockResolvedValue({id:'2201',status:'succeeded',assets:[{type:'image',url:'fixture.png'}]})}
    const request = {...args, projectId, modelKey:'gpt-image-2.5-sunburst'}
    const deliveryId = shotDeliveryIdFor(projectId,'01B','diagram','video')
    await expect(dispatch('generate',request,ctx)).rejects.toThrow('timeout')
    const original = readGenerationDelivery(projectId,deliveryId)
    for (const [task,offset] of [['2189',-100],['2192',100]] as const) {
      const id = shotDeliveryIdFor(projectId,'neighbors',task,'v'+task)
      saveGenerationDelivery({...original,id,signature:'anchor',nodeId:task,requestedNodeId:task,canvasId:'neighbors',
        blockingForVideoNodeId:'v'+task,expectedRunId:id,createdAt:original.createdAt+offset,updatedAt:original.createdAt+offset,
        status:'delivered',providerTask:{id:task,kind:'text_to_image',prompt:'原单'+task},results:[{id:id+'-1',type:'image',url:'anchor.png',
          createdAt:original.createdAt,model:request.modelKey,taskId:task,provenance:{modelKey:request.modelKey,provider:'sixhome',timestamp:original.createdAt}}]})
    }
    const empty = {lowerTaskId:'2189',upperTaskId:'2192',scannedIds:['2192','2191','2190','2189'],exactIds:[] as string[]}
    const merchant = vi.spyOn(sixhomeAudit,'auditSixhomeShotOrders').mockResolvedValue(empty)
    const reconcile = (action:string,confirmed?:boolean) => dispatch('canvas.reconcileShotClaim',
      {projectId,targetCanvasId:'01B',videoId:'video',imageNodeId:'diagram',deliveryId,action,confirmed},ctx)
    try {
      await expect(reconcile('inspect')).resolves.toMatchObject({status:'no_visible_match'})
      await expect(reconcile('authorize-retry')).rejects.toThrow('明确')
      await expect(dispatch('generate',request,ctx)).resolves.toMatchObject({status:'generation_unknown'})
      const approval = await reconcile('authorize-retry',true) as {authorizationId:string}
      const retry = {...request,retryAuthorizationId:approval.authorizationId}
      merchant.mockResolvedValueOnce({...empty,exactIds:['2190']})
      await expect(dispatch('generate',retry,ctx)).rejects.toThrow('原单')
      expect(ctx.runTask).toHaveBeenCalledTimes(1)
      expect(readGenerationDelivery(projectId,deliveryId)).toEqual(original)
      await expect(dispatch('generate',retry,ctx)).resolves.toMatchObject({status:'succeeded',nodeId:args.nodeId})
      await expect(dispatch('generate',retry,ctx)).resolves.toMatchObject({status:'succeeded'})
      expect(ctx.runTask).toHaveBeenCalledTimes(2)
      expect(ctx.runTask.mock.calls[1][0].request).toMatchObject({kind:'text_to_image',prompt:blockingLineArtPrompt(args.prompt),
        extras:{modelKey:request.modelKey,idempotencyKey:deliveryId}})
      expect(readGenerationDelivery(projectId,deliveryId)).toMatchObject({id:original.id,signature:original.signature,createdAt:original.createdAt,
        status:'delivered',results:[{taskId:'2201'}]})
    } finally { merchant.mockRestore() }
  })
  it('charges once for a bound background shot, writes the real settings and output there, and reuses its journal on retry', async () => {
    const { scope, args, gateway, foreground, projectId } = shotFixture()
    const close = beginCanvasAssistantTurn(scope)
    const runTask = vi.fn(async () => ({ id:'fixture-only', status:'succeeded', assets:[{type:'image',url:'fixture.png'}] }))
    const call = (overrides: Record<string, unknown> = {}) => dispatch('generate', scopedCanvasParams(scope,'generate',{...args,...overrides}), { makeGateway:() => gateway, runTask })
    try {
      await expect(call({blockingForVideoNodeId:undefined})).rejects.toThrow('不支持')
      await expect(call({blockingForVideoNodeId:'missing'})).rejects.toThrow('视频节点')
      await expect(call({nodeId:'video'})).rejects.toThrow('站位图片节点')
      await expect(call({targetCanvasId:'01A'})).rejects.toThrow('站位图片节点')
      await expect(call({intent:'video'})).rejects.toThrow('intent=image')
      await expect(call({params:{grantId:'fake'}})).rejects.toThrow('不支持此生成参数')
      expect(runTask).not.toHaveBeenCalled()
      const success = await call()
      expect(success).toMatchObject({status:'succeeded',nodeId:'diagram',targetCanvasId:'01B',blockingForVideoNodeId:'video'})
      expect(canvasChatReceipt(scope,'generate',args,success)).toMatchObject({blockingForVideoNodeId:'video',references:[{id:'diagram',canvasId:'01B'}]})
      expect(await call()).toMatchObject({status:'succeeded',nodeId:'diagram'})
      await expect(call({params:{...args.params,resolution:'1080p'}})).rejects.toThrow('不同参数')
      expect(runTask).toHaveBeenCalledTimes(1)
      expect(runTask).toHaveBeenCalledWith({vendor:'sixhome',request:expect.objectContaining({kind:'text_to_image',prompt:blockingLineArtPrompt(args.prompt),
        extras:expect.objectContaining({...args.params,projectId,nodeId:'diagram',sceneName:'01B',modelKey:args.modelKey,grantId:expect.any(String)})})})
      expect((await gateway.readDoc('01B')).nodes[1]).toMatchObject({status:'success',result:{url:'fixture.png',
        provenance:{provider:'sixhome',modelKey:args.modelKey,params:args.params}},meta:{...args.params}})
      expect(readProject(projectId)!.payload).toMatchObject({activeGenerationCanvasId:'01A',generationCanvas:foreground})
    } finally { close() }
  })
  it.each(['running', 'locked'])('delivers an independent shot image once while the video is %s', async condition => {
    const { scope, args, gateway, projectId } = shotFixture()
    const before = await gateway.readDoc('01B')
    const [video, image] = before.nodes
    const cue = { actors: [{ name: '阿宁', color: '蓝色', position: '门口右侧', facing: '窗户' }] }
    const busy = { ...video, prompt: '[素材引用]\n原视频资料\n[镜头描述]\n视频既有正文', locked: condition === 'locked',
      status: condition === 'locked' ? 'idle' : 'running', runs: [{ id: 'video-run', status: condition === 'locked' ? 'idle' : 'running' }],
      meta: { ...video.meta, shotBlockingReferenceMentions: true } }
    const pending = deferredShotVideoIntent(busy, undefined, cue, true)
    const prompt = shotBlockingDrawingPrompt(args.prompt, cue)
    await gateway.apply({ ...before, nodes: [busy, { ...image, prompt, meta: { ...image.meta,
      shotBlockingCue: cue, shotBlockingDeferredVideoSync: pending } }] }, before, '01B')
    const original = await gateway.readDoc('01B')
    const runTask = vi.fn(async () => ({ id: 'image-task', status: 'succeeded', assets: [{ type: 'image', url: 'fixture.png' }] }))
    const close = beginCanvasAssistantTurn(scope)
    try {
      const call = () => dispatch('generate', scopedCanvasParams(scope, 'generate', args), { makeGateway: () => gateway, runTask })
      for (let i = 0; i < 2; i++) await expect(call()).resolves.toMatchObject({ status: 'succeeded', nodeId: image.id })
      expect(runTask).toHaveBeenCalledOnce()
      expect(runTask).toHaveBeenCalledWith({ vendor: args.vendor, request: expect.objectContaining({
        kind: 'text_to_image', prompt: blockingLineArtPrompt(prompt), extras: expect.objectContaining({ nodeId: image.id }) }) })
      const delivered = await gateway.readDoc('01B')
      expect(delivered.nodes.find(node => node.id === video.id)).toEqual(original.nodes.find(node => node.id === video.id))
      expect(delivered.edges).toEqual(original.edges)
      expect(delivered.nodes.find(node => node.id === image.id)).toMatchObject({ status: 'success',
        result: { url: 'fixture.png', shotBlockingCue: cue }, meta: { shotBlockingDeferredVideoSync: pending } })
      const receipt = readGenerationDelivery(projectId, shotDeliveryIdFor(projectId, '01B', image.id, video.id))
      expect(receipt).toMatchObject({ status: 'delivered', receipt: { nodeIds: [image.id] } })
      if (condition === 'running') {
        await gateway.deliverGeneration!({ projectId, canvasId: '01B', id: 'video-run', nodeId: video.id,
          expectedResultId: null, expectedRunId: 'video-run', results: [{ id: 'completed-video', type: 'video', url: 'video.mp4', createdAt: 123 }] }, '01B')
        const completed = await gateway.readDoc('01B')
        expect(completed.nodes.find(node => node.id === image.id)?.meta?.shotBlockingDeferredVideoSync).toBeUndefined()
        expect(completed.nodes.find(node => node.id === video.id)).toMatchObject({ status: 'success', result: { url: 'video.mp4' } })
        expect(completed.edges).toContainEqual(expect.objectContaining({ source: image.id, target: video.id }))
        expect(runTask).toHaveBeenCalledOnce()
      }
    } finally { close() }
  })
  it.each(['throw', 'failed'])('syncs a completed drawing when the background video provider ends with %s', async failure => {
    const { projectId, gateway } = shotFixture()
    const scoped = { ...gateway, readDoc: () => gateway.readDoc('01B'),
      apply: (doc: CanvasSnapshot, baseline?: CanvasSnapshot) => gateway.apply(doc, baseline, '01B'), confirmSpend: async () => 'fixture-grant' }
    const cue = { actors: [{ name: '阿宁', color: '绿色', position: '长桌右侧' }] }
    const run = vi.fn(async () => {
      const before = await scoped.readDoc()
      const [video, image] = before.nodes
      expect(video.status).toBe('running')
      const result = { id: 'ready-image', type: 'image', url: 'diagram.png', shotBlockingCue: cue, createdAt: 123 }
      const pending = deferredShotVideoIntent(video, undefined, cue, true)
      await scoped.apply({ ...before, nodes: [video, { ...image, status: 'success', result,
        meta: { ...image.meta, shotBlockingCue: cue, shotBlockingDeferredVideoSync: pending } }] }, before)
      if (failure === 'throw') throw new Error('fixture video error')
      return { id: 'failed-video', status: 'failed', error: 'fixture video error', assets: [] }
    })
    const generation = generateOnProject({ projectId, nodeId: 'video', vendor: 'fixture', modelKey: 'video', intent: 'video' }, scoped, run)
    if (failure === 'throw') await expect(generation).rejects.toThrow('fixture video error')
    else await expect(generation).resolves.toMatchObject({ status: 'failed' })
    const completed = await scoped.readDoc()
    expect(completed.nodes[0]).toMatchObject({ status: 'error', error: 'fixture video error' })
    expect(completed.nodes[1]).toMatchObject({ status: 'success', result: { id: 'ready-image' } })
    expect(completed.nodes[1].meta?.shotBlockingDeferredVideoSync).toBeUndefined()
    expect(completed.edges).toContainEqual(expect.objectContaining({ source: 'diagram', target: 'video' }))
    expect(run).toHaveBeenCalledOnce()
  })
  it('sends the selected LibTV model and verified shot reference to the CLI edit mode', async () => {
    const { args, gateway, projectId } = shotFixture()
    const vendor = 'libtv-live', modelKey = 'account-image', base = 'https://example.invalid/previous.png'
    const before = await gateway.readDoc('01B')
    const [video, image] = before.nodes
    const target = { ...image, references:[base], meta:{...image.meta, modelVendor:vendor, modelKey} }
    await gateway.apply({ ...before, nodes:[video, target] }, before, '01B')
    const libtvSchema = { modelKey, modality:'image', config:{generateTypes:{text:true}},
      properties:{modeType:{items:{image2image:[1,4]}}} }
    const catalog = vi.spyOn(modelCatalog, 'listModelCatalogModels').mockReturnValue([{modelKey, vendorKey:vendor,
      kind:'image', labelZh:'Account image', enabled:true, meta:{libtvSchema}, imageTaskKinds:['image_edit'], createdAt:'', updatedAt:''}])
    onTestFinished(() => catalog.mockRestore())
    const run = vi.fn(async () => ({id:'fixture', status:'succeeded', assets:[{type:'image',url:'fixture.png'}]}))
    const result = await generateOnProject({ ...args, vendor, modelKey, projectId, params:{} }, {
      ...gateway, readDoc:()=>gateway.readDoc('01B'), apply:(next,expected)=>gateway.apply(next,expected,'01B'),
      deliverGeneration:undefined, confirmSpend:async ()=>'fixture',
    }, run)
    expect(result.status).toBe('succeeded')
    expect(run).toHaveBeenCalledWith({vendor, request:expect.objectContaining({kind:'image_edit',
      extras:expect.objectContaining({modelKey, modeType:'image2image', libtv_images:[base]})})})
  })
  it('submits one real reference file for a bound edit and keeps a later explicit reuse on replay', async () => {
    const { scope, args, gateway, projectId } = shotFixture()
    const close = beginCanvasAssistantTurn(scope)
    // Three RGBA pixels: fully transparent dark grey, solid red and 50% blue.
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAAEUlEQVR4nGMISM9j+M8ARg0AG/cEo2H6SloAAAAASUVORK5CYII=', 'base64')
    const { data: { url } } = writeAsset(projectId, png, 'base.png', 'image/png', { kind: 'generated' }) as {data:{url:string}}
    const before = await gateway.readDoc('01B')
    const [video, image] = before.nodes
    const result = { type: 'image', id: 'base-result', url }
    const source = { ...image, id: 'base', status: 'success', result, meta: { blockingForVideoNodeId: 'video9', sceneDraftKey: 'shot-blocking:video9' } }
    const prompt = '仅将门边蓝线人物移至桌旁。'
    const editPrompt = blockingEditLineArtPrompt(prompt)
    expect(editPrompt).toContain('保持纯白背景')
    expect(blockingEditLineArtPrompt(editPrompt)).toBe(editPrompt)
    let bound = true
    const target = { ...image, references: [url], prompt, meta: { ...image.meta, blockingBaseImageNodeId: source.id, blockingBaseResultId: result.id } }
    await gateway.apply({ ...before, nodes: [{ ...video, shotIndex: 8 }, target, { ...video, id: 'video9', shotIndex: 9 }, source] }, before, '01B')
    const session = vi.spyOn(sixhomeSession, 'ensureSixhomeSession').mockResolvedValue('session')
    const transport = vi.spyOn(sixhomeSession, 'sixhomeFetch').mockImplementation(async (endpoint, init) => {
      let response = ''
      if (endpoint === SIXHOME_IMAGE_ENDPOINTS.uploadImage) {
        const multipart = init!.body as Buffer
        const start = multipart.indexOf(png.subarray(0,8)), end = multipart.indexOf(png.subarray(-12),start)
        expect(start).toBeGreaterThan(0)
        expect(end).toBeGreaterThan(start)
        const sent = multipart.subarray(start,end+12)
        if (bound) {
          expect(sent[25]).toBe(2) // PNG colour type RGB, no alpha.
          const pixels = execFileSync(resolveFfmpegPath(),['-v','error','-i','pipe:0','-frames:v','1',
            '-f','rawvideo','-pix_fmt','rgb24','pipe:1'],{input:sent,windowsHide:true})
          expect([...pixels]).toEqual([255,255,255,255,0,0,127,127,255])
        } else expect(sent).toEqual(png)
        response = JSON.stringify({ code: 200, data: { fileId: 72 } })
      } else if (endpoint === SIXHOME_IMAGE_ENDPOINTS.submit) {
        expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toMatchObject({
          prompt: bound ? editPrompt : prompt, modelKey: 'gpt-image-2.5-sunburst', referenceImages: '[72]', imageCount: '1',
        })
        if (bound) expect(Object.fromEntries(new URLSearchParams(String(init?.body)))).toMatchObject({quality:'2160p',aspectRatio:'16:9'})
        response = '<div class="cv-card ci-card"><span class="label label-default">#9422</span><div class="cv-card-prompt">'+(bound?editPrompt:prompt)+'</div></div>'
      } else if (![String(SIXHOME_IMAGE_ENDPOINTS.taskList), SIXHOME_IMAGE_ENDPOINTS.createPage].includes(endpoint)) throw new Error('unexpected endpoint')
      return { status: 200, finalUrl: 'https://example.invalid'+endpoint, contentType:'text/html', bytes: Buffer.from(response) }
    })
    const runTask = vi.fn(async ({request}: {request: unknown}) => {
      expect(request).toMatchObject({kind:'image_edit', prompt:editPrompt, extras:{shotBlockingWhiteBase:true,referenceImages:[url],referenceImageUrls:[url]}})
      const context = templateContext(request as never, {modelKey:'gpt-image-2.5-sunburst'} as never, '', {}, SIXHOME_IMAGE_PARAM_MAP)
      const id = await submitSixhomeImageTask({projectId, context} as never)
      return {id,status:'succeeded',assets:[{type:'image',url:'new.png'}]}
    })
    const call = (extra: Record<string,unknown> = {}) => dispatch('generate', scopedCanvasParams(scope,'generate',{
      ...args, modelKey:'gpt-image-2.5-sunburst', prompt, ...extra,
    }), {makeGateway:()=>gateway,runTask})
    try {
      await expect(call({kind:'text_to_image'})).rejects.toThrow('intent=image')
      await expect(call({references:['wrong-canvas.png']})).rejects.toThrow('底图')
      expect(await call()).toMatchObject({status:'succeeded'})
      expect(await call()).toMatchObject({status:'succeeded'})
      expect(transport.mock.calls.filter(([p])=>p===SIXHOME_IMAGE_ENDPOINTS.uploadImage)).toHaveLength(1)
      expect(transport.mock.calls.filter(([p])=>p===SIXHOME_IMAGE_ENDPOINTS.submit)).toHaveLength(1)
      const delivered = await gateway.readDoc('01B')
      await gateway.apply({...delivered,nodes:delivered.nodes.map(n=>n.id===target.id?{...n,result,meta:{...n.meta,
        shotBlockingReuse:{canvasId:'01B',imageNodeId:source.id,videoId:'video9',resultId:result.id}}}:n)},delivered,'01B')
      expect(await call()).toMatchObject({status:'succeeded',assets:[{url}]})
      expect((await gateway.readDoc('01B')).nodes.find(n=>n.id===target.id)?.result).toEqual(result)
      expect(runTask).toHaveBeenCalledTimes(1)
      for (const missing of [[], ['oxlyc-local://asset/'+projectId+'/missing.png']]) {
        await expect(submitSixhomeImageTask({projectId,context:{request:{kind:'image_edit',params:{reference_image_urls:missing}},
          model:{modelKey:'gpt-image-2.5-sunburst'}}} as never)).rejects.toThrow('图')
      }
      expect(transport.mock.calls.filter(([p])=>p===SIXHOME_IMAGE_ENDPOINTS.submit)).toHaveLength(1)
      bound = false
      const ordinary = {kind:'image_edit',prompt,extras:{referenceImageUrls:[url],referenceImages:[url]}}
      const context = templateContext(ordinary as never,{modelKey:'gpt-image-2.5-sunburst'} as never,'',{},SIXHOME_IMAGE_PARAM_MAP)
      await submitSixhomeImageTask({projectId,context} as never)
      const { filePath } = await materializeAssetToPath(url,projectId,os.tmpdir())
      expect(fs.readFileSync(filePath)).toEqual(png)
    } finally { transport.mockRestore(); session.mockRestore(); close() }
  })
  it('never double-submits a pending or unknown paid shot and leaves a denied draft untouched', async () => {
    const { scope, args, gateway, projectId } = shotFixture()
    const runTask = vi.fn(async () => { throw new Error('模拟超时，供应商状态未知') })
    const call = (params: Record<string, unknown>) => dispatch('generate', {projectId,...args,...params}, {makeGateway:() => gateway,runTask})
    vi.spyOn(gateway,'confirmSpend').mockResolvedValue(null)
    await expect(call({})).rejects.toThrow('未获费用确认')
    expect((await gateway.readDoc('01B')).nodes[1].runs).toBeUndefined()
    const close = beginCanvasAssistantTurn(scope)
    try {
      const leased = scopedCanvasParams(scope,'generate',args)
      const attempts = await Promise.allSettled([call(leased),call(leased)])
      expect(attempts.every(attempt => attempt.status === 'rejected')).toBe(true)
      expect(await call(leased)).toMatchObject({status:'generation_unknown'})
      expect(runTask).toHaveBeenCalledTimes(1)
    } finally { close() }
  })
  it.each([false,true])('recovers the contracted 4K edit on its existing provider order (legacy journal=%s)',async legacy=>{
    const {args,projectId,gateway}=shotFixture(),before=await gateway.readDoc('01B')
    const image=before.nodes[1],url='oxlyc-local://asset/'+projectId+'/assets/generated/source.png'
    const [video]=before.nodes
    const source={...image,id:'src',status:'success',result:{id:'source-png',type:'image',url},
      meta:{...image.meta,sceneDraftKey:'shot-blocking:older',blockingForVideoNodeId:'older'}}
    const target={...image,references:[url],meta:{...image.meta,blockingBaseImageNodeId:'src',blockingBaseResultId:'source-png'}}
    await gateway.apply({...before,nodes:[video,target,{...video,id:'older'},source]},before,'01B')
    const ctx={makeGateway:()=>({...gateway,confirmSpend:async()=>'grant'}),runTask:vi.fn(async()=>({id:'order-4k',status:'queued',assets:[]}))}
    const generate={...args,projectId,modelKey:'gemini-3.0'}
    await dispatch('generate',generate,ctx)
    const id=shotDeliveryIdFor(projectId,'01B','diagram','video'),record=readGenerationDelivery(projectId,id)
    expect(record).toMatchObject({shotBlocking4kDelivery:true,providerTask:{id:'order-4k',kind:'image_edit'}})
    if(legacy){delete record.shotBlocking4kDelivery;saveGenerationDelivery(record)}
    const fetchTaskResult=vi.fn(async()=>({result:{id:'order-4k',status:'succeeded',assets:[{url:'local.png',type:'image',width:3840,height:2160}]}}))
    await dispatch('generate',generate,{...ctx,fetchTaskResult})
    expect(fetchTaskResult).toHaveBeenCalledWith(expect.objectContaining({taskId:'order-4k',shotBlocking4kDelivery:true}))
    expect((await gateway.readDoc('01B')).nodes[1].result).toMatchObject({taskId:'order-4k',width:3840,height:2160})
    expect(ctx.runTask).toHaveBeenCalledTimes(1)
  })
  it('polls an acknowledged shot by the original provider task without spending again', async () => {
    const { scope, args, gateway } = shotFixture()
    const close = beginCanvasAssistantTurn(scope)
    try {
      const runTask = vi.fn(async () => ({ id:'already-paid', status:'queued', assets:[] }))
      const params = scopedCanvasParams(scope,'generate',args)
      await expect(dispatch('generate', params, {makeGateway:() => gateway,runTask})).resolves.toMatchObject({status:'queued'})
      const fetchTaskResult = vi.fn(async () => ({result:{status:'succeeded',assets:[{url:'recovered.png',type:'image'}]}}))
      await expect(dispatch('generate', params, {makeGateway:() => gateway,runTask,fetchTaskResult}))
        .resolves.toMatchObject({status:'succeeded',nodeId:'diagram',targetCanvasId:'01B'})
      expect(fetchTaskResult).toHaveBeenCalledWith(expect.objectContaining({taskId:'already-paid',nodeId:'diagram',sceneName:'01B',modelKey:args.modelKey}))
      expect(runTask).toHaveBeenCalledTimes(1)
      expect((await gateway.readDoc('01B')).nodes[1].result).toMatchObject({url:'recovered.png',taskId:'already-paid'})
    } finally { close() }
  })
  it('preserves updated user content when a shot or prompt changes during paid approval', async () => {
    const { args, gateway, projectId } = shotFixture()
    vi.spyOn(gateway,'confirmSpend').mockImplementation(async () => {
      const before = await gateway.readDoc('01B')
      await gateway.apply({...before,nodes:before.nodes.map(node => node.id==='diagram' ? {...node,prompt:'人工修改'} : node)},before,'01B')
      return 'test-grant'
    })
    const runTask = vi.fn()
    await expect(dispatch('generate',{...args,projectId},{makeGateway:() => gateway,runTask})).rejects.toThrow('画布已变化')
    expect(runTask).not.toHaveBeenCalled()
    expect((await gateway.readDoc('01B')).nodes[1].prompt).toBe('人工修改')
  })
  it('reads and versions the current rich text instead of the separate writing instruction', async () => {
    const body = '第一场。'.repeat(1000) + '完。'
    const document = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })
    const node = { id: 'n', kind: 'text', title: '文本', prompt: '从另一个角度续写', position: { x: 0, y: 0 }, contentJson: document(body) }
    const gateway: ProjectGateway = { readDoc: async () => ({ nodes: [node], edges: [] }), apply: vi.fn(), confirmPlan: vi.fn(), confirmSpend: vi.fn() }
    const read = async (args = {}) => canvasReadView(await readProjectCanvas(gateway), { nodeId: node.id, ...args })
    const start = await read()
    if (!('version' in start)) throw new Error('expected node')
    expect(start.totalCharacters).toBe(body.length)
    const args = { version: start.version, promptOffset: start.nextOffset }
    const end = await read(args)
    if (!('prompt' in end)) throw new Error('expected final page')
    expect(start.prompt + end.prompt).toBe(body)
    node.contentJson = document('用户刚刚修改过正文')
    await expect(read(args)).rejects.toThrow('变化')
    await expect(setProjectNodePrompt(gateway, node.id, '旧改稿', undefined, '', start.version)).rejects.toThrow('版本已变化')
    expect(gateway.apply).not.toHaveBeenCalled()
    const fresh = await read()
    if (!('version' in fresh)) throw new Error('expected fresh node')
    await expect(setProjectNodePrompt(gateway, node.id, '新改稿', undefined, '', fresh.version)).resolves.toEqual({ changed: true })
    expect(gateway.apply).toHaveBeenCalledTimes(1)
  })
  it('locks an explicitly selected previous canvas across reads, edits and deletion even with duplicate node IDs', async () => {
    const project = createNamedProject('上张画布测试')
    const record = readProject(project.id)!
    const board = (id: string) => ({ id, name: '同名', snapshot: { nodes: [
      { id: 'copy', title: '同名', prompt: id, kind: 'text', position: { x: 0, y: 0 } },
    ], edges: [], groups: [] } })
    const current = board('active'), previous = board('previous')
    saveProject(project.id, { ...record, payload: { ...record.payload, activeGenerationCanvasId: current.id,
      generationCanvas: current.snapshot, generationCanvases: [current, previous] } })
    const scope = { projectId: project.id, canvasId: current.id, threadId: 'operation' }
    const release = beginCanvasAssistantTurn({ ...scope, operationCanvasId: previous.id, message: '改一下之前画布的提示词' })
    const gateway = createDiskGateway(project.id), runTask = vi.fn()
    const call = (method: string, params: Record<string, unknown>) =>
      dispatch(method, scopedCanvasParams(scope, method, params), { makeGateway: () => gateway, runTask })
    try {
      const read = () => call('canvas.read', { nodeId: 'copy' }) as Promise<Awaited<ReturnType<typeof readProjectCanvas>>>
      expect(await read()).toMatchObject({ targetCanvasId: previous.id, nodes: [{ prompt: previous.id }] })
      await expect(call('canvas.setPrompt', { nodeId: 'copy', prompt: 'new' })).resolves.toMatchObject({ targetCanvasId: previous.id })
      expect((await read()).nodes[0].prompt).toBe('new')
      for (const method of ['canvas.read', 'canvas.setPrompt', 'canvas.deleteNodes', 'canvas.addNodes', 'generate', 'canvas.edit']) {
        await expect(call(method, { targetCanvasId: current.id, nodeId: 'copy', nodeIds: ['copy'], prompt: 'wrong' }))
          .rejects.toMatchObject({ reason: 'target_out_of_scope' })
      }
      await expect(call('canvas.deleteNodes', { nodeIds: ['copy'] })).resolves.toEqual({ deleted: ['copy'] })
      expect((await gateway.readDoc(current.id)).nodes[0].prompt).toBe(current.id)
      expect((await gateway.readDoc(previous.id)).nodes).toHaveLength(0)
      expect(runTask).not.toHaveBeenCalled()
    } finally { release() }
  })
  it('locates the exact node owner and edits it while preserving the active scene, mirror, layout and other nodes', async () => {
    const project = createNamedProject('画布定位测试')
    const record = readProject(project.id)!
    const node = (id: string, title: string, prompt: string) => ({ id, title, prompt, kind: 'text', position: { x: 0, y: 0 } })
    const a = { nodes: [node('duplicate', '镜头', 'A'), node('old-asset', '红队群像', '资产')], edges: [], groups: [], zoom: 1.75 }
    const b = { nodes: [node('duplicate', '镜头', 'B'), node('other-shot', '镜头', 'B原文')], edges: [], groups: [], zoom: 2 }
    saveProject(project.id, { ...record, payload: { ...record.payload, activeGenerationCanvasId: 'a', generationCanvas: a,
      generationCanvases: [{ id: 'a', name: '01A', snapshot: a }, { id: 'b', name: '01B', snapshot: b }] } })
    const gateway = createDiskGateway(project.id), scope = { projectId: project.id, canvasId: 'a' }
    const close = beginCanvasAssistantTurn(scope)
    const runTask = vi.fn()
    const call = (method: string, params: Record<string, unknown>) =>
      dispatch(method, scopedCanvasParams(scope, method, params), { makeGateway: () => gateway, runTask })
    try {
      const args = { nodeId: 'other-shot' }
      const result = await call('canvas.read', args) as Awaited<ReturnType<typeof readProjectCanvas>>
      const view = canvasReadView(result, args)
      expect(view).toMatchObject({ targetCanvasId: 'b', canvasName: '01B', nodeId: args.nodeId, kind: 'text', prompt: 'B原文' })
      if (!('version' in view)) throw new Error('测试没有读到目标节点')
      await expect(call('canvas.read', { nodeId: 'duplicate' })).rejects.toThrow(/targetCanvasId.*01A.*01B/)
      await expect(call('canvas.setPrompt', { ...args, prompt: '不应写入' })).rejects.toThrow('version')
      await expect(call('canvas.setPrompt', { targetCanvasId: 'b', nodeId: 'old-asset', prompt: '不应写入' })).rejects.toThrow(/01B.*old-asset/)
      await expect(call('canvas.setPrompt', { ...args, targetCanvasId: 'unknown', prompt: '不应写入' })).rejects.toThrow('不在本项目')
      const updated = await call('canvas.setPrompt', { ...args, version: view.version, prompt: '修订后的 B' })
      expect(updated).toEqual({ changed: true, targetCanvasId: 'b' })
      expect(canvasChatReceipt(scope, 'canvas.setPrompt', args, updated).references?.[0]).toMatchObject({ canvasId: 'b', id: args.nodeId })
      await expect(call('canvas.setPrompt', { ...args, version: view.version, prompt: '过期' })).rejects.toThrow('版本已变化')
      await expect(call('canvas.deleteNodes', { nodeIds: ['other-shot'] })).rejects.toThrow('按场次')
      await expect(call('canvas.deleteNodes', { targetCanvasId: 'b', nodeIds: ['duplicate', 'old-asset'] })).rejects.toThrow('未删除任何节点')
      const payload = readProject(project.id)!.payload
      expect(payload).toMatchObject({ activeGenerationCanvasId: 'a', generationCanvas: a, generationCanvases: [
        { id: 'a', snapshot: a }, { id: 'b', snapshot: { zoom: 2, nodes: [b.nodes[0], { ...b.nodes[1], prompt: '修订后的 B' }] } }] })
      expect(await call('canvas.deleteNodes', { targetCanvasId: 'b', nodeIds: ['duplicate'] })).toEqual({ deleted: ['duplicate'] })
      expect(readProject(project.id)!.payload).toMatchObject({ activeGenerationCanvasId: 'a', generationCanvas: a,
        generationCanvases: [{ id: 'a', snapshot: a }, { id: 'b', snapshot: { nodes: [{ id: 'other-shot' }] } }] })
      expect(runTask).not.toHaveBeenCalled()
    } finally { close() }
  })
  it('submits unillustrated legacy cards as text, then includes their image when one becomes available', async () => {
    const { id: projectId } = createNamedProject('视频资产引用')
    const base = 'oxlyc-local://asset/' + projectId + '/'
    const id = 'drama-character-A', card = { id, category: 'character', name: '演员A', usages: [] }
    const pinned = base + 'files/pinned%20version.png', working = base + 'files/working.png'
    const prompt = '[素材引用]\n@[asset:' + base + id + '] @[asset:' + pinned + ']'
    const root = projectDirById(projectId)!
    const library = { assets: [card], scenes: [] }
    writeDramaDocument(root, projectId, 0, { library })
    const gateway = createDiskGateway(projectId)
    const confirmSpend = vi.spyOn(gateway, 'confirmSpend').mockResolvedValue('grant')
    const run = vi.fn(async () => ({ id: 'local-test', status: 'succeeded', assets: [] }))
    const input = { projectId, prompt, vendor: 'sixhome', modelKey: 'test', intent: 'video' as const }
    await generateOnProject(input, gateway, run)
    expect(confirmSpend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: '[素材引用]\n演员A @图1' }))
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ kind: 'image_to_video',
      prompt: '[素材引用]\n演员A @图1', extras: expect.objectContaining({ referenceImageUrls: [pinned] }) }) }))
    writeDramaDocument(root, projectId, 1, { library, generation: { [id]: { provisional: { url: working, projectId } } } })
    await generateOnProject(input, gateway, run)
    expect(confirmSpend).toHaveBeenCalledWith(expect.objectContaining({ prompt: '[素材引用]\n@图1 @图2' }))
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ kind: 'image_to_video',
      prompt: '[素材引用]\n@图1 @图2', extras: expect.objectContaining({ referenceImages: [working, pinned], referenceImageUrls: [working, pinned] }) }) }))
  })
  it('submits the approved image for a legacy physical card mention with no edge or remaining history', async () => {
    const { projectId, gateway } = shotFixture()
    const canvas = await gateway.readDoc()
    const id = 'drama-character-valeria', name = 'Valeria Vance'
    const url = (file: string) => 'oxlyc-local://asset/' + projectId + '/.oxlyc/drama-media/' + file + '.png'
    const [old, final, extra] = ['old', 'approved', 'crowd'].map(url)
    writeDramaDocument(projectDirById(projectId)!, projectId, 0, {
      library: { assets: [{ id, category: 'character', name, usages: [] }], scenes: [] },
      generation: { [id]: { selected: { url: final, projectId } } },
    })
    const prompt = '[素材引用]\n@[asset:' + encodeURIComponent(old) + '] Valeria；'
    const shot = { ...canvas.nodes[0], prompt, references: [extra, old], meta: { videoAssetBindings: [{ id, name, tag: 'Valeria' }] } }
    await gateway.apply({ ...canvas, nodes: [shot], edges: [] }, canvas, canvas.capabilityCanvasId)
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    await generateOnProject({ projectId, nodeId: shot.id, vendor: 'fixture', modelKey: 'video', intent: 'video' },
      { ...gateway, confirmSpend: async () => 'test' }, run)
    expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ request: expect.objectContaining({
      prompt: '[素材引用]\n@image2 Valeria；', extras: expect.objectContaining({ referenceImages: [extra, final], referenceImageUrls: [extra, final] }),
    }) }))
  })
  it('submits the fifth scene anchor after the four existing image slots even when it appears first in the prompt', async () => {
    const { projectId, gateway } = shotFixture(), canvas = await gateway.readDoc()
    const file = (key: string) => 'oxlyc-local://asset/' + projectId + '/.oxlyc/drama-media/' + key + '.png'
    const name = '宴会厅洗手间', id = 'drama-scene-bathroom', final = file('approved')
    const prior = ['valeria', 'mateo', 'julian', 'hall'].map(file)
    const sources = prior.map((url, i) => ({ id: 'source-' + i, title: '素材' + i, kind: 'asset', position: { x: i, y: 0 },
      result: { id: 'picture-' + i, type: 'image', url } }))
    const modes = ['first_frame', 'last_frame', 'reference', 'reference']
    const edges = sources.map((source, i) => ({ id: 'edge-' + i, source: source.id, target: canvas.nodes[0].id, order: i, mode: modes[i] }))
    writeDramaDocument(projectDirById(projectId)!, projectId, 0, {
      library: { assets: [{ id, category: 'scene', name, usages: [] }], scenes: [] },
      generation: { [id]: { selected: { url: final, projectId } } },
    })
    const prompt = '[参考图锚定]\n@宴会厅洗手间　场景总图。保留原文。\n' +
      prior.map(url => '@[asset:' + encodeURIComponent(url) + ']').join('\n') + '\n[分镜]\n镜头向左。'
    const shot = { ...canvas.nodes[0], prompt }
    await gateway.apply({ ...canvas, nodes: [shot, ...sources], edges }, canvas, canvas.capabilityCanvasId)
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    await generateOnProject({ projectId, nodeId: shot.id, vendor: 'sixhome', modelKey: 'fixture', intent: 'video' },
      { ...gateway, confirmSpend: async () => 'test' }, run)
    expect(run).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ request: expect.objectContaining({
      prompt: expect.stringMatching(/@图5[^\n]*场景总图。保留原文。\n@图1\n@图2\n@图3\n@图4/u),
      extras: expect.objectContaining({ referenceImages: [...prior, final], referenceImageUrls: [...prior, final] }),
    }) }))
  })
  it('uses a same-name image on the target canvas before siblings and submits text alone while the local image is pending', async () => {
    const { projectId, gateway } = shotFixture()
    const target = await gateway.readDoc('01B'), other = await gateway.readDoc('01A')
    const name = '手机', card = buildDramaCardReference(projectId, 'prop-phone', name)
    const prompt = '[素材引用]\n@[asset:' + encodeURIComponent(card) + '] 手机；'
    const file = (canvas: string) => 'oxlyc-local://asset/' + projectId + '/' + canvas + '.png'
    const phone = { id: 'phone', kind: 'image', title: name, position: { x: 0, y: 0 } }
    const shot = { ...target.nodes[0], prompt, references: [card] }
    await gateway.apply({ ...other, nodes: [{ ...phone, result: { type: 'image', url: file('other') } }] }, other, '01A')
    const run = vi.fn(async (_input: { request: unknown }) => ({ status: 'succeeded', assets: [] }))
    const confirmSpend = vi.fn(async () => 'test-grant')
    const submit = async (local: typeof target.nodes, params: Record<string, unknown>) => {
      const current = await gateway.readDoc('01B')
      await gateway.apply({ ...current, nodes: [shot, ...local] }, current, '01B')
      await generateOnProject({ projectId, nodeId: shot.id, intent: 'video', vendor: 'fixture', modelKey: 'text-or-image', params }, {
        ...gateway, readDoc: () => gateway.readDoc('01B'), apply: (next, expected) => gateway.apply(next, expected, '01B'), confirmSpend,
      }, run)
      return run.mock.lastCall![0].request as { kind: string; prompt: string; extras: Record<string, unknown> }
    }
    const pending = await submit([phone], { image_url: card, firstFrameUrl: card, input_urls: [card] })
    expect(pending).toMatchObject({ kind: 'text_to_video', prompt: '[素材引用]\n手机；', extras: { referenceImageUrls: [], input_urls: [] } })
    expect(pending.extras).not.toHaveProperty('image_url')
    expect(pending.extras).not.toHaveProperty('firstFrameUrl')
    expect(confirmSpend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: pending.prompt }))
    const local = await submit([{ ...phone, result: { type: 'image', url: file('local') } }], {})
    expect(local).toMatchObject({ kind: 'image_to_video', prompt: '[素材引用]\n@image1 手机；', extras: { referenceImages: [file('local')] } })
    const remote = await submit([], { lastFrameUrl: card })
    expect(remote).toMatchObject({ kind: 'image_to_video', extras: { referenceImages: [file('other')], lastFrameUrl: file('other') } })
  })
  it('projects bound text names from stored drafts into their original media slots, including extensionless sibling files', async () => {
    const { projectId, gateway } = shotFixture()
    const other = await gateway.readDoc('01A'), target = await gateway.readDoc('01B')
    const url = 'oxlyc-local://asset/' + projectId + '/media/voice-take'
    const voice = { ...other.nodes[0], id: 'actor-voice', kind: 'audio', title: '旁白',
      result: { type: 'audio', url, provenance: { prompt: '配音提示词' } }, history: [{ prompt: '旧稿' }] }
    await gateway.apply({ ...other, nodes: [voice] }, other, '01A')
    expect(await gateway.readOtherReferenceCanvases!('01B')).toEqual([
      { id: '01A', nodes: [{ id: voice.id, kind: voice.kind, title: voice.title, result: { type: 'audio', url } }] },
    ])
    const draft = { ...target.nodes[0], prompt: '[素材引用]\n@手机\n@旁白', meta: { videoAssetBindings: [
      { id: 'phone', name: '手机', tag: '手机' },
      { id: 'node:01A:actor-voice', name: voice.title, tag: voice.title, canvasId: '01A', nodeId: voice.id },
    ] } }
    await gateway.apply({ ...target, nodes: [draft] }, target, '01B')
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    await generateOnProject({ projectId, nodeId: draft.id, vendor: 'fixture', modelKey: 'video', intent: 'video' },
      { ...gateway, readDoc: () => gateway.readDoc('01B'), apply: (next, expected) => gateway.apply(next, expected, '01B'),
        confirmSpend: async () => 'test' }, run)
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({
      prompt: '[素材引用]\n手机\n@audio1', extras: expect.objectContaining({ referenceAudioUrls: [url], referenceImages: [] }),
    }) }))
  })
  it('resolves a logical card within the target canvas before spending and preserves a previously selected file', async () => {
    const { projectId, gateway } = shotFixture()
    const canvas = await gateway.readDoc('01B')
    const cardId = 'scene-20-medical', title = '场馆医疗区'
    const file = (name: string) => 'oxlyc-local://asset/' + projectId + '/images/' + name
    const marker = (url: string) => '@[asset:' + encodeURIComponent(url) + ']'
    const actor = file('doctor.png'), day = file('medical-day.png'), night = file('medical-night.png')
    const prompt = '[素材引用]\n' + marker(actor) + '\n' + marker(buildDramaCardReference(projectId, cardId, title))
    const shot = { ...canvas.nodes[0], prompt }
    const dayNode = { ...canvas.nodes[1], id: 'medical-day', title, meta: {}, result: { type: 'image', url: day } }
    const nightNode = { ...dayNode, id: 'medical-night', result: { type: 'image', url: night } }
    const confirmSpend = vi.fn(async () => 'test-grant')
    const transport = vi.fn(async () => ({ id: 'test-video', status: 'succeeded', assets: [] }))
    const submit = () => generateOnProject({ projectId, nodeId: shot.id, vendor: 'sixhome', modelKey: 'video', intent: 'video' },
      { ...gateway, readDoc: () => gateway.readDoc('01B'), apply: (next, expected) => gateway.apply(next, expected, '01B'),
        deliverGeneration: undefined, confirmSpend }, transport)
    await gateway.apply({ ...canvas, nodes: [shot, dayNode, nightNode] }, canvas, '01B')
    await expect(submit()).rejects.toThrow('多张名为「场馆医疗区」')
    expect(confirmSpend).not.toHaveBeenCalled()
    expect(transport).not.toHaveBeenCalled()
    const current = await gateway.readDoc('01B')
    const pinned = { ...shot, meta: { videoAssetBindings: [{ id: 'choice', replacesCardId: cardId, imageUrl: night }] } }
    await gateway.apply({ ...current, nodes: [pinned, dayNode, nightNode] }, current, '01B')
    await submit()
    expect(confirmSpend).toHaveBeenCalledOnce()
    expect(transport).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({
      prompt: '[素材引用]\n@图1\n@图2', extras: expect.objectContaining({ referenceImageUrls: [actor, night] }),
    }) }))
  })
  it('sends scoped opening and closing positions to the paid video runner as text while leaving the original shot intact',async()=>{
    const {projectId,gateway}=shotFixture(),before=await gateway.readDoc('01B'),[video,image]=before.nodes
    const cue=(position:string)=>({actors:[{name:'NOAH',color:'红色',position,facing:'球门'}]})
    const author='门将沿栏杆向前，镜头不动。'
    const v={...video,prompt:author,meta:{shotBlockingEndpoints:{startVideoId:'previous',endVideoId:video.id}}}
    const current={...image,meta:{...image.meta,shotBlockingCue:cue('门右')}}
    const old={...image,id:'old-map',meta:{blockingForVideoNodeId:'previous',sceneDraftKey:'shot-blocking:previous',shotBlockingCue:cue('门左')}}
    await gateway.apply({...before,nodes:[v,current,{...video,id:'previous'},old]},before,'01B')
    const runTask=vi.fn(async()=>({id:'video-1',status:'succeeded',assets:[{type:'video',url:'fixture.mp4'}]}))
    const active={...gateway,readDoc:()=>gateway.readDoc('01B'),apply:(next:CanvasSnapshot,expected?:CanvasSnapshot)=>gateway.apply(next,expected,'01B'),
      deliverGeneration:undefined,confirmSpend:vi.fn(async()=> 'test')}
    await generateOnProject({projectId,nodeId:v.id,vendor:'sixhome',modelKey:'video',intent:'video'},active,runTask)
    const sent=(runTask.mock.calls as unknown as Array<[{request:{kind:string;prompt:string;extras:Record<string,unknown>}}]>)[0][0].request
    expect(sent.kind).toBe('text_to_video')
    expect(sent.prompt).toContain(author)
    expect(sent.prompt).toContain('起始站位：NOAH（线色：红色）位于门左，面向球门。')
    expect(sent.prompt).toContain('结束站位：NOAH（线色：红色）位于门右，面向球门。')
    expect(sent.extras.referenceImages).toBeUndefined()
    expect((await gateway.readDoc('01B')).nodes.find(x=>x.id===v.id)?.prompt).toBe(author)
  })
  it('sends explicitly mentioned diagrams in actual Sixhome image slots and preserves actor, audio and numbering',async()=>{
    const {projectId,gateway}=shotFixture(),before=await gateway.readDoc('01B'),[video,image]=before.nodes
    const media=(name:string)=>'oxlyc-local://asset/'+projectId+'/assets/generated/'+name
    const actor=media('actor.png'),map=media('spatial.png'),hidden=media('other.png'),audio=media('声.wav')
    const mention=(url:string)=>'@[asset:'+encodeURIComponent(url)+']'
    const prompt='人物绕过冰门。\n[素材引用]\n角色 '+mention(actor)+'\n起始站位 '+mention(map)+'\n结束站位 '+mention(map)+'\n原声 '+mention(audio)
    const cue={actors:[{name:'陆',color:'绿色',position:'门后',facing:'门外'}]}
    const v={...video,prompt,meta:{vendor:'sixhome',modelKey:'seedance-2.5',archetype:{id:'sixhome-video',modeId:'reference'},
      referenceImageUrls:[actor]}}
    const owned={...image,result:{id:'r',type:'image',url:map},history:[{id:'old',type:'image',url:hidden}],
      meta:{...image.meta,shotBlockingCue:cue}}
    await gateway.apply({...before,nodes:[v,owned]},before,'01B')
    const grant=vi.fn(async()=>'fixture'),ctx={makeGateway:()=>({...gateway,confirmSpend:grant}),
      runTask:vi.fn(async(_call:unknown)=>({id:'video-order',status:'succeeded',assets:[{type:'video',url:'fixture.mp4'}]}))}
    // A model with no image-reference profile, an explicitly chosen frame-only mode and a diagram as frame all stop before spending.
    const input={projectId,nodeId:v.id,targetCanvasId:'01B',vendor:'sixhome',modelKey:'seedance-2.5',intent:'video',references:[actor,hidden]}
    const run=(params:Record<string,unknown>={})=>generateOnProject({...input,...params} as Parameters<typeof generateOnProject>[0],{
      ...gateway,readDoc:()=>gateway.readDoc('01B'),apply:(next,expected)=>gateway.apply(next,expected,'01B'),deliverGeneration:undefined,confirmSpend:grant,
    },ctx.runTask)
    await expect(run({modelKey:'no-ref-model'})).rejects.toThrow('普通图片参考')
    await expect(run({params:{archetype:{id:'sixhome-video',modeId:'firstLast'}}})).rejects.toThrow('普通图片参考')
    await expect(run({params:{firstFrameUrl:map}})).rejects.toThrow(/首尾帧|首帧/)
    expect(grant).not.toHaveBeenCalled()
    await run({params:{archetypeInput:{reference_audio_urls:[audio]}}})
    const {request}=ctx.runTask.mock.calls[0][0] as {request:{kind:string;prompt:string;extras:Record<string,unknown>}}
    const wire=templateContext(request as never,{modelKey:'seedance-2.5'} as never,'',{},SIXHOME_PARAM_MAP)
    expect(request.kind).toBe('image_to_video')
    expect(wire.request.params).toMatchObject({reference_image_urls:[actor,map],reference_audio_urls:[audio]})
    expect(request.prompt).toContain('角色 @图1')
    expect(request.prompt).toContain('起始站位 @图2')
    expect(request.prompt).toContain('结束站位 @图2')
    expect(request.prompt).toMatch(/@图2 这是人物站位参考图。[^\n]*严禁在视频的任何一帧中展示本图或其局部/u)
    expect(request.prompt).not.toContain('@图1 这是人物站位参考图')
    expect(request.prompt).toContain('原声 @音频1')
    expect(request.prompt).toContain('手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。')
    expect(JSON.stringify(request.extras)).not.toContain(hidden)
    expect(request.extras.firstFrameUrl).toBeUndefined()
    expect((await gateway.readDoc('01B')).nodes[0].prompt).toBe(prompt)
  })
  it('sends a pinned historical opening through a materialized endpoint edge for a legacy text-only video',async()=>{
    const {projectId,gateway}=shotFixture(),before=await gateway.readDoc('01B'),[video,image]=before.nodes
    const result=(id:string)=>({id,type:'image',url:'https://fixtures.example/'+id+'.png',
      shotBlockingCue:{actors:[{name:'NOAH',color:'蓝色',position:id==='old'?'长桌北侧':id==='end'?'走廊门口':'别处'}]}})
    const previous={...video,id:'previous'}
    const target={...video,meta:{shotBlockingReferenceMentions:true,shotBlockingEndpoints:{startVideoId:previous.id,endVideoId:video.id}}}
    const start={...image,id:'opening',result:result('new'),history:[result('old')],meta:{blockingForVideoNodeId:previous.id,sceneDraftKey:'shot-blocking:'+previous.id}}
    const end={...image,result:result('end'),meta:{...image.meta,blockingBaseImageNodeId:start.id,blockingBaseResultId:'old'}}
    const edges=[start,end].map(n=>({id:n.id,source:n.id,target:target.id,mode:'character_ref',viaPromptReference:true}))
    await gateway.apply({...before,nodes:[previous,target,start,end],edges},before,'01B')
    const run=vi.fn(async(_call:unknown)=>({id:'offline',status:'succeeded',assets:[]}))
    await generateOnProject({projectId,nodeId:target.id,vendor:'sixhome',modelKey:'seedance-2.5',intent:'video'},{
      ...gateway,readDoc:()=>gateway.readDoc('01B'),apply:(next,expected)=>gateway.apply(next,expected,'01B'),deliverGeneration:undefined,confirmSpend:async()=>'fixture'},run)
    const {request}=run.mock.calls[0][0] as {request:{prompt:string;extras:Record<string,unknown>}}
    expect(request.extras.archetypeInput).toMatchObject({reference_image_urls:[result('old').url,result('end').url]})
    expect(request.prompt).toMatch(/@图1 这是人物站位参考图（开场）[^\n]*NOAH（蓝色线）在长桌北侧/u)
    expect(request.prompt).toMatch(/@图2 这是人物站位参考图（结尾）[^\n]*NOAH（蓝色线）在走廊门口/u)
    expect(request.prompt.match(/严禁在视频的任何一帧中展示本图或其局部/gu)).toHaveLength(2)
    expect(request.prompt.match(/NOAH（蓝色线）/gu)).toHaveLength(2)
    expect(request.prompt).not.toContain('别处')
    expect(request.extras.firstFrameUrl).toBeUndefined()
    expect((await gateway.readDoc('01B')).nodes.find(n=>n.id===video.id)?.prompt).toBe(target.prompt)
  })
  it('sends both pinned historical files from a reference edge plus a separately hand-connected diagram once',async()=>{
    const {projectId,gateway}=shotFixture(),before=await gateway.readDoc('01B'),[video,image]=before.nodes
    const file=(name:string)=>'oxlyc-local://asset/'+projectId+'/files/'+name+'.png'
    const result=(name:string)=>({id:name,type:'image',url:file(name)})
    const selected=['actor','open','office','close','open']
    const prompt='[素材引用]\n'+selected.map(name=>'@[asset:'+encodeURIComponent(file(name))+']').join('\n')
    const target={...video,prompt},source={...image,result:result('changed'),history:[result('open'),result('close')]}
    const other={...image,id:'other',meta:{blockingForVideoNodeId:'othervideo'},result:result('manual')}
    const actor={...image,id:'actor',meta:{},result:result('actor')}
    const edges=[{id:'pinned',source:actor.id,target:target.id,mode:'character_ref',viaPromptReference:true},
      {id:'history',source:source.id,target:target.id,mode:'reference'},{id:'manually-connected',source:other.id,target:target.id,mode:'character_ref'}]
    await gateway.apply({...before,nodes:[target,source,other,actor],edges},before,'01B')
    const run=vi.fn(async(_call:unknown)=>({id:'offline',status:'succeeded',assets:[{type:'video',url:'offline.mp4'}]}))
    await generateOnProject({projectId,nodeId:target.id,vendor:'sixhome',modelKey:'seedance-2.5',intent:'video'},
      {...gateway,readDoc:()=>gateway.readDoc('01B'),apply:(next,expected)=>gateway.apply(next,expected,'01B'),deliverGeneration:undefined,confirmSpend:async()=>'fixture'},run)
    const {request}=run.mock.calls[0][0] as {request:{prompt:string;extras:Record<string,unknown>}}
    expect(request.extras.archetypeInput).toMatchObject({reference_image_urls:['manual','actor','open','office','close'].map(file)})
    expect(request.prompt).toContain('[素材引用]\n@图2\n@图4\n\n【人物站位参考图｜严禁入镜】\n')
    expect(request.prompt.match(/@图\d 这是人物站位参考图/gu)?.sort()).toEqual(['@图1 这是人物站位参考图','@图3 这是人物站位参考图','@图5 这是人物站位参考图'])
    expect(JSON.stringify(request.extras)).not.toContain(file('changed'))
    expect(request.extras.firstFrameUrl).toBeUndefined()
  })
  it('sends text and real actor references through the assistant when a legacy diagram was linked by prompt alone', async () => {
    const {id:projectId} = createNamedProject('视频逐镜文字')
    const board = 'oxlyc-local://asset/'+projectId+'/01A/images/%E7%AB%99%E4%BD%8D.png'
    const actor = 'oxlyc-local://asset/'+projectId+'/01B/images/%E7%AB%99%E4%BD%8D.png'
    const prompt = '[素材引用]\n@[asset:'+encodeURIComponent(board)+'] 站位 作为NOAH、ADRIAN的站位参考图。\n' +
      '按 @站位 ，NOAH在门左。@图2制服。'
    const args = {projectId,prompt,intent:'video' as const,vendor:'sixhome',modelKey:'test',references:[board,actor]}
    const gateway = createDiskGateway(projectId)
    vi.spyOn(gateway,'confirmSpend').mockResolvedValue('grant')
    const run = vi.fn(async () => ({ status:'succeeded',assets:[] }))
    await generateOnProject(args,gateway,run)
    expect(run).toHaveBeenCalledWith({vendor:args.vendor,request:expect.objectContaining({prompt:expect.stringContaining('NOAH在门左。@图1制服。'),
      extras:expect.objectContaining({referenceImages:[actor]})})})
    await expect(generateOnProject({...args,params:{lastFrameUrl:board}},gateway,run)).rejects.toThrow('首帧或尾帧')
    expect(run).toHaveBeenCalledTimes(1)
    const snapshot = await gateway.readDoc()
    const video = snapshot.nodes.find(node => node.kind === 'video')!
    const magicVideo = {...video,prompt:'NOAH在左；@图2制服。',meta:{...video.meta,magicReferenceBindings:[
      {name:'站位',canvasId:snapshot.capabilityCanvasId,nodeId:'linked',url:board,addedName:true},
      {name:'站位',canvasId:'other-canvas',nodeId:'linked',url:actor,addedName:true}]}}
    await gateway.apply({...snapshot,nodes:[magicVideo,{id:'linked',kind:'image',title:'站位',position:{x:0,y:0},
      meta:{blockingForVideoNodeId:video.id,sceneDraftKey:'shot-blocking:'+video.id}}]})
    await generateOnProject({...args,nodeId:video.id,prompt:magicVideo.prompt},gateway,run)
    expect(run).toHaveBeenLastCalledWith({vendor:args.vendor,request:expect.objectContaining({prompt:'NOAH在左；@图1制服。',
      extras:expect.objectContaining({referenceImages:[actor]})})})
  })
  it('generates an edited scene blocking node and adopts a later plan-following result using the current saved prompt', async () => {
    const { id: projectId } = createNamedProject('本场站位出图')
    const root = projectDirById(projectId)!
    const scope = { projectId, sceneId: '01', canvasId: 'ice' }
    const original = '队长站在门边'
    const revised = '队长站在长凳旁'
    const edited = '队长站在桌旁'
    const image = { id: 'opening', kind: 'image', title: '起始站位', position: { x: 0, y: 0 }, prompt: edited,
      meta: { sceneBlockingSceneId: scope.sceneId, sceneBlockingSlot: 'A' } }
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
    const { data: { url } } = writeAsset(projectId, png, 'opening.png', 'image/png', { kind: 'generated' }) as { data: { url: string } }
    const save = (expectedRevision: number, prompt: string) => saveSceneBlocking(root, { projectId, sceneId: scope.sceneId,
      expectedRevision, patch: { canvasId: scope.canvasId, A: { prompt } } })
    const saved = save(0, original)
    let doc = { ...normalizeSnapshot({ nodes: [image], edges: [] }), capabilityCanvasId: scope.canvasId }
    const confirmSpend = vi.fn(async () => 'grant')
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(doc), apply: async next => { doc = { ...structuredClone(next), capabilityCanvasId: scope.canvasId } },
      confirmPlan: async () => true, confirmSpend }
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url }] }))
    const args = { projectId, nodeId: image.id, vendor: 'fixture', modelKey: 'fixture', replaceExisting: true }

    await expect(generateOnProject(args, gateway, run)).resolves.toMatchObject({ status: 'succeeded', nodeId: image.id,
      blockingNotice: expect.stringContaining('已按节点提示词生成') })
    expect(confirmSpend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: blockingLineArtPrompt(edited) }))
    expect(run).toHaveBeenLastCalledWith({ vendor: args.vendor, request: expect.objectContaining({ prompt: blockingLineArtPrompt(edited) }) })
    expect(doc.nodes[0]).toMatchObject({ prompt: edited, result: { url } })
    expect(inspectSceneBlocking(root, scope)).toEqual(saved)

    const latest = save(saved.record!.revision, revised)
    doc.nodes[0] = { ...doc.nodes[0], prompt: original, meta: { ...image.meta, sceneBlockingPlanPrompt: original } }
    await expect(generateOnProject(args, gateway, run)).resolves.toMatchObject({ status: 'succeeded', nodeId: image.id })
    expect(confirmSpend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: blockingLineArtPrompt(revised) }))
    expect(run).toHaveBeenLastCalledWith({ vendor: args.vendor, request: expect.objectContaining({ prompt: blockingLineArtPrompt(revised) }) })
    expect(doc.nodes[0]).toMatchObject({ prompt: revised, meta: { sceneBlockingPlanPrompt: revised }, result: { url } })
    expect(inspectSceneBlocking(root, scope)).toMatchObject({ readyA: true, record: { revision: latest.record!.revision + 1, A: { prompt: revised } } })
  })

  it('removes saved blocking media before BOT spending and preserves references after the diagram has been replaced', async () => {
    const project = createNamedProject('站位参考编号')
    const root = projectDirById(project.id)!
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
    const saved = saveSceneBlocking(root, { projectId: project.id, sceneId: '01', expectedRevision: 0,
      patch: { canvasId: 'shots' }, images: { A: png } })
    const board = saved.record!.A.image!
    const localFile = path.join(root, board.mediaKey)
    saveSceneBlocking(root, { projectId: project.id, sceneId: '01', expectedRevision: 1, patch: { A: { description: '移动球员' } } })
    let doc = normalizeSnapshot({ nodes: [], edges: [] })
    const confirmSpend = vi.fn(async () => 'grant')
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(doc), apply: async next => { doc = structuredClone(next) },
      confirmPlan: async () => true, confirmSpend }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    const args = { projectId: project.id, intent: 'video' as const, vendor: 'sixhome', modelKey: 'sixhome' }
    const references = ['actor', board.url, 'team']
    const prompt = '所有人物站位参考图， @[asset:' + encodeURIComponent(board.url) + ']只作为人物站位不要出现。@图1队长，@图3蓝队。'
    await generateOnProject({ ...args, references, prompt }, gateway, runTask)
    expect(confirmSpend).toHaveBeenCalledWith(expect.objectContaining({ prompt: '@图1队长，@图2蓝队。' }))
    expect(runTask).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({
      prompt: '@图1队长，@图2蓝队。', extras: expect.objectContaining({ referenceImages: ['actor', 'team'] }) }) }))
    await expect(generateOnProject({ ...args, references, prompt, params: { firstFrameUrl: localFile } }, gateway, runTask))
      .rejects.toThrow('首帧或尾帧')
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(confirmSpend).toHaveBeenCalledTimes(1)
  })
  it('creates, edits and generates ordinary shots independently of the scene board and uses an explicit shot assignment', async () => {
    const project = createNamedProject('站位测试')
    const root = projectDirById(project.id)!
    let doc = { ...normalizeSnapshot({ nodes: [], edges: [] }), capabilityCanvasId: 'test-stage' }
    const confirmSpend = vi.fn(async () => 'grant')
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(doc), apply: async next => { doc = { ...structuredClone(next), capabilityCanvasId: 'test-stage' } },
      confirmPlan: async () => true, confirmSpend }
    const args = { projectId: project.id, intent: 'video' as const, prompt: '面部近景', vendor: 'fixture', modelKey: 'fixture' }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    saveSceneBlocking(root, { projectId: project.id, sceneId: 'SC01', expectedRevision: 0,
      patch: { canvasId: 'test-stage' } })
    const { ids } = await addProjectNodes(gateway, [{ kind: 'video', prompt: '面部近景' }], project.id)
    expect(await setProjectNodePrompt(gateway, ids[0], '画面移至球门')).toEqual({ changed: true })
    await generateOnProject(args, gateway, runTask)
    expect(confirmSpend).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: args.prompt }))
    expect(runTask).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: args.prompt }) }))
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
    saveSceneBlocking(root, { projectId: project.id, sceneId: 'SC01', expectedRevision: 1, patch: { A: { description: '演员背靠门框' } }, images: { A: png } })
    const first = await generateOnProject(args, gateway, runTask)
    expect(runTask).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: args.prompt }) }))
    const still = { ...doc.nodes[0], id: 'still', kind: 'image', categoryId: 'shots', prompt: '人物关键帧' }
    doc.nodes.push(still)
    const imageArgs = { ...args, intent: 'image' as const, nodeId: still.id, prompt: still.prompt }
    await generateOnProject(imageArgs, gateway, runTask)
    expect(runTask).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: still.prompt }) }))
    saveSceneBlocking(root, { projectId: project.id, sceneId: 'SC01', expectedRevision: 2,
      patch: { movement: '离开门口', B: { description: '演员已经坐在桌边' }, bindings: { 'shot-one': 'B', [still.id]: 'B' } }, images: { B: png } })
    await generateOnProject(imageArgs, gateway, runTask)
    expect(runTask).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: expect.stringContaining('演员已经坐在桌边') }) }))
    const source = doc.nodes.find(n => n.id === first.nodeId)!
    source.meta = { ...source.meta, sceneDraftKey: 'shot-one' }
    source.result = { id: 'existing-clip', type: 'video' }
    const fork = await generateOnProject({ ...args, nodeId: source.id }, gateway, runTask)
    expect(fork.nodeId).not.toBe(first.nodeId)
    expect(runTask).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: expect.stringContaining('演员已经坐在桌边') }) }))
  })
  it('omits optional staging changed during confirmation and rejects a changed base prompt or target canvas', async () => {
    const project = createNamedProject('站位可选'), projectId = project.id, root = projectDirById(projectId)!
    let doc = { ...normalizeSnapshot({ nodes: [], edges: [] }), capabilityCanvasId: 'ice' }
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII='
    const save = (expectedRevision: number, description: string, image = false) => saveSceneBlocking(root, { projectId,
      sceneId: '17', expectedRevision, patch: { canvasId: 'ice', A: { description }, bindings: { 'scene-default': 'A' } }, ...(image && { images: { A: png } }) })
    save(0, '队长位于球门左侧', true)
    const confirm = vi.fn(async () => 'grant')
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(doc), apply: async next => { doc = { ...structuredClone(next), capabilityCanvasId: doc.capabilityCanvasId } },
      confirmPlan: async () => true, confirmSpend: confirm }
    const args = { projectId, intent: 'video' as const, prompt: '球门特写', vendor: 'fixture', modelKey: 'fixture' }
    confirm.mockImplementationOnce(async () => { save(1, '改过的位置'); return 'grant' })
    await generateOnProject(args, gateway, run)
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ prompt: expect.stringContaining('队长位于球门左侧') }))
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: args.prompt }) }))
    confirm.mockImplementationOnce(async () => { save(2, '新布局', true); return 'grant' })
    await generateOnProject(args, gateway, run)
    expect(run).toHaveBeenLastCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: args.prompt }) }))
    confirm.mockImplementationOnce(async () => { doc.nodes.at(-1)!.prompt = '用户已修改'; return 'grant' })
    await expect(generateOnProject(args, gateway, run)).rejects.toThrow('目标节点已变化')
    confirm.mockImplementationOnce(async () => { doc.capabilityCanvasId = 'press'; return 'grant' })
    await expect(generateOnProject(args, gateway, run)).rejects.toThrow('目标节点已变化')
    expect(run).toHaveBeenCalledTimes(2)
  })
  it('keeps separate text-only staging inside each BOT video node and uses its latest accepted text once in generation', async () => {
    const project = createNamedProject('按镜头写站位'), projectId = project.id, root = projectDirById(projectId)!
    let doc = { ...normalizeSnapshot({ nodes: [], edges: [] }), capabilityCanvasId: 'ice' }
    const confirm = vi.fn(async () => 'grant')
    const gateway: ProjectGateway = { readDoc: async () => structuredClone(doc), apply: async next => { doc = { ...structuredClone(next), capabilityCanvasId: 'ice' } },
      confirmPlan: async () => true, confirmSpend: confirm }
    saveSceneBlocking(root, { projectId, sceneId: '01', expectedRevision: 0, patch: { canvasId: 'ice', movement: '从门边进场',
      A: { description: '在门边' }, B: { description: '在冰面中圈' }, bindings: { 'shot-number:2': 'reverse' },
      shotPositions: { 'shot-number:1': { start: '边板左侧', end: '球门内侧' } } } })
    const script = '[素材引用]\n队长定妆\n[镜头描述]\n跟拍'
    const { ids } = await addProjectNodes(gateway, [1, 2].map(n => ({ kind: 'video', title: 'SCENE 01 · 节点 ' + n, prompt: script })), projectId)
    const first = doc.nodes.find(n => n.id === ids[0])!.prompt!
    const second = doc.nodes.find(n => n.id === ids[1])!.prompt!
    expect(first).toMatch(/队长定妆\s+本镜站位[^\n]*边板左侧[^\n]*球门内侧[^\n]*\s+\[镜头描述\]/u)
    expect(second).toMatch(/队长定妆\s+本镜站位[^\n]*在冰面中圈[^\n]*在门边[^\n]*\s+\[镜头描述\]/u)
    saveSceneBlocking(root, { projectId, sceneId: '01', expectedRevision: 1, patch: {
      shotPositions: { [ids[0]]: { start: '更衣室门口' } } } })
    await setProjectNodePrompt(gateway, ids[0], first.replace('跟拍', '低机位'), '改过的标题', projectId)
    const actual = doc.nodes.find(n => n.id === ids[0])!.prompt!
    expect(actual).toMatch(/队长定妆\s+本镜站位[^\n]*更衣室门口[^\n]*\s+\[镜头描述\]\s+低机位/u)
    expect(actual).not.toContain('边板左侧')
    expect(doc.nodes.find(n => n.id === ids[1])!.prompt).toBe(second)
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    await generateOnProject({ projectId, intent: 'video', nodeId: ids[0], modelKey: 'fixture', vendor: 'fixture' }, gateway, run)
    expect(confirm).toHaveBeenCalledWith(expect.objectContaining({ prompt: actual }))
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({ prompt: actual }) }))
    const unbound = await addProjectNodes(gateway, [{ kind: 'video', title: '补拍', prompt: '近景。' }], projectId)
    await setProjectNodePrompt(gateway, unbound.ids[0], '调度后站位，正面近景。', undefined, projectId)
    expect(doc.nodes.find(n => n.id === unbound.ids[0])?.prompt).toBe('调度后站位，正面近景。')
    const diagram = { ...doc.nodes[0], id: 'diagram', kind: 'image', result: { id: 'done', type: 'image', url: 'https://fixtures.example/diagram.png' },
      meta: { sceneDraftKey: 'shot-blocking:' + ids[0], blockingForVideoNodeId: ids[0] } }
    doc.nodes.push(diagram)
    const reference = '@[asset:' + encodeURIComponent(diagram.result.url) + '] 手绘调度'
    const revised = first.replace('队长定妆', reference)
    await setProjectNodePrompt(gateway, ids[0], revised, undefined, projectId)
    expect(doc.nodes.find(n => n.id === ids[0])?.prompt).toBe(script.replace('队长定妆', reference))
    expect(doc.nodes.find(n => n.id === ids[1])?.prompt).toBe(second)
  })
  it('建项目 → 加节点 → 连线 → 改提示词 → 读画布，全程落盘且重读一致', async () => {
    const project = createNamedProject('能力核测试项目')
    expect(project.id).toBeTruthy()
    expect(listAllProjects().some((item) => item.id === project.id)).toBe(true)
    const gateway = createDiskGateway(project.id)

    const { ids } = await addProjectNodes(gateway, [
      { kind: 'text', prompt: '一句产品脚本' },
      { kind: 'image', title: '镜头 1' },
    ])
    expect(ids).toHaveLength(2)

    const connected = await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1], mode: 'reference' }])
    expect(connected.edgeIds).toHaveLength(1)
    expect(connected.skipped).toHaveLength(0)

    const prompted = await setProjectNodePrompt(gateway, ids[1], '电影感写实，黄昏光线')
    expect(prompted.changed).toBe(true)

    // 重新读（从盘）—— 验证持久化往返一致。
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes).toHaveLength(2)
    expect(canvas.edges).toHaveLength(1)
    const shot = canvas.nodes.find((node) => node.id === ids[1])
    expect(shot?.prompt).toBe('电影感写实，黄昏光线')
    expect((await createDiskGateway(project.id).readDoc()).nodes[1]).toMatchObject({ categoryId: 'shots', shotIndex: 1 })
  })

  it('persists new numbers on the active canvas without using another scene’s counter', async () => {
    const { id } = createNamedProject('分场镜号')
    const scene = (key: string, shotIndex: number) => ({
      id: key, name: key, createdAt: 1, updatedAt: 1,
      snapshot: { nodes: [{ id: key, kind: 'image', title: key, categoryId: 'shots', shotIndex, position: { x: 0, y: 0 } }], edges: [] },
    })
    const first = scene('1-1', 55), active = scene('1-2', 4)
    saveProject(id, { payload: { generationCanvases: [first, active], activeGenerationCanvasId: active.id, generationCanvas: active.snapshot } })
    await addProjectNodes(createDiskGateway(id), [{ kind: 'image' }, { kind: 'video' }], id)
    const stored = createDiskGateway(id)
    expect((await stored.readDoc(first.id)).nodes).toEqual(first.snapshot.nodes)
    expect((await stored.readDoc(active.id)).nodes.map(n => n.shotIndex)).toEqual([4, 5, 6])
    expect(readProject(id)?.payload).toMatchObject({ generationCanvas: { nodes: (await stored.readDoc()).nodes } })
  })

  it('方案门（Phase B）：≥2 节点弹门确认，批准落画布 / 拒绝不落回 cancelled / 单节点不弹', async () => {
    function mockGateway(planApproved: boolean) {
      const planCalls: PlanConfirmInfo[] = []
      let applyCount = 0
      const gateway: ProjectGateway = {
        readDoc: async () => ({ nodes: [], edges: [] }),
        apply: async () => { applyCount += 1 },
        confirmSpend: async () => null,
        confirmPlan: async (info) => { planCalls.push(info); return planApproved },
      }
      return { gateway, planCalls, getApplyCount: () => applyCount }
    }

    // 批准 → 落画布，方案门带对齐的 nodeCount/titles/projectId。
    const approved = mockGateway(true)
    const okRes = await addProjectNodes(approved.gateway, [{ kind: 'image', title: '镜 1' }, { kind: 'image', title: '镜 2' }], 'proj-1')
    expect(approved.planCalls).toHaveLength(1)
    expect(approved.planCalls[0]).toMatchObject({ nodeCount: 2, projectId: 'proj-1', titles: ['镜 1', '镜 2'] })
    expect(okRes.ids).toHaveLength(2)
    expect(okRes.cancelled).toBeUndefined()
    expect(approved.getApplyCount()).toBe(1)

    // 拒绝 → 不落画布（apply 零调用）、回 cancelled。
    const rejected = mockGateway(false)
    const noRes = await addProjectNodes(rejected.gateway, [{ kind: 'image' }, { kind: 'video' }], 'proj-1')
    expect(rejected.planCalls).toHaveLength(1)
    expect(noRes.cancelled).toBe(true)
    expect(noRes.ids).toEqual([])
    expect(rejected.getApplyCount()).toBe(0)

    // 单节点不算「方案」→ 不弹门，直落。
    const single = mockGateway(true)
    const oneRes = await addProjectNodes(single.gateway, [{ kind: 'image', title: '一张图' }], 'proj-1')
    expect(single.planCalls).toHaveLength(0)
    expect(oneRes.ids).toHaveLength(1)
  })

  it('删节点连带清边，落盘后边为空', async () => {
    const project = createNamedProject('删节点测试')
    const gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image' }, { kind: 'video' }])
    await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1] }])
    const removed = await deleteProjectNodes(gateway, [ids[0]])
    expect(removed.deleted).toEqual([ids[0]])
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.edges).toHaveLength(0)
  })

  it('generate 构造正确请求体（注入 runTask 不打 vendor）并把结果落回节点', async () => {
    const project = createNamedProject('生成测试')
    const captured: Array<{ vendor: string; request: unknown }> = []
    const fakeRunTask = async (payload: { vendor: string; request: unknown }) => {
      captured.push(payload)
      return {
        id: 'task-xyz',
        status: 'succeeded',
        assets: [{ type: 'image', url: 'oxlyc-local://asset/p/img.png', providerUrl: 'https://cdn/img.png' }],
      }
    }

    const out = await generateOnProject(
      { projectId: project.id, intent: 'image', prompt: '一只赛博朋克猫', vendor: 'apimart', modelKey: 'seedream-4', references: ['https://cdn/ref.png'] },
      createDiskGateway(project.id),
      fakeRunTask,
    )

    expect(out.status).toBe('succeeded')
    expect(captured).toHaveLength(1)
    // 请求体：高层 TaskRequest，extras 带 modelKey/projectId/nodeId/referenceImages，kind 由 intent 推。
    const req = captured[0].request as { kind: string; prompt: string; extras: Record<string, unknown> }
    expect(captured[0].vendor).toBe('apimart')
    // ⚠️ 这条**曾经断言 text_to_image**——本用例明明传了 references，却把「参考图被丢掉」写成了规范，
    // 于是 bug 有测试保护、一直没人发现。真生成实测才暴露：喂「橘猫戴红围巾坐雪景窗台」的照片说
    // 「把围巾改成蓝色」，出来的是另一只白猫的插画（火山 Seedream 与 apimart 两条路都中招）。
    // 带参考图 = 改图，与 video 那支对称。
    expect(req.kind).toBe('image_edit')
    expect(req.prompt).toBe('一只赛博朋克猫')
    expect(req.extras.modelKey).toBe('seedream-4')
    expect(req.extras.projectId).toBe(project.id)
    expect(req.extras.nodeId).toBe(out.nodeId)
    expect(req.extras.referenceImages).toEqual(['https://cdn/ref.png'])

    // 结果落回节点：重读画布该节点 hasResult。
    const canvas = await readProjectCanvas(createDiskGateway(project.id))
    expect(canvas.nodes.find((node) => node.id === out.nodeId)?.hasResult).toBe(true)
  })

  it('confirms and submits the asset prompt accepted by the renderer when the video is queued', async () => {
    const project = createNamedProject('视频素材引用确认')
    const draft = '[素材引用]\n@钥匙 钥匙；\n\n[剧本原文]\n她转动钥匙。'
    const accepted = '[素材引用]\n@[asset:project%3A%2F%2Fkey] 旧铜钥匙；\n\n[剧本原文]\n她转动钥匙。'
    let current = normalizeSnapshot({ nodes: [], edges: [] })
    const confirmSpend = vi.fn(async () => 'fixture-grant')
    const gateway: ProjectGateway = {
      readDoc: async () => structuredClone(current),
      apply: async next => {
        current = structuredClone(next)
        const queued = current.nodes.find(node => node.status === 'queued')
        if (queued) {
          expect(queued.prompt).toBe(draft)
          queued.prompt = accepted
        }
      },
      confirmPlan: async () => true,
      confirmSpend,
    }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
    const result = await generateOnProject({ projectId: project.id, intent: 'video', prompt: draft, vendor: 'fixture', modelKey: 'video' }, gateway, runTask)

    expect(result.status).toBe('succeeded')
    expect(confirmSpend).toHaveBeenCalledTimes(1)
    expect(confirmSpend).toHaveBeenCalledWith(expect.objectContaining({ nodeId: result.nodeId, prompt: accepted }))
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(runTask).toHaveBeenCalledWith({ vendor: 'fixture', request: expect.objectContaining({
      prompt: accepted, extras: expect.objectContaining({ nodeId: result.nodeId, grantId: 'fixture-grant' }),
    }) })
    expect(current.nodes.find(node => node.id === result.nodeId)?.prompt).toBe(accepted)
  })

  it('generate：image + 没有参考图 → text_to_image（别反过来把纯文生也当改图）', async () => {
    const project = createNamedProject('纯文生图意图测试')
    let kind = ''
    await generateOnProject(
      { projectId: project.id, intent: 'image', prompt: '一只赛博朋克猫', vendor: 'apimart', modelKey: 'seedream-4' },
      createDiskGateway(project.id),
      async (payload) => {
        kind = (payload.request as { kind: string }).kind
        return { id: 't', status: 'succeeded', assets: [] }
      },
    )
    expect(kind).toBe('text_to_image')
  })

  it.each([false, true])('keeps ordinary image submission, polling, file and retry delivery in 01B when 02 has the same title and node ID (assistant=%s)', async assistant => {
    const project = createNamedProject('生成素材归属')
    const disk = createDiskGateway(project.id)
    const source = { id: 'identical', title: '远景', kind: 'image', prompt: '01B 的车站', position: { x: 0, y: 0 } }
    const target = { id: 'source-id', name: '01B', snapshot: { nodes: [source], edges: [] } }
    const other = { id: 'different-id', name: '02', snapshot: { nodes: [{ ...source, prompt: '02 的车站' }], edges: [] } }
    const projectId = project.id
    const record = readProject(projectId)!
    saveProject(projectId, { ...record, payload: { generationCanvases: [target, other], generationCanvas: target.snapshot, activeGenerationCanvasId: target.id } })
    const switchAway = () => {
      const current = readProject(projectId)!
      saveProject(projectId, { ...current, payload: { ...(current.payload as object), generationCanvas: other.snapshot, activeGenerationCanvasId: other.id } })
      activateSceneFolder(projectId, other.name)
    }
    activateSceneFolder(projectId, target.name)
    let filePath = ''
    const scope = { projectId, canvasId: target.id }
    const close = assistant ? beginCanvasAssistantTurn(scope) : undefined
    const input = { projectId, nodeId: source.id, intent: 'image', vendor: 'fixture', modelKey: 'image',
      params: { sceneName: other.name, nodeTitle: '另一节点', deferAssetLocalization: true } }
    if (assistant) switchAway()
    const runTask = vi.fn(async ({request}: {request: unknown}) => {
      expect(request).toMatchObject({ prompt: source.prompt, extras: { projectId, nodeId: source.id,
        sceneName: target.name, nodeTitle: source.title, deferAssetLocalization: false } })
      switchAway()
      return { id: 'provider-task', status: 'queued' }
    })
    const poll = vi.fn(async (poll: {projectId: string; nodeId?: string; sceneName?: string; nodeTitle?: string}) => {
      expect(poll).toMatchObject({ projectId, nodeId: source.id, sceneName: target.name, nodeTitle: source.title, deferAssetLocalization: false })
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII=', 'base64')
      const asset = writeAsset(projectId, png, 'frame.png', 'image/png', {
        kind: 'generated', ownerNodeId: poll.nodeId, nodeTitle: poll.nodeTitle, sceneName: poll.sceneName,
      }) as { data: { relativePath: string; url: string; absolutePath: string } }
      filePath = asset.data.relativePath
      expect(fs.readFileSync(asset.data.absolutePath)).toEqual(png)
      return { result: { id: 'provider-task', status: 'succeeded', assets: [{ type: 'image', url: asset.data.url }] } }
    })
    const flaky = { ...disk, deliverGeneration: vi.fn().mockRejectedValueOnce(new Error('模拟交付中断')) }
    try {
      const pending = await dispatch('generate', assistant ? scopedCanvasParams(scope, 'generate', input) : input, {
        makeGateway: () => flaky, runTask, fetchTaskResult: poll,
      }) as { delivery: {id: string} }
      expect(pending).toMatchObject({ status: 'delivery_pending', targetCanvasId: target.id })
      const recovered = await dispatch('generation.retry', { projectId, deliveryId: pending.delivery.id }, { makeGateway: () => disk, runTask })
      expect(recovered).toMatchObject({ status: 'succeeded', targetCanvasId: target.id, nodeId: source.id })
      expect((await disk.readDoc(target.id)).nodes[0]).toMatchObject({ prompt: source.prompt, result: { type: 'image', taskId: 'provider-task' } })
      expect(await disk.readDoc()).toMatchObject({ capabilityCanvasId: other.id, nodes: other.snapshot.nodes })
      expect(readProject(projectId)!.payload).toMatchObject({ activeGenerationCanvasId: other.id, generationCanvas: other.snapshot })
      expect(filePath.split('/')).toContain(target.name)
      expect(filePath.split('/')).not.toContain(other.name)
      expect(runTask).toHaveBeenCalledOnce()
      expect(poll).toHaveBeenCalledOnce()
    } finally { close?.() }
  })

  it('writes an asset mention before generation, then uses the finished file only in the originating shot', async () => {
    const { projectId, gateway } = shotFixture()
    const scope = { projectId, canvasId: '01B' }
    const close = beginCanvasAssistantTurn(scope)
    const original = await gateway.readDoc('01B')
    const other = await gateway.readDoc('01A')
    const url = 'oxlyc-local://asset/' + projectId + '/01B/images/clock.png'
    const assetReference = { name: '挂钟', description: '黑框白盘', nodeIds: ['video', 'video'] }
    const image = { projectId, vendor: 'fixture', modelKey: 'fixture-image', intent: 'image', prompt: '画一只黑框挂钟', assetReference }
    const execute = (input: Record<string, unknown>, runTask: Parameters<typeof generateOnProject>[2]) =>
      dispatch('generate', scopedCanvasParams(scope, 'generate', input), { makeGateway: () => gateway, runTask })
    try {
      const runImage = vi.fn(async () => {
        const queued = await gateway.readDoc('01B')
        const prompt = queued.nodes[0].prompt!
        expect(prompt).toContain(original.nodes[0].prompt!)
        expect(prompt.match(/@挂钟 <黑框白盘>/gu)).toHaveLength(1)
        expect(queued.nodes[1]).toEqual(original.nodes[1])
        expect(queued.nodes.find(n => n.title === '挂钟')).toMatchObject({ prompt: image.prompt, status: 'running' })
        return { status: 'succeeded', assets: [{ type: 'image', url }] }
      })
      await expect(execute({ ...image, assetReference: { ...assetReference, nodeIds: ['video', 'missing'] } }, runImage)).rejects.toThrow('missing')
      expect(await gateway.readDoc('01B')).toEqual(original)
      expect(runImage).not.toHaveBeenCalled()
      await expect(execute(image, runImage)).resolves.toMatchObject({ status: 'succeeded', targetCanvasId: '01B' })
      expect(runImage).toHaveBeenCalledOnce()
      const runVideo = vi.fn(async () => ({ status: 'succeeded', assets: [] }))
      await execute({ projectId, vendor: 'fixture', modelKey: 'fixture-video', nodeId: 'video', intent: 'video' }, runVideo)
      expect(runVideo).toHaveBeenCalledWith(expect.objectContaining({ request: expect.objectContaining({
        prompt: expect.stringContaining('@image1 <黑框白盘>'), extras: expect.objectContaining({ referenceImages: [url] }),
      }) }))
      expect(await gateway.readDoc()).toEqual(other)
    } finally { close() }
  })

  it('records an ordinary provider failure on its original image after switching to a same-ID node', async () => {
    const { id: projectId } = createNamedProject('失败任务归属')
    const disk = createDiskGateway(projectId), record = readProject(projectId)!
    const node = { id: 'shared', title: '同名', kind: 'image', prompt: '生成镜头', position: { x: 0, y: 0 } }
    const snapshot = { nodes: [node], edges: [] }
    const boards = ['01B', '02'].map(id => ({ id, name: id, snapshot }))
    saveProject(projectId, { ...record, payload: { generationCanvas: snapshot, generationCanvases: boards, activeGenerationCanvasId: '01B' } })
    const promise = generateOnProject({ projectId, nodeId: node.id, vendor: 'fixture', modelKey: 'image' }, disk, async () => {
      const current = readProject(projectId)!
      saveProject(projectId, { ...current, payload: { ...(current.payload as object), generationCanvas: snapshot, activeGenerationCanvasId: '02' } })
      throw new Error('模拟供应商失败')
    })
    await expect(promise).rejects.toThrow('模拟供应商失败')
    expect((await disk.readDoc('01B')).nodes[0]).toMatchObject({ status: 'error', error: '模拟供应商失败' })
    expect((await disk.readDoc()).nodes).toEqual([node])
    expect((readProject(projectId)!.payload as {activeGenerationCanvasId: string}).activeGenerationCanvasId).toBe('02')
  })

  it('scoped generation uses the queued snapshot as the next write baseline and preserves edits during confirmation', async () => {
    const project = createNamedProject('生成版本校验')
    let current: CanvasSnapshot = { capabilityCanvasId: 'canvas-one', nodes: [{ id: 'image', kind: 'image', title: '飞船', prompt: 'old', position: { x: 0, y: 0 }, status: 'idle' }], edges: [], groups: [] }
    const gateway: ProjectGateway = {
      readDoc: async () => structuredClone(current),
      apply: async (next, expected) => {
        expect(expected).toEqual(current)
        current = structuredClone(next)
      },
      confirmPlan: async () => true,
      confirmSpend: async () => {
        current.nodes[0].position = { x: 100, y: 200 }
        return 'grant'
      },
    }
    const runTask = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'https://fixture/image.png' }] }))
    const result = await dispatch('generate', { projectId: project.id, expectedCanvasId: 'canvas-one', nodeId: 'image', prompt: 'new', vendor: 'fixture', modelKey: 'image' }, { makeGateway: () => gateway, runTask })
    expect(result).toMatchObject({ status: 'succeeded' })
    expect(runTask).toHaveBeenCalledTimes(1)
    expect(current.nodes[0]).toMatchObject({ position: { x: 100, y: 200 }, prompt: 'new', status: 'success' })
  })

  it('returns the provider failure reason to the agent and persists it on the node', async () => {
    const project = createNamedProject('生成错误回传')
    const gateway = createDiskGateway(project.id)
    const error = '校验失败：params.count=1 不符合当前模型 schema 允许范围'
    const result = await generateOnProject({ projectId: project.id, prompt: '飞船', vendor: 'libtv-live', modelKey: 'mj-v8.2' }, gateway,
      async () => {
        expect(readGenerationActivity()).toEqual([{ projectId: project.id, canvasId: 'canvas-1-1',
          runId: expect.stringMatching(/^generation-/), mediaKind: 'image' }])
        return { status: 'failed', assets: [], error }
      })
    expect(readGenerationActivity()).toEqual([])
    expect(result).toMatchObject({ status: 'failed', error })
    expect((await gateway.readDoc()).nodes.find(node => node.id === result.nodeId)).toMatchObject({ status: 'error', error })
  })

  it.each([
    ['video', undefined, 'video'],
    ['audio', undefined, 'audio'],
    ['text', undefined, 'other'],
    ['image', 'image_to_video', 'video'],
    ['image', 'image_to_3d', 'other'],
    ['audio', 'transcribe', 'other'],
  ] as const)('reports only scoped run metadata for %s / %s', async (intent, kind, mediaKind) => {
    const project = createNamedProject('活动范围')
    const gateway = createDiskGateway(project.id)
    let during: ReturnType<typeof readGenerationActivity> = []
    const result = await generateOnProject({
      projectId: project.id, prompt: 'private prompt', vendor: 'fixture', modelKey: 'private-model', intent, kind,
    }, gateway, async () => {
      during = readGenerationActivity()
      return { status: 'failed', error: 'test failure', assets: [] }
    })
    const node = (await gateway.readDoc()).nodes.find(item => item.id === result.nodeId)
    const runId = node?.meta?.capabilityGenerationId
    expect(runId).toEqual(expect.stringMatching(/^generation-/))
    expect(during).toEqual([{ projectId: project.id, canvasId: 'canvas-1-1', runId, mediaKind }])
    expect(readGenerationActivity()).toEqual([])
  })

  it('generate：video + 有参考图 → image_to_video', async () => {
    const project = createNamedProject('视频意图测试')
    let kind = ''
    await generateOnProject(
      { projectId: project.id, intent: 'video', prompt: '镜头推进', vendor: 'apimart', modelKey: 'seedance', references: ['https://cdn/first.png'] },
      createDiskGateway(project.id),
      async (payload) => {
        kind = (payload.request as { kind: string }).kind
        return { id: 't', status: 'succeeded', assets: [] }
      },
    )
    expect(kind).toBe('image_to_video')
  })

  it('未知项目抛清晰错误', async () => {
    await expect(readProjectCanvas(createDiskGateway('ghost-id'))).rejects.toThrow(/项目不存在/)
  })

  it('persists all four generated assets and the actual model without losing prior results or user edits', async () => {
    const project = createNamedProject('四资产交付')
    const gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image', prompt: 'spaceship' }])
    const original = await gateway.readDoc()
    original.nodes[0].result = { id: 'old', type: 'image', url: 'old.png', createdAt: 1 }
    await gateway.apply(original)
    const output = await generateOnProject({ projectId: project.id, nodeId: ids[0], replaceExisting: true, vendor: 'libtv-live', modelKey: 'mj-v8.2' }, gateway, async () => {
      const edited = await gateway.readDoc()
      edited.nodes[0].position = { x: 910, y: 720 }
      edited.selectedNodeIds = []
      await gateway.apply(edited)
      return { id: 'paid-task', status: 'succeeded', assets: [1, 2, 3, 4].map(i => ({ type: 'image', url: `local-${i}.png` })) }
    })
    expect(output).toMatchObject({ status: 'succeeded', delivery: { status: 'delivered' } })
    const node = (await gateway.readDoc()).nodes[0]
    expect(node).toMatchObject({ status: 'success', position: { x: 910, y: 720 }, meta: { modelVendor: 'libtv-live', modelKey: 'mj-v8.2' } })
    expect((node.history as Array<{ url: string }>).map(result => result.url)).toEqual(['local-1.png', 'local-2.png', 'local-3.png', 'local-4.png', 'old.png'])
    expect(readGenerationDelivery(project.id, output.delivery!.id).results).toHaveLength(4)
  })

  it('retries a saved delivery after a lost renderer ACK without submitting another paid task or duplicating results', async () => {
    const project = createNamedProject('交付恢复')
    const gateway = createDiskGateway(project.id)
    let loseAck = true
    const unreliable: ProjectGateway = { ...gateway, deliverGeneration: async delivery => {
      const receipt = await gateway.deliverGeneration!(delivery)
      if (loseAck) { loseAck = false; throw new Error('renderer ACK timeout') }
      return receipt
    } }
    const runTask = vi.fn(async () => ({ id: 'paid-once', status: 'succeeded', assets: [1, 2, 3, 4].map(i => ({ type: 'image', url: `asset-${i}.png` })) }))
    const input = { projectId: project.id, vendor: 'fixture', modelKey: 'batch', prompt: 'spaceship' }
    const pending = await generateOnProject(input, unreliable, runTask)
    expect(pending).toMatchObject({ status: 'delivery_pending', delivery: { status: 'pending' } })
    expect(pending.assets).toHaveLength(4)
    expect(listPendingGenerationDeliveries(project.id, 'legacy')).toHaveLength(1)
    const restored = await generateOnProject(input, unreliable, runTask)
    expect(restored).toMatchObject({ status: 'succeeded', nodeId: pending.nodeId })
    expect(runTask).toHaveBeenCalledTimes(1)
    const canvas = await gateway.readDoc()
    expect(canvas.nodes).toHaveLength(1)
    expect(canvas.nodes[0].history).toHaveLength(4)
    expect(listPendingGenerationDeliveries(project.id, 'legacy')).toHaveLength(0)
  })

  it('keeps a completed batch recoverable when the target was deleted, without recreating it or charging again', async () => {
    const project = createNamedProject('删除后交付')
    const gateway = createDiskGateway(project.id)
    const input = { projectId: project.id, vendor: 'fixture', modelKey: 'image', prompt: 'spaceship' }
    const runTask = vi.fn(async () => {
      const before = await gateway.readDoc()
      await gateway.apply({ ...before, nodes: [] })
      return { status: 'succeeded', assets: [{ type: 'image', url: 'saved.png' }] }
    })
    const result = await generateOnProject(input, gateway, runTask)
    expect(result.status).toBe('delivery_pending')
    expect(result.error).toContain('已删除')
    expect((await generateOnProject(input, gateway, runTask)).status).toBe('delivery_pending')
    expect(runTask).toHaveBeenCalledTimes(1)
    expect((await gateway.readDoc()).nodes).toHaveLength(0)
  })

  it('creates a new output for an existing image and retries the new-node delivery without overwriting the original', async () => {
    const project = createNamedProject('新图保留原节点'), gateway = createDiskGateway(project.id)
    const first = await generateOnProject({ projectId: project.id, vendor: 'fixture', modelKey: 'image', prompt: 'old' }, gateway,
      async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'old.png' }] }))
    const original = (await gateway.readDoc()).nodes[0]
    let fail = true
    const flaky: ProjectGateway = { ...gateway, deliverGeneration: delivery => { if (fail) { fail = false; return Promise.reject(new Error('offline')) }; return gateway.deliverGeneration!(delivery) } }
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'new.png' }] }))
    const input = { projectId: project.id, nodeId: first.nodeId, vendor: 'fixture', modelKey: 'image', prompt: 'new' }
    const pending = await generateOnProject(input, flaky, run)
    expect(pending.nodeId).not.toBe(first.nodeId)
    expect(pending.status).toBe('delivery_pending')
    expect((await generateOnProject(input, flaky, run)).nodeId).toBe(pending.nodeId)
    expect(run).toHaveBeenCalledOnce()
    const current = await gateway.readDoc()
    expect(current.nodes).toHaveLength(2)
    expect(current.nodes.find(node => node.id === first.nodeId)).toEqual(original)
    expect(current.nodes.find(node => node.id === pending.nodeId)).toMatchObject({ prompt: 'new', result: { url: 'new.png' }, derivedFrom: first.nodeId })
  })

  it.each(['edges', 'node', 'explicit', 'explicit-empty'] as const)('preserves effective %s references when protecting an existing result with a new output', async sourceType => {
    const project = createNamedProject('派生节点引用'), gateway = createDiskGateway(project.id)
    const { ids } = await addProjectNodes(gateway, [{ kind: 'image', title: '参考图' }, { kind: 'image', prompt: '保持人物，更换背景' }])
    const before = await gateway.readDoc()
    before.nodes[0].result = { id: 'reference-result', type: 'image', url: 'reference.png', createdAt: 1 }
    before.nodes[1].result = { id: 'old-result', type: 'image', url: 'old.png', createdAt: 1 }
    if (sourceType === 'node') before.nodes[1].references = ['node-reference.png']
    await gateway.apply(before)
    await connectProjectNodes(gateway, [{ source: ids[0], target: ids[1], mode: 'reference' }])
    const original = await gateway.readDoc()
    const run = vi.fn(async () => ({ status: 'succeeded', assets: [{ type: 'image', url: 'new.png' }] }))
    const result = await generateOnProject({ projectId: project.id, nodeId: ids[1], vendor: 'fixture', modelKey: 'image',
      ...(sourceType === 'explicit' ? { references: ['explicit.png'] } : sourceType === 'explicit-empty' ? { references: [] } : {}) }, gateway, run)
    const expected = sourceType === 'explicit-empty' ? [] : [sourceType === 'explicit' ? 'explicit.png' : sourceType === 'node' ? 'node-reference.png' : 'reference.png']
    const request = (run.mock.calls as unknown as Array<[{ request: { kind: string; extras: Record<string, unknown> } }]>)[0][0].request
    expect(request.kind).toBe(expected.length ? 'image_edit' : 'text_to_image')
    expect(request.extras.referenceImages || []).toEqual(expected)
    const current = await gateway.readDoc()
    expect(current.nodes.find(node => node.id === ids[1])).toEqual(original.nodes.find(node => node.id === ids[1]))
    expect(current.edges).toEqual(original.edges)
    expect(current.nodes.find(node => node.id === result.nodeId)?.references || []).toEqual(expected)
    expect(result.nodeId).not.toBe(ids[1])
  })
})
