import { expect,it,vi } from 'vitest'
import type { CanvasNode, CanvasSnapshot } from './canvasGraph'
import type { ProjectGateway } from './gateway'
import { writeShotBlocking } from './shotBlockingWorkflow'
import { shotBlockingBase } from '../shared/shotBlockingBase'
import { canvasPromptVersion } from './canvasReadView'
import { parseShotBlockingRpc, REUSE_SHOT_BLOCKING, sceneShotOperations, STAGE_SHOT_BLOCKING } from '../shared/shotBlockingWorkflow'
import { sceneCanvasRequest } from '../shared/sceneCanvasTool'

import { CANVAS_COLUMN_GAP } from '../shared/canvasInsertionGeometry'

vi.mock('../catalog/catalogStore',()=>({readCatalog:()=>({models:[{enabled:true,kind:'image',modelKey:'sun',vendorKey:'sixhome'}]})}))

const cue={actors:[{name:'宁',color:'红色',position:'左侧'}],appliesTo:'入场前'}
const video=(id:string,index:number):CanvasNode=>({id,kind:'video',position:{x:0,y:10},title:id,prompt:'剧本原文',shotIndex:index})
const sourceResult={id:'paid-a',type:'image',url:'oxlyc-local://asset/p/scene/images/a.png',taskId:'2001',model:'sun',provenance:{provider:'sixhome'}}
const image=(id:string,v:string):CanvasNode=>({id,kind:'image',title:'站位',position:{x:0,y:0},status:'success',prompt:'原稿',result:sourceResult,
  meta:{sceneDraftKey:'shot-blocking:'+v,blockingForVideoNodeId:v,stagingComposition:true,shotBlockingCue:cue}})
