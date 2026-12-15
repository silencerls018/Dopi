import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { resolvePendingShotBlocking } from './resolvePendingShotBlocking'

const project='pending-batch', canvas='scene01', scene='test-scene'
let root=''
let enableDefault = true
vi.mock('../settings/shotBlockingModelPreferences',()=>({getShotBlockingModelPreferences:()=>({
  selected:enableDefault?{edit:{vendor:'sixhome',modelKey:'gemini-3.0'}}:{},unavailable:{}
})}))
vi.mock('../projects/repository',()=>({projectDirById:(id:string)=>id===project?root:null}))
beforeEach(()=>{
  enableDefault = true
  root=fs.mkdtempSync(path.join(os.tmpdir(),'pending-blocking-'))
  fs.mkdirSync(path.join(root,scene,'images'),{recursive:true})
  fs.writeFileSync(path.join(root,scene,'.oxlyc-scene.json'),'{}')
  fs.copyFileSync(path.resolve('tests/ux/fixtures/reference-a.png'),path.join(root,scene,'images','selected.png'))
})
afterEach(()=>fs.rmSync(root,{recursive:true,force:true}))

function graph() {
  const url='oxlyc-local://asset/'+project+'/'+scene+'/images/selected.png'
  const selected={id:'manually-selected',url,type:'image',model:'gpt-image-2.5-sunburst'}
  const ids=['a','b','c']
  const nodes=ids.flatMap(id=>[
    {id,kind:'video',title:id,position:{x:0,y:0},prompt:'视频原文'},
    {id:'img-'+id,kind:'image',title:id,position:{x:0,y:0},prompt:'仅将人物挪近门口。',status:id==='a'?'success':'idle',
      ...(id==='a'&&{result:selected,history:[selected,{...selected,id:'older',url:'old.png'}]}),
      meta:{sceneDraftKey:'shot-blocking:'+id,blockingForVideoNodeId:id,shotBlockingCue:{actors:[]},stagingComposition:true,
        ...(id!=='a'&&{shotBlockingPending:{mode:id==='b'?'edit':'reuse',sourceVideoId:'a'}})}},
  ])
  let snapshot:CanvasSnapshot={nodes,edges:[],capabilityCanvasId:canvas}
  const gateway={readDoc:vi.fn(async()=>structuredClone(snapshot)),apply:vi.fn(async(next,expected,target)=>{
    if(target!==canvas||JSON.stringify(expected)!==JSON.stringify(snapshot)) throw Error('快照已变化')
    snapshot=structuredClone(next)
  }),confirmSpend:vi.fn(),confirmPlan:vi.fn()} satisfies ProjectGateway
  return {get:()=>snapshot, gateway,selected}
}

it.each([false,true])('resolves pending edits and free reuse against the selected PNG (video writes deferred: %s)',async defer=>{
  const f=graph()
  const videoB=f.get().nodes.find(n=>n.id==='b')!, videoC=f.get().nodes.find(n=>n.id==='c')!
  if (defer) {
    videoB.status='running'
    videoC.locked=true
  }
  await Promise.all(['img-b','img-c'].map(id=>resolvePendingShotBlocking(f.gateway,project,canvas,id)))
  const [source,edit,reuse]=['img-a','img-b','img-c'].map(id=>f.get().nodes.find(n=>n.id===id)!)
  expect(source.result).toEqual(f.selected)
  expect(edit).toMatchObject({references:[f.selected.url],meta:{blockingBaseImageNodeId:source.id,blockingBaseResultId:f.selected.id,
    modelKey:'gemini-3.0',modelVendor:'sixhome',archetype:{id:'sixhome-image',modeId:'i2i'}}})
  expect(reuse).toMatchObject({status:'success',result:f.selected,meta:{shotBlockingReuse:{imageNodeId:source.id,resultId:f.selected.id}}})
  expect(edit.meta?.shotBlockingPending).toBeUndefined()
  expect(reuse.meta?.shotBlockingPending).toBeUndefined()
  if (defer) {
    expect(f.get().nodes.filter(n=>n.id==='b'||n.id==='c')).toEqual([videoB,videoC])
    expect(edit.meta?.shotBlockingDeferredVideoSync).toMatchObject({cue:{actors:[]}})
    expect(reuse.meta?.shotBlockingDeferredVideoSync).toMatchObject({cue:{actors:[]}})
  }
  await resolvePendingShotBlocking(f.gateway,project,canvas,'img-c')
  expect(f.gateway.apply).toHaveBeenCalledTimes(2)
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})

it('rejects a missing actual local file and a different canvas without changing either draft',async()=>{
  const f=graph()
  fs.unlinkSync(path.join(root,scene,'images','selected.png'))
  await expect(resolvePendingShotBlocking(f.gateway,project,canvas,'img-b')).rejects.toThrow()
  await expect(resolvePendingShotBlocking(f.gateway,project,'other','img-c')).rejects.toThrow('画布')
  expect(f.gateway.apply).not.toHaveBeenCalled()
})

it('keeps the saved edit model when resolving a pending shot and only uses an enabled default',async()=>{
  enableDefault = false
  const f = graph()
  await expect(resolvePendingShotBlocking(f.gateway,project,canvas,'img-b')).rejects.toThrow('选择垫图改图模型')
  expect(f.gateway.apply).not.toHaveBeenCalled()
  const image = f.get().nodes.find(n=>n.id==='img-b')!
  image.meta = {...image.meta,modelKey:'selected-editor',modelVendor:'studio'}
  await resolvePendingShotBlocking(f.gateway,project,canvas,'img-b')
  expect(f.get().nodes.find(n=>n.id==='img-b')).toMatchObject({meta:{modelKey:'selected-editor',modelVendor:'studio',blockingBaseImageNodeId:'img-a'}})
})
