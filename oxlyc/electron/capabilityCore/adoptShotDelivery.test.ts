import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { adoptShotDelivery, resolvedShotBlockingBase, validateAdoptedShotBase } from './adoptShotDelivery'
import { writeShotBlocking } from './shotBlockingWorkflow'
import { resolvePendingShotBlocking } from './resolvePendingShotBlocking'
import type { CanvasSnapshot } from './canvasGraph'
import { readGenerationDelivery, saveGenerationDelivery, type GenerationDeliveryRecord } from './generationDeliveries'
import { inspectGenerationDelivery } from '../shared/canvasGenerationDelivery'
import type { ProjectGateway } from './gateway'

const projectId='adoption-project',canvasId='canvas-02a',videoId='video-n08',imageNodeId='diagram-n08'
const deliveryId='shot-'+createHash('sha256').update(JSON.stringify([projectId,canvasId,imageNodeId,videoId])).digest('hex')
const modelKey='gpt-image-2.5-sunburst',vendor='sixhome',taskId='2168'
const sceneName='02A 训练场'
const png=fs.readFileSync(path.resolve('tests/ux/fixtures/reference-a.png'))
let root=''
vi.mock('../projects/repository',()=>({projectDirById:(id:string)=>id===projectId?root:null}))
vi.mock('../catalog/catalogStore',()=>({readCatalog:()=>({models:[{kind:'image',modelKey:'gemini-3.0',vendorKey:'sixhome',enabled:true}]})}))
vi.mock('../settings/shotBlockingModelPreferences',()=>({getShotBlockingModelPreferences:()=>({
  selected:{edit:{vendor:'sixhome',modelKey:'gemini-3.0'}},unavailable:{}
})}))
beforeEach(()=>{root=fs.mkdtempSync(path.join(os.tmpdir(),'shot-delivery-adoption-'))})
afterEach(()=>{fs.rmSync(root,{recursive:true,force:true})})