function fixture(extra:CanvasNode[]=[]){
  let state:CanvasSnapshot={capabilityCanvasId:'c',nodes:[video('v1',1),video('v2',2),video('v3',3),image('i1','v1'),...extra],edges:[]}
  const apply=vi.fn(async(next:CanvasSnapshot,expected?:CanvasSnapshot,id?:string)=>{
    if(id!=='c'||expected!==state) throw Error('快照变化')
    state=next
  })
  const readDoc=vi.fn(async()=>state)
  const gateway={readDoc,apply,confirmPlan:vi.fn(),confirmSpend:vi.fn()} satisfies ProjectGateway
  const check=vi.fn(async()=>{})
  return {gateway,apply,check,get:()=>state,edit:()=>{state={...state,nodes:[...state.nodes,video('other',4)]}}}
}
it('merges a new drawing with the existing shot and respects later edits and repeated placements', async () => {
  const f = fixture()
  const original = ['【素材引用】', '人员引用', '【场景与动作连续性】', '开场状态｜门口无人。',
    '空间与朝向｜门外是走廊。', '动作连续性｜宁走进来。', '结束状态｜宁停下。'].join('\n')
  f.get().nodes[1].prompt = original
  const draft = { videoId:'v2', cue:{actors:[{name:'宁',color:'蓝色',position:'门边',endPosition:'桌旁'}]},prompt:'宁在门边。' }
  const place = () => writeShotBlocking(f.gateway,'p','c',[draft],f.check)
  await place()
  expect(f.get().nodes[1].prompt).toContain('开场状态｜门口无人。\n空间与朝向｜门外是走廊。按各自出场时点，宁在门边。')
  expect(f.get().nodes[1].prompt).toContain('结束状态｜宁停下。宁在桌旁。')
  expect((await place()).changed).toBe(false)
  const update = {videoId:'v2',cue:{actors:[{name:'宁',color:'蓝色',position:'门内',endPosition:'窗边'}]}}
  await writeShotBlocking(f.gateway,'p','c',[update],f.check)
  expect(f.get().nodes[1].prompt).toContain('宁在窗边。')
  expect(f.get().nodes[1].prompt).not.toMatch(/门边|桌旁|本镜站位/)
  f.get().nodes[1].prompt = f.get().nodes[1].prompt!.replace('宁在窗边','宁在阳台')
  await expect(place()).rejects.toThrow('人工修改')
  expect(f.get().nodes[1].prompt).toContain('宁在阳台')
})
it('atomically stages the bound image and video cue, and uses the preceding paid image as the only edit reference',async()=>{
  const f=fixture(),ops=[{videoId:'v2',prompt:'两人站位变化',cue,baseVideoId:'v1',modelKey:'sun',params:{count:1}}]
  const out=await writeShotBlocking(f.gateway,'p','c',ops,f.check)
  expect(f.check).toHaveBeenCalledWith('p',sourceResult.url)
  const n=f.get().nodes.find(n=>n.id===out.placed[0])
  expect(n?.title).toBe('v2 · 站位图')
  expect(n).toMatchObject({meta:{blockingForVideoNodeId:'v2',sceneDraftKey:'shot-blocking:v2',blockingBaseImageNodeId:'i1',blockingBaseResultId:'paid-a',
    modelKey:'sun',modelVendor:'sixhome',archetype:{id:'sixhome-image',modeId:'i2i'},referenceImageUrls:[sourceResult.url],shotBlockingCue:cue},references:[sourceResult.url]})
  expect(f.get().nodes[1].prompt).toContain(out.drafts[0].managedLine)
  expect(f.get().nodes[1].references).toBeUndefined()
  expect(f.get().edges).toEqual([
    expect.objectContaining({source:'i1',target:'v2',mode:'character_ref'}),
    expect.objectContaining({source:out.placed[0],target:'v2',mode:'character_ref'}),
  ])
  expect((await writeShotBlocking(f.gateway,'p','c',ops,f.check)).changed).toBe(false)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
it('creates beside the source shot, avoids the neighbouring card, and preserves a hand-positioned result on retry',async()=>{
  const f=fixture(), state=f.get()
  const target=state.nodes[1]
  target.categoryId='layout'
  target.position={x:120,y:60};target.size={width:340,height:280}
  state.edges.push({id:'e',source:'v2',target:'v3',mode:'first_frame'})
  const op={videoId:'v2',cue,prompt:'本镜位置'}
  const beside=target.position.x + target.size.width + CANVAS_COLUMN_GAP
  const neighbour={...video('neighbour',4),categoryId:'layout',position:{x:beside,y:60},size:{width:340,height:280}}
  // Cards in other categories may occupy the same coordinates on another tab.
  state.nodes.push({...neighbour,id:'hidden',categoryId:'other'})
  const first=await writeShotBlocking(f.gateway,'p','c',[op],f.check)
  const diagram=f.get().nodes.find(n=>n.id===first.placed[0])!
  expect(diagram).toMatchObject({categoryId:'layout',position:{x:beside,y:60}})
  const blocked=fixture([neighbour])
  Object.assign(blocked.get().nodes[1],target)
  const other=await writeShotBlocking(blocked.gateway,'p','c',[op],blocked.check)
  expect(blocked.get().nodes.find(n=>n.id===other.placed[0])?.position).toEqual({x:beside+neighbour.size.width+CANVAS_COLUMN_GAP,y:60})
  diagram.position={x:-404,y:903}
  expect((await writeShotBlocking(f.gateway,'p','c',[op],f.check)).changed).toBe(false)
  expect(f.get().nodes.find(n=>n.id===diagram.id)?.position).toEqual({x:-404,y:903})
  expect(f.get().edges).toEqual([
    {id:'e',source:'v2',target:'v3',mode:'first_frame'},
    expect.objectContaining({source:diagram.id,target:'v2',mode:'character_ref'}),
  ])
})
it('keeps existing paid media unchanged on cue-only updates and protects human edits and stale versions',async()=>{
  const f=fixture([image('i2','v2')]), original=f.get().nodes.at(-1)
  const a=await writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,expectedVideoPromptVersion:canvasPromptVersion('剧本原文')}],f.check)
  expect(f.get().nodes.at(-1)).toBe(original)
  expect(f.get().nodes[1].prompt).toContain(a.drafts[0].managedLine)
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,expectedVideoPromptVersion:canvasPromptVersion('旧正文')}],f.check)).rejects.toThrow('版本')
  const v=f.get().nodes[1]
  v.prompt=v.prompt!.replace('左侧','人工左侧')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,previousLine:a.drafts[0].managedLine.replace('左侧','人工左侧')}],f.check)).rejects.toThrow('旧行')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue}],f.check)).rejects.toThrow('人工修改')
})
it('reuses a physical result without a task, requires explicit replacement and keeps the paid result and runs in history',async()=>{
  const before={...sourceResult,id:'paid-b',taskId:'2002',url:sourceResult.url+'-b'}
  const old={...image('i2','v2'),result:before,history:[before],runs:[{taskId:'2002'}]}
  const f=fixture([old]), op={videoId:'v2',sourceVideoId:'v1',cue}
  f.get().nodes[1].meta={shotBlockingReferenceMentions:true}
  await expect(writeShotBlocking(f.gateway,'p','c',[op],f.check)).rejects.toThrow('replace=true')
  expect(f.apply).not.toHaveBeenCalled()
  const r=await writeShotBlocking(f.gateway,'p','c',[{...op,replace:true}],f.check)
  expect(r.drafts[0]).toMatchObject({sourceImageNodeId:'i1',sourceResultId:'paid-a',imageNodeId:'i2'})
  expect(f.get().nodes.at(-1)).toMatchObject({result:sourceResult,history:[sourceResult,before],runs:old.runs,meta:{shotBlockingReuse:{videoId:'v1',imageNodeId:'i1',resultId:'paid-a'}}})
  const reusedPrompt=f.get().nodes[1].prompt!
  expect(reusedPrompt).toContain('@[asset:'+encodeURIComponent(sourceResult.url)+'] 这是人物站位参考图（开场与结尾）')
  expect([...reusedPrompt.matchAll(/@\[asset:/gu)]).toHaveLength(1)
  expect(f.get().nodes[1].references).toBeUndefined()
  expect(f.get().edges).toEqual([expect.objectContaining({source:'i1',target:'v2',mode:'character_ref'})])
  expect((await writeShotBlocking(f.gateway,'p','c',[op],f.check)).changed).toBe(false)
  expect(f.apply).toHaveBeenCalledTimes(1)
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
it('rejects a missing or wrong source, malformed bindings, locks and duplicate destinations before any batch write',async()=>{
  for(const extra of [[],[{...image('i2','v2'),meta:{sceneDraftKey:'shot-blocking:v2',blockingForVideoNodeId:'v3'}}],[{...image('i2','v2'),locked:true}]]) {
    const f=fixture(extra), good={videoId:'v3',cue,prompt:'草稿'}
    const bad={videoId:'v2',cue,sourceVideoId:extra.length?'v1':'unknown'}
    await expect(writeShotBlocking(f.gateway,'p','c',[good,bad],f.check)).rejects.toThrow()
    expect(f.apply).not.toHaveBeenCalled()
  }
  const f=fixture()
  await expect(writeShotBlocking(f.gateway,'p','wrong',[{videoId:'v2',cue,prompt:'a'}],f.check)).rejects.toThrow('不一致')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v1',cue,sourceVideoId:'v1'}],f.check)).rejects.toThrow('循环')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,prompt:'a'},{videoId:'v2',cue,prompt:'b'}],f.check)).rejects.toThrow('一次')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,sourceVideoId:'v1'}],async()=>{throw Error('文件不存在')})).rejects.toThrow('文件不存在')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v2',cue,sourceVideoId:'v1'}],async()=>{f.edit()})).rejects.toThrow('快照变化')
})
it('accepts N06 → N05 → N04 continuity, rejects a cycle across both reused and editing sources',async()=>{
  const f=fixture([video('N04',1),video('N05',2),video('N06',3),image('I06','N06')])
  await writeShotBlocking(f.gateway,'p','c',[{videoId:'N05',sourceVideoId:'N06',cue}],f.check)
  await writeShotBlocking(f.gateway,'p','c',[{videoId:'N04',baseVideoId:'N05',prompt:'加入一人',cue}],f.check)
  const base=f.get().nodes.find(n=>n.meta?.blockingForVideoNodeId==='N04')!
  base.status='success';base.result={...sourceResult,id:'paid-04'}
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'N06',sourceVideoId:'N04',replace:true,cue}],f.check)).rejects.toThrow('循环')
  expect(f.apply).toHaveBeenCalledTimes(2)
})
it('prewrites two dependent prompts, prevents ungrounded generation and materializes the edit and reuse in order',async()=>{
  const f=fixture(),base=f.get().nodes.find(n=>n.id==='i1')!
  delete base.result
  base.status='idle'
  const edit={videoId:'v2',cue,baseVideoId:'v1',prompt:'两人位置变化',modelKey:'gemini-3.0',vendor:'sixhome'}
  const reuse={videoId:'v3',cue,sourceVideoId:'v2',prompt:'沿用两人位置'}
  const {placed,blockingPlan}=await writeShotBlocking(f.gateway,'p','c',[edit,reuse],f.check)
  expect(blockingPlan).toMatchObject([
    {imageId:placed[0],mode:'edit',sourceTitle:'v1',modelKey:'gemini-3.0',vendor:'sixhome',state:'waiting'},
    {imageId:placed[1],mode:'reuse',sourceTitle:'v2',state:'waiting'}])
  const get=(idx:number)=>f.get().nodes.find(n=>n.id===placed[idx])!
  expect(get(0)).toMatchObject({prompt:edit.prompt+'\n宁（红色线）在左侧。',meta:{modelKey:'gemini-3.0',shotBlockingPending:{mode:'edit',sourceVideoId:'v1'}}})
  expect(get(1)).toMatchObject({prompt:reuse.prompt,meta:{shotBlockingPending:{mode:'reuse',sourceVideoId:'v2'}}})
  expect(()=>shotBlockingBase(f.get().nodes,get(0),'c')).toThrow('等待')
  await expect(writeShotBlocking(f.gateway,'p','c',[{videoId:'v1',cue,prompt:'循环',baseVideoId:'v3'}],f.check)).rejects.toThrow('循环')
  expect(f.check).not.toHaveBeenCalled()
  base.result=sourceResult
  base.status='success'
  await writeShotBlocking(f.gateway,'p','c',[edit],f.check)
  expect(get(0).meta?.shotBlockingPending).toBeUndefined()
  expect(get(0).references).toEqual([sourceResult.url])
  const paid={...sourceResult,id:'second',taskId:'2002',url:sourceResult.url+'-2'}
  Object.assign(get(0),{result:paid,status:'success'})
  await writeShotBlocking(f.gateway,'p','c',[reuse],f.check)
  expect(get(1).meta?.shotBlockingPending).toBeUndefined()
  expect(get(1)).toMatchObject({result:paid,prompt:reuse.prompt,status:'success'})
  expect(f.gateway.confirmSpend).not.toHaveBeenCalled()
})
it('restricts the raw RPC inputs and maps only the scoped typed continuity drafts',()=>{
  const base={projectId:'p',targetCanvasId:'c',drafts:[{videoId:'v2',cue,prompt:'构图',baseVideoId:'v1'}]}
  expect(parseShotBlockingRpc(STAGE_SHOT_BLOCKING,base)).toEqual(base)
  expect(()=>parseShotBlockingRpc(STAGE_SHOT_BLOCKING,{...base,nodes:[]})).toThrow()
  expect(()=>parseShotBlockingRpc(REUSE_SHOT_BLOCKING,{projectId:'p',targetCanvasId:'c',videoId:'v2',cue,sourceVideoId:'v1',url:'x'})).toThrow()
  const d={kind:'image',key:'shot-blocking:v2',title:'站位',prompt:'画稿',blockingForVideoNodeId:'v2',shotBlockingCue:cue}
  const req=(draft:Record<string,unknown>)=>sceneCanvasRequest.parse({action:'place',scene:'c',drafts:[{...d,...draft}]})
  expect(sceneShotOperations(req({blockingCueOnly:true}))).toEqual([{videoId:'v2',cue}])
  expect(sceneShotOperations(req({title:'门外两人',baseBlockingFromVideoNodeId:'v1'}))?.[0].title).toBe('门外两人')
  expect(sceneShotOperations(req({reuseBlockingFromVideoNodeId:'v1',replaceBlockingResult:true}))).toEqual([{videoId:'v2',cue,sourceVideoId:'v1',prompt:'画稿',replace:true}])
  expect(()=>req({references:['file:x'],baseBlockingFromVideoNodeId:'v1'})).toThrow()
})
