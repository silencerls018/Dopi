import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { it, expect, vi } from 'vitest'
import { trackBotShotModelQuestion, captureBotShotModelAnswer } from './shotBlockingModelAnswers'
import { setShotBlockingModelPreference } from '../settings/shotBlockingModelPreferences'
import { BOT_SHOT_TOOL } from './shotBlockingTool'
import { startMcpHttpServer } from '../capabilityCore/mcpHttpServer'
import { startRpcServer } from '../capabilityCore/rpcServer'
import { writeInstanceAdvertisement } from '../capabilityCore/lockfile'
import { botDramaToken, DRAMA_BOT_MCP_PATH } from '../capabilityCore/dramaProjectBridge'
import { createNamedProject } from '../capabilityCore/core'
import { ensureToken } from '../capabilityCore/security'
import * as bridge from '../capabilityCore/rendererBridge'
import { ensureBuiltinModelSeeds,listModelCatalogModels,upsertModelCatalogVendorApiKey } from '../catalog/catalogStore'
import { readProject, saveProject } from '../projects/repository'
import { writeAsset } from '../assets/projectAssetStore'
import { runTask } from '../runtime'
import * as previews from '../capabilityCore/canvasAttachmentMedia'
import { shotReceiptPreview } from '../capabilityCore/shotReceiptPreview'

let root = ''
vi.mock('electron',()=>({ app:{getPath:()=>root,getAppPath:()=>process.cwd()}, session:{defaultSession:{}} }))
vi.mock('../systemProxy',()=>({applySystemProxy:vi.fn()}))
vi.mock('../runtime',()=>({runTask:vi.fn(),fetchTaskResult:vi.fn()}))

