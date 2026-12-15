import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import * as desktop from '../../../desktop/bridge'
import { useGenerationCanvasStore } from '../store/generationCanvasStore'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { buildDependencyWaves } from './dependencyWaves'
import { runGenerationNodesByPlan } from './generationRunController'
import { chargeableBatchIds } from './pendingShotBatch'
import { useGenerationQueueStore } from './generationQueueStore'

const videos = ['a','b','c'].map(id => ({id,kind:'video' as const,title:id,position:{x:0,y:0}}))
const image = (video:string,source?:string,mode:'edit'|'reuse'='edit'):GenerationCanvasNode => ({
  id:'diagram-'+video,kind:'image',title:video,position:{x:0,y:0},prompt:'门内人物移到桌侧。',status:'idle',
  meta:{sceneDraftKey:'shot-blocking:'+video,blockingForVideoNodeId:video,
    ...(source && {shotBlockingPending:{sourceVideoId:source,mode}})},
})
const result = (id:string):GenerationNodeResult => ({id,type:'image',url:'https://example.invalid/'+id+'.png',createdAt:20})
const store = useGenerationCanvasStore.getState
const install = (nodes:GenerationCanvasNode[]) => store().restoreSnapshot({nodes:[...videos,...nodes],edges:[],selectedNodeIds:[],groups:[]})
beforeEach(()=>{useGenerationQueueStore.setState({entries:[],batches:{}})})
afterEach(()=>{vi.restoreAllMocks();install([])})

it('runs only the missing predecessors, then edits against fresh output and reuses its exact result without a third generation',async()=>{
  const a=image('a'),b=image('b','a'),c=image('c','b','reuse')
  install([c,b,a])
  const plan=buildDependencyWaves([c.id],store())
  expect(plan.waves).toEqual([[a.id],[b.id],[c.id]])
  expect(chargeableBatchIds(plan.waves.flat(),store().nodes)).toEqual([a.id,b.id])
  const resolve=vi.fn(async (_project:string,_scene:string,id:string)=>{
    const node=store().nodes.find(n=>n.id===id)!
    const source=store().nodes.find(n=>n.id===(id===b.id?a.id:b.id))!
    expect(source.result?.url).toBeTruthy()
    const meta={...node.meta};delete meta.shotBlockingPending
    if (id===b.id) store().updateNode(id,{references:[source.result!.url!],meta:{...meta,blockingBaseImageNodeId:source.id,
      modelVendor:'sixhome',modelKey:'gemini-3.0'}})
    else store().updateNode(id,{result:source.result,status:'success',meta:{...meta,shotBlockingReuse:{resultId:source.result!.id}}})
  })
  vi.spyOn(desktop,'getDesktopBridge').mockReturnValue({capability:{resolvePendingShotBlocking:resolve}} as unknown as ReturnType<typeof desktop.getDesktopBridge>)
  const execute=vi.fn(async(node:GenerationCanvasNode)=>{
    if(node.id===b.id) expect(node).toMatchObject({references:[result(a.id).url],meta:{modelVendor:'sixhome',modelKey:'gemini-3.0'}})
    return result(node.id)
  })
  const outcome=await runGenerationNodesByPlan(plan,{executor:execute,retry:{maxAttempts:1}})
  expect(outcome.failures).toEqual([])
  expect(execute.mock.calls.map(([n])=>n.id)).toEqual([a.id,b.id])
  expect(resolve.mock.calls.map(([, ,id])=>id)).toEqual([b.id,c.id])
  expect(store().nodes.find(n=>n.id===c.id)?.result).toEqual(store().nodes.find(n=>n.id===b.id)?.result)
  expect(store().edges).toEqual([])
})

it('keeps a selected source file even after a later failed run, and blocks an unresolved or cyclic dependency',()=>{
  const a={...image('a'),status:'error' as const,result:result('manually-selected')},b=image('b','a'),c=image('c','b','reuse')
  install([a,b,c])
  expect(buildDependencyWaves([c.id,a.id],store()).waves).toEqual([[b.id],[c.id]])
  install([b,c]);expect(buildDependencyWaves([c.id],store()).waves).toEqual([])
  install([image('a','c'),b,c]);expect(buildDependencyWaves([c.id],store()).blocked).toHaveLength(3)
  install([{...a,result:undefined,status:'recoverable'},b,c])
  expect(buildDependencyWaves([c.id],store()).waves).toEqual([])
})

it('never submits a dependent request when its newly included source fails',async()=>{
  const a=image('a'),b=image('b','a')
  install([a,b])
  const execute=vi.fn(async()=>{ throw Error('前镜任务失败') })
  const plan=buildDependencyWaves([b.id],store())
  const out=await runGenerationNodesByPlan(plan,{executor:execute,retry:{maxAttempts:1}})
  expect(execute).toHaveBeenCalledTimes(1)
  expect(out.failures.map(f=>f.nodeId)).toEqual([a.id,b.id])
})