function fixture(withCurrentImage=true) {
  const file=path.join(root,sceneName,'images','站位.png')
  fs.mkdirSync(path.dirname(file),{recursive:true})
  fs.writeFileSync(path.join(root,sceneName,'.oxlyc-scene.json'),'{}')
  fs.writeFileSync(file,png)
  fs.writeFileSync(file+'.meta',JSON.stringify({ownerNodeId:imageNodeId,kind:'generated'}))
  const result={id:deliveryId+'-1',type:'image' as const,url:'oxlyc-local://asset/'+projectId+'/'+encodeURIComponent(sceneName)+'/images/'+encodeURIComponent('站位.png'),
    model:modelKey,taskId,createdAt:20,provenance:{provider:vendor,modelKey,timestamp:20,prompt:'原图词'}}
  const record:GenerationDeliveryRecord={id:deliveryId,projectId,canvasId,nodeId:imageNodeId,requestedNodeId:imageNodeId,
    blockingForVideoNodeId:videoId,expectedRunId:deliveryId,expectedResultId:null,signature:'fixture-signature',vendor,modelKey,
    status:'pending',createdAt:10,updatedAt:22,results:[result],providerTask:{id:taskId,kind:'image_edit',prompt:'原图词'}}
  saveGenerationDelivery(record)
  const older={id:'success-earlier',type:'image',url:'oxlyc-local://asset/'+projectId+'/assets/generated/older.png',model:'manual-model'}
  const manual={id:'manual-current',type:'image',url:'oxlyc-local://asset/'+projectId+'/assets/generated/manual.png',model:'gemini-3.0'}
  const runs=[
    {id:'renderer-gemini',status:'recoverable',taskId:'canvas-image:renderer-gemini',query:{vendor:'gemini',modelKey:'gemini-3.0',taskId:'canvas-image:renderer-gemini'}},
    {id:'renderer-sunburst',status:'recoverable',taskId:'canvas-image:renderer-sunburst',query:{vendor:'sixhome',modelKey,taskId:'canvas-image:renderer-sunburst'}},
    {id:deliveryId,status:'recoverable',taskId},
  ]
  const current={id:imageNodeId,kind:'image',title:'我的站位',position:{x:2,y:3},status:'recoverable',prompt:'用户已改图稿',runs,
    meta:{sceneDraftKey:'shot-blocking:'+videoId,blockingForVideoNodeId:videoId,stagingComposition:true,modelKey:'gemini-3.0',modelVendor:'gemini',capabilityGenerationId:deliveryId},
    ...(withCurrentImage&&{result:manual}),history:withCurrentImage?[manual,older]:[older]}
  let state:CanvasSnapshot={capabilityCanvasId:canvasId,capabilitySceneName:sceneName,nodes:[
    {id:videoId,title:'N08',kind:'video',position:{x:0,y:0}},current,
    ...['video-n07','video-n06'].map(id=>({id,kind:'video',title:id,position:{x:0,y:0}}))],edges:[]}
  const readDoc=vi.fn(async()=>structuredClone(state))
  const apply=vi.fn(async(next:CanvasSnapshot,expected?:CanvasSnapshot,target?:string)=>{
    if(!expected || target!==canvasId || JSON.stringify(expected)!==JSON.stringify(state)) throw Error('快照已变化')
    state=structuredClone(next)
  })
  const gateway={readDoc,apply,confirmSpend:vi.fn(),confirmPlan:vi.fn()} satisfies ProjectGateway
  const input={confirmed:true as const,projectId,targetCanvasId:canvasId,videoId,imageNodeId,deliveryId,expectedCurrentRunId:runs[0].id,expectedCurrentResultId:withCurrentImage?manual.id:null}
  return {file,input,gateway,current,result,record,original:structuredClone(state),state:()=>state}
}
it.each([true,false])('explicitly adds only the paid history item, preserving both manual runs, selected model and current result (has result=%s)',async hasCurrent=>{
  const f=fixture(hasCurrent)
  expect(()=>inspectGenerationDelivery(f.state(),f.record)).toThrow('另一轮生成')
  await adoptShotDelivery(f.gateway,f.input)
  const n=f.state().nodes[1]
  expect(n.result).toEqual(f.current.result)
  expect(n.prompt).toBe(f.current.prompt)
  expect(n.runs).toEqual(f.current.runs)
  expect(n.status).toBe(f.current.status)
  expect(n.meta).toMatchObject(f.current.meta)
  const history=n.history as Array<{id:string}>
  expect(history.filter(h=>h.id!==f.result.id)).toEqual(f.current.history)
  expect(history.filter(h=>h.id===f.result.id)).toEqual([f.result])
  expect(f.state().nodes[0]).toEqual(f.original.nodes[0])
  expect(readGenerationDelivery(projectId,deliveryId)).toMatchObject({id:deliveryId,providerTask:f.record.providerTask,results:[f.result],status:'delivered'})
  const now=structuredClone(f.state())
  await adoptShotDelivery(f.gateway,f.input)
  expect(f.state()).toEqual(now)
  expect(f.gateway.apply).toHaveBeenCalledTimes(1)
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
it('stages and reuses the identical paid historical PNG while keeping the manually selected current result',async()=>{
  const f=fixture()
  await adoptShotDelivery(f.gateway,f.input)
  const cue={actors:[]}
  await writeShotBlocking(f.gateway,projectId,canvasId,[
    {videoId:'video-n07',baseVideoId:videoId,prompt:'移到门口',cue},
    {videoId:'video-n06',sourceVideoId:videoId,cue},
  ])
  const nodes=f.state().nodes
  const staged=nodes.find(n=>n.meta?.blockingForVideoNodeId==='video-n07')!
  expect(staged).toMatchObject({references:[f.result.url],meta:{blockingBaseAdoptedDeliveryId:deliveryId,
    blockingBaseResultId:f.result.id,blockingBaseImageNodeId:imageNodeId}})
  await expect(resolvedShotBlockingBase(projectId,nodes,staged,canvasId,staged.references)).resolves.toMatchObject({
    imageId:imageNodeId,resultId:f.result.id,url:f.result.url,
  })
  expect(nodes.find(n=>n.meta?.blockingForVideoNodeId==='video-n06')).toMatchObject({result:f.result,
    meta:{shotBlockingReuse:{imageNodeId,resultId:f.result.id,videoId,canvasId}}})
  expect(nodes.find(n=>n.id===imageNodeId)?.result).toEqual(f.current.result)
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
it('rejects a copied paid history entry and adoption marker without the official adoption receipt',async()=>{
  const f=fixture()
  const nodes=f.state().nodes.map(n=>n.id===imageNodeId?{...n,history:[f.result,...f.current.history]}:n)
  const target={id:'diagram-next',title:'站位',kind:'image',position:{x:0,y:0},references:[f.result.url],
    meta:{sceneDraftKey:'shot-blocking:video-n07',blockingForVideoNodeId:'video-n07',blockingBaseImageNodeId:imageNodeId,
      blockingBaseResultId:f.result.id,blockingBaseAdoptedDeliveryId:deliveryId}}
  await expect(resolvedShotBlockingBase(projectId,[...nodes,target],target,canvasId,target.references)).rejects.toThrow('采用回执')
})
it('uses the selected file for an automatic edit after adoption while retaining an explicit historical pin',async()=>{
  const f=fixture()
  await adoptShotDelivery(f.gateway,f.input)
  const before=f.state()
  const manualUrl=f.result.url.slice(0,f.result.url.lastIndexOf('/')+1)+'selected.png'
  fs.copyFileSync(path.resolve('tests/ux/fixtures/reference-b.png'),path.join(path.dirname(f.file),'selected.png'))
  const manual={...f.current.result!,url:manualUrl}
  const drafts=['video-n07','video-n06'].map((v,i)=>({id:'auto-'+v,kind:'image',title:'站位',position:{x:1,y:2},prompt:'人物移近门边。',
    meta:{blockingForVideoNodeId:v,sceneDraftKey:'shot-blocking:'+v,shotBlockingCue:{actors:[]},
      shotBlockingPending:{mode:'edit',sourceVideoId:videoId},...(i===1&&{blockingBaseImageNodeId:imageNodeId,
        blockingBaseResultId:f.result.id,blockingBaseAdoptedDeliveryId:deliveryId})}}))
  await f.gateway.apply({...before,nodes:[...before.nodes.map(n=>n.id===imageNodeId?{...n,result:manual}:n),...drafts]},before,canvasId)
  for(const draft of drafts) await resolvePendingShotBlocking(f.gateway,projectId,canvasId,draft.id)
  const [latest,pinned]=drafts.map(d=>f.state().nodes.find(n=>n.id===d.id)!)
  expect(latest).toMatchObject({references:[manualUrl],meta:{blockingBaseResultId:manual.id,modelKey:'gemini-3.0'}})
  expect(latest.meta?.blockingBaseAdoptedDeliveryId).toBeUndefined()
  expect(pinned).toMatchObject({references:[f.result.url],meta:{blockingBaseResultId:f.result.id,blockingBaseAdoptedDeliveryId:deliveryId}})
  expect(f.state().nodes[1].result).toEqual(manual)
})
it('rejects a different valid PNG at the same adopted path even when the task and owner still match',async()=>{
  const f=fixture()
  await adoptShotDelivery(f.gateway,f.input)
  fs.copyFileSync(path.resolve('tests/ux/fixtures/reference-b.png'),f.file)
  await expect(validateAdoptedShotBase(projectId,canvasId,videoId,imageNodeId,deliveryId)).rejects.toThrow('不同')
})
it('leaves the receipt unwritten and the original delivery pending if a concurrent graph edit wins',async()=>{
  const f=fixture()
  f.gateway.apply.mockRejectedValueOnce(new Error('快照已变化'))
  await expect(adoptShotDelivery(f.gateway,f.input)).rejects.toThrow('快照已变化')
  await expect(validateAdoptedShotBase(projectId,canvasId,videoId,imageNodeId,deliveryId)).rejects.toThrow('没有正式采用回执')
  expect(readGenerationDelivery(projectId,deliveryId).status).toBe('pending')
})
it.each([
  {projectId:'other-project'}, {targetCanvasId:'other-canvas'}, {videoId:'video-n07'}, {imageNodeId:'other-image'},
  {deliveryId:'shot-forged'}, {expectedCurrentRunId:'renderer-sunburst'}, {expectedCurrentResultId:'some-other-picture'},
  {expectedCurrentResultId:null}, {confirmed:false},
])('rejects wrong scope, confirmation or current state %j before touching the graph',async patch=>{
  const f=fixture()
  await expect(adoptShotDelivery(f.gateway,{...f.input,...patch} as typeof f.input)).rejects.toThrow()
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.state()).toEqual(f.original)
  expect(readGenerationDelivery(projectId,deliveryId)).toMatchObject({status:'pending'})
})
it.each(['fake bytes','wrong owner','missing PNG','mismatched task','other paid result'] as const)('rejects bad underlying evidence: %s',async cause=>{
  const f=fixture()
  if(cause==='fake bytes') fs.writeFileSync(f.file,'a text file disguised as a png')
  if(cause==='wrong owner') fs.writeFileSync(f.file+'.meta',JSON.stringify({kind:'generated',ownerNodeId:'other'}))
  if(cause==='missing PNG') fs.unlinkSync(f.file)
  if(cause==='mismatched task') saveGenerationDelivery({...f.record,providerTask:{...f.record.providerTask!,id:'different-task'}})
  if(cause==='other paid result') saveGenerationDelivery({...f.record,results:[{...f.result,id:'different-run-1'}]})
  await expect(adoptShotDelivery(f.gateway,f.input)).rejects.toThrow()
  expect(f.state()).toEqual(f.original)
  expect(f.gateway.apply).not.toHaveBeenCalled()
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