it('runs the project BOT from its signed HTTP tools through staging, paid base/edit, free reuse, and source lookup',async()=>{
  root = fs.mkdtempSync(path.join(os.tmpdir(),'dopi-signed-bot-shot-'))
  for (const [key,dir] of Object.entries({OXLYC_SETTINGS_DIR:'settings',OXLYC_CAPABILITY_DIR:'caps',OXLYC_PROJECTS_DIR:'projects'}))
    vi.stubEnv(key,path.join(root,dir))
  vi.stubEnv('OXLYC_LOOP_SPEND_OK','1')
  const rpc = await startRpcServer({runTask})
  writeInstanceAdvertisement({pid:process.pid,port:rpc.port,startedAt:Date.now(),token:ensureToken(),version:'test'})
  const server = await startMcpHttpServer()
  try {
    ensureBuiltinModelSeeds('sixhome')
    await upsertModelCatalogVendorApiKey('sixhome',{apiKey:'sixhome-session',enabled:true})
    const project = createNamedProject('BOT 站位回归')
    const other = createNamedProject('另一项目')
    const node = (id:string,order:number) => ({id,kind:'video',title:id,shotIndex:order,position:{x:0,y:0},
      prompt:'[剧本原文]\n阿岚从门口走向长椅。\n[运镜]\n保留手写正文。'})
    const foreground = {nodes:[node('v1',1)],edges:[]}
    const scene = {nodes:[node('v1',1),node('v2',2),node('v3',3)],edges:[]}
    const entry = readProject(project.id)!
    saveProject(project.id,{...entry,payload:{activeGenerationCanvasId:'01A',generationCanvas:foreground,generationCanvases:[
      {id:'01A',name:'前台',snapshot:foreground},{id:'05A',name:'候车室',snapshot:scene}]}})
    const token = botDramaToken(project.id,ensureToken())
    const jpeg=Buffer.from('test-reduced-image')
    const resize=vi.spyOn(previews,'resizeAttachmentImage').mockResolvedValue({bytes:jpeg,width:3,height:1})
    const call = async (args:Record<string,unknown>)=>{
      const response = await fetch('http://127.0.0.1:'+server.port+DRAMA_BOT_MCP_PATH,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:BOT_SHOT_TOOL,arguments:args}})})
      const {result,error} = await response.json()
      if (error) throw new Error(error.message)
      if (result.isError) throw new Error(result.content[0].text)
      if (args.action==='generate') expect(result.content[1]).toEqual({type:'image',mimeType:'image/jpeg',data:jpeg.toString('base64')})
      return JSON.parse(result.content[0].text)
    }
    expect((await call({action:'scenes'})).entries.map((e:{id:string})=>e.id)).toEqual(['01A','05A'])
    await expect(call({action:'scenes',projectId:other.id})).rejects.toThrow('会话绑定')
    const target = {targetCanvasId:'05A'}
    const read = (nodeId?:string)=>call({...target,action:'read',nodeId})
    expect((await read()).nodes.map((n:{id:string})=>n.id)).toEqual(['v1','v2','v3'])
    expect((await read('v1')).prompt).toContain('[剧本原文]')
    const cue = {actors:[{name:'阿岚',color:'紫色',position:'门口',facing:'长椅'}]}
    const moved = {actors:[{...cue.actors[0],position:'长椅旁'}]}
    const base = {videoId:'v1',modelKey:'gpt-image-2.5-sunburst',vendor:'sixhome',prompt:'阿岚站在门口。',cue,
      params:{aspect_ratio:'16:9',resolution:'2160p',count:1},endpoints:{startVideoId:'v1',endVideoId:'v1'}}
    const edit = {...base,videoId:'v2',baseVideoId:'v1',modelKey:'gemini-3.0',prompt:'把门口的阿岚移到长椅旁。',cue:moved,
      endpoints:{startVideoId:'v1',endVideoId:'v2'}}
    const inventory = await call({action:'models'})
    expect(inventory.models.map((m:{modelKey:string})=>m.modelKey)).toEqual(expect.arrayContaining([base.modelKey,edit.modelKey]))
    expect(inventory.models).toEqual(expect.arrayContaining([base.modelKey,edit.modelKey].map(modelKey=>
      expect.objectContaining({vendor:'sixhome',modelKey,imageTaskKinds:['text_to_image','image_edit']}))))
    const filter={vendorKey:'sixhome',kind:'image',enabled:true}
    expect(listModelCatalogModels(filter).some(m=>'imageTaskKinds' in m)).toBe(false)
    const choiceRows=listModelCatalogModels({...filter,includeImageTaskKinds:true})
    for (const row of choiceRows)
      expect(inventory.models).toContainEqual(expect.objectContaining({vendor:row.vendorKey,modelKey:row.modelKey,imageTaskKinds:row.imageTaskKinds}))
    expect(inventory.shotBlockingModelPreferences).toEqual({selected:{},unavailable:{}})
    const stage = (drafts:unknown[])=>call({...target,action:'stage',drafts})
    await expect(stage([base,edit])).rejects.toThrow('选择首图模型')
    expect((await read()).nodes).toHaveLength(3)
    const values = [base,edit].map((draft,i)=>inventory.models.find((row:typeof draft)=>row.modelKey===draft.modelKey)
      .shotBlockingChoices[i===0?'initial':'edit'])
    trackBotShotModelQuestion(root,'artist',{id:'q',method:'clarify',params:{questions:values.map((value,i)=>({
      qid:'phase'+i,choices:[value+' (Recommended)','稍后选择']}))}})
    const select = (i:number)=> captureBotShotModelAnswer(root,'artist','clarify.lock',{
      request_id:'q',question_id:'phase'+i,answer:values[i]})?.({status:'ok'})
    select(0)
    await expect(stage([base,edit])).rejects.toThrow('选择垫图改图模型')
    expect((await read()).nodes).toHaveLength(3)
    select(1)
    await expect(stage([{...base,vendor:'another-vendor'}])).rejects.toThrow('用户的首图模型')
    const stored=(await call({action:'models'})).shotBlockingModelPreferences
    expect(stored.selected).toEqual({initial:{vendor:'sixhome',modelKey:base.modelKey},edit:{vendor:'sixhome',modelKey:edit.modelKey}})
    const protectedNodes = [{ ...node('v1',1), status:'running' }, { ...node('v2',2), locked:true }]
    const live = readProject(project.id)!, payload = live.payload as { generationCanvases: unknown[] }
    saveProject(project.id,{...live,payload:{...payload,generationCanvases:[...payload.generationCanvases,
      {id:'busy-scene',name:'受保护镜头',snapshot:{nodes:protectedNodes,edges:[]}}]}})
    const busyTarget = { targetCanvasId:'busy-scene' }
    const staged = await call({...busyTarget,action:'stage',drafts:[base]})
    const reused = await call({...busyTarget,action:'reuse',draft:{ videoId:'v2', sourceVideoId:'v1', cue:moved }})
    expect(staged).toMatchObject({ changed:true, deferredVideoSync:[{ videoId:'v1',imageNodeId:staged.placed[0],reason:'generation_pending' }] })
    expect(reused).toMatchObject({ changed:true, deferredVideoSync:[{ videoId:'v2',imageNodeId:reused.placed[0],reason:'node_locked' }] })
    expect(await call({...busyTarget,action:'stage',drafts:[base]})).toMatchObject({ changed:false,placed:staged.placed })
    for (const video of protectedNodes) expect((await call({...busyTarget,action:'read',nodeId:video.id})).prompt).toBe(video.prompt)
    const placement = await call({...target,action:'stage',drafts:[base,edit]})
    const [first,second] = placement.placed
    expect((await call({...target,action:'stage',drafts:[base,edit]})).placed).toEqual([first,second])
    const third = (await call({...target,action:'reuse',draft:{videoId:'v3',sourceVideoId:'v2',cue:moved,
      endpoints:{startVideoId:'v2',endVideoId:'v2'}}})).placed[0]
    expect((await read('v2')).blocking.pending).toEqual({mode:'edit',sourceVideoId:'v1'})
    expect((await read('v1')).prompt).toContain('阿岚（线色：紫色）')
    expect((await read('v1')).prompt).toContain('[运镜]\n保留手写正文。')
    const generate = (videoId:string,imageNodeId:string,extra={})=>call({...target,action:'generate',videoId,imageNodeId,...extra})
    await expect(generate('v1',first,{targetCanvasId:'01A'})).rejects.toThrow('站位图片节点')
    await expect(generate('v1',first,{intent:'video'})).rejects.toThrow()
    await expect(generate('v2',first)).rejects.toThrow('站位图片节点')
    await expect(generate('v2',second)).rejects.toThrow('前镜')
    const approval = vi.spyOn(bridge,'requestRenderer').mockImplementation(async(method)=>{
      if (method !== 'spend.confirm') throw new Error('Unexpected renderer operation '+method)
      return {confirmed:false}
    })
    await expect(generate('v1',first)).rejects.toThrow('未获费用确认')
    expect(runTask).not.toHaveBeenCalled()
    approval.mockResolvedValue({confirmed:true})
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAYAAAAb4BS0AAAAEUlEQVR4nGMISM9j+M8ARg0AG/cEo2H6SloAAAAASUVORK5CYII=','base64')
    const urls = ['base','edit'].map(name=>(writeAsset(project.id,png,name+'.png','image/png',{kind:'generated'}) as {data:{url:string}}).data.url)
    const previewArgs={imageNodeId:first,videoId:'v1',targetCanvasId:'05A'}
    const local={status:'succeeded',nodeId:first,blockingForVideoNodeId:'v1',targetCanvasId:'05A',assets:[{type:'image',url:urls[0]}]}
    expect(await shotReceiptPreview(other.id,previewArgs,local)).toBeUndefined()
    expect(await shotReceiptPreview(project.id,{...previewArgs,videoId:'v2'},local)).toBeUndefined()
    expect(await shotReceiptPreview(project.id,previewArgs,{...local,assets:[{type:'image',url:'https://example.invalid/ref.png'}]})).toBeUndefined()
    expect(resize).not.toHaveBeenCalled()
    const expected = [base,edit]
    let submitted = 0
    vi.mocked(runTask).mockImplementation(async(payload)=>{
      const i = submitted++
      expect(payload).toMatchObject({vendor:'sixhome',request:{kind:i===0?'text_to_image':'image_edit',extras:{
        modelKey:expected[i].modelKey,grantId:expect.any(String),...(i===1 && {referenceImageUrls:[urls[0]]})}}})
      expect(payload.request.prompt).toContain(expected[i].prompt)
      expect(payload.request.prompt?.match(/阿岚（紫色线）/gu)).toHaveLength(1)
      return {id:'job-'+i,status:'succeeded',assets:[{type:'image',url:urls[i]}]} as Awaited<ReturnType<typeof runTask>>
    })
    for (const [video,id] of [['v1',first],['v2',second],['v3',third],['v2',second]]) {
      if (video==='v3') {
        setShotBlockingModelPreference('initial',null)
        setShotBlockingModelPreference('edit',null)
      }
      expect(await generate(video,id)).toMatchObject({status:'succeeded',nodeId:id,targetCanvasId:'05A',blockingForVideoNodeId:video})
    }
    expect(runTask).toHaveBeenCalledTimes(2)
    expect(resize).toHaveBeenCalledWith(png)
    expect(approval).toHaveBeenCalledTimes(3)
    const withCue=(id:string,shotBlockingCue:typeof cue)=>expect.objectContaining({
      id,result:expect.objectContaining({shotBlockingCue}),
    })
    const delivered=expect.arrayContaining([withCue(first,cue),withCue(second,moved),withCue(third,moved)])
    expect(readProject(project.id)!.payload).toMatchObject({generationCanvases:expect.arrayContaining([
      expect.objectContaining({id:'05A',snapshot:expect.objectContaining({nodes:delivered})}),
    ])})
    expect((await read('v3')).blocking).toMatchObject({result:{url:urls[1],taskId:'job-1'},reuse:{videoId:'v2',imageNodeId:second}})
    expect((await read(second)).shotBlockingUsages).toEqual(expect.arrayContaining([
      expect.objectContaining({videoId:'v2',imageId:second,role:'end',fileUrl:urls[1]}),
      expect.objectContaining({videoId:'v3',imageId:second,role:'both',fileUrl:urls[1]})]))
    expect(readProject(project.id)!.payload).toMatchObject({activeGenerationCanvasId:'01A',generationCanvas:foreground})
  } finally {
    await Promise.all([server.close(),rpc.close()])
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    fs.rmSync(root,{recursive:true,force:true})
  }
})
