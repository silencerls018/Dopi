import { expect, it, vi } from 'vitest'
import { beginCanvasAssistantTurn, scopedCanvasParams } from './canvasAssistantScope'
import { dispatch } from './dispatcher'
import { type CanvasSnapshot, addNodes } from './canvasGraph'
import { editCanvas } from './canvasEditing'
import type { ProjectGateway } from './gateway'
import * as bridge from './rendererBridge'
import { shotPlacementOrigin } from '../shared/shotBlockingOrigin'
const userModels={initial:{modelKey:'studio-image',vendor:'another-studio'},edit:{modelKey:'edit-with-ref',vendor:'images-api'}}
vi.mock('../settings/shotBlockingModelPreferences',()=>({getShotBlockingModelPreferences:()=>({selected:userModels,unavailable:{}})}))

vi.mock('../catalog/catalogStore',()=>({readCatalog:()=>({models:['gpt-image-2.5-sunburst','gemini-3.0'].map(modelKey=>({
  kind:'image',enabled:true,vendorKey:'sixhome',modelKey,
}))})}))

it('validates continuity in a leased background scene, atomically across drafts and across calls',async()=>{
  const video = (id:string) => ({id,kind:'video',title:id,position:{x:0,y:0},prompt:'[剧本原文]\n在听证室内。'})
  let state:CanvasSnapshot={capabilityCanvasId:'room',nodes:['n4','n5','n6','hall','other'].map(video),edges:[]}
  const original=state
  const gateway:ProjectGateway={readDoc:async id=>{
    if (id!=='room') throw new Error('目标画布错误')
    return state
  },apply:async(next,expected,id)=>{
    if (id!=='room' || expected!==state) throw new Error('画布已变化')
    state=next
  },confirmSpend:vi.fn(),confirmPlan:vi.fn()}
  const scope={projectId:'test',canvasId:'foreground'}
  const close=beginCanvasAssistantTurn(scope)
  const renderer=vi.spyOn(bridge,'requestRenderer').mockResolvedValue({canvasId:'room'})
  const draft=(id:string,extra={})=>({key:id,title:id,kind:'image',prompt:'听证室人物位置',blockingForVideoNodeId:id,
    shotBlockingCue:{actors:[]},shotBlockingEndpoints:{startVideoId:id,endVideoId:id},...extra})
  const call=(drafts:ReturnType<typeof draft>[])=>dispatch('canvas.scene',scopedCanvasParams(scope,'canvas.scene',{
    request:{action:'place',scene:'room',drafts}
  }),{makeGateway:()=>gateway,runTask:vi.fn()})
  try {
    await expect(call([draft('n4'),draft('n5'),draft('n6')])).rejects.toThrow('同场已有')
    expect(state).toBe(original)
    await expect(call([draft('n4',{shotBlockingEndpoints:{startVideoId:'n6',endVideoId:null}})])).rejects.toThrow('起始站位指向另一镜')
    expect(state).toBe(original)
    await call([draft('n6',{modelKey:'studio-image',vendor:'another-studio'})])
    const opening=state.nodes.find(n=>n.meta?.blockingForVideoNodeId==='n6')!
    expect(opening.meta?.shotBlockingFirstInScene).toBe(true)
    expect(opening.meta?.modelKey).toBe('studio-image')
    await expect(call([draft('n5',{shotBlockingEndpoints:{startVideoId:'n6',endVideoId:'n6'}})])).rejects.toThrow('不能代替')
    expect(state.nodes.filter(n=>n.kind==='image')).toHaveLength(1)
    await call([draft('n5',{reuseBlockingFromVideoNodeId:'n6'}),draft('n4',{baseBlockingFromVideoNodeId:'n5'}),
      draft('hall',{newBlockingSpace:'听证室外走廊'})])
    expect(state.nodes.filter(n=>n.kind==='image').map(n=>n.meta)).toEqual([
      expect.objectContaining({shotBlockingFirstInScene:true}),expect.objectContaining({shotBlockingPending:{mode:'reuse',sourceVideoId:'n6'}}),
      expect.objectContaining({shotBlockingPending:{mode:'edit',sourceVideoId:'n5'},modelKey:'edit-with-ref',modelVendor:'images-api'}),
      expect.objectContaining({shotBlockingNewSpace:'听证室外走廊',modelKey:'studio-image',modelVendor:'another-studio'})])
    await expect(call([draft('other',{newBlockingSpace:' 听证室外 走廊。'})])).rejects.toThrow('已有独立')
    expect(state.nodes.filter(n=>n.kind==='image')).toHaveLength(4)
    expect((await call([draft('hall',{newBlockingSpace:'听证室外走廊'})]))).toMatchObject({changed:false})
    expect(gateway.confirmSpend).not.toHaveBeenCalled()
    expect(()=>editCanvas(state,[{type:'update',nodeId:opening.id,params:{shotBlockingNewSpace:'伪造'}}])).toThrow('由站位放稿核实')
    expect(()=>addNodes(state,[{kind:'image',meta:{shotBlockingFirstInScene:true}}])).toThrow('由站位放稿核实')
    await expect(dispatch('canvas.stageShotBlocking',{projectId:'test',targetCanvasId:'room',
      drafts:[{videoId:'other',cue:{actors:[]},prompt:'原有直接 RPC 的单镜草稿'}]},
    {makeGateway:()=>gateway,runTask:vi.fn()})).resolves.toMatchObject({changed:true})
  } finally {close();renderer.mockRestore()}
})

it('can classify an unpaid legacy root explicitly, keep a known predecessor, and replay a paid legacy result',()=>{
  const image=(id:string,meta:Record<string,unknown>={})=>({id:'i'+id,kind:'image',meta:{blockingForVideoNodeId:id,sceneDraftKey:'shot-blocking:'+id,...meta}})
  const videos=['a','b','c'].map(id=>({id,kind:'video'}))
  const unfinished=[...videos,image('a'),image('b')]
  expect(()=>shotPlacementOrigin(unfinished,'a')).toThrow('baseBlockingFromVideoNodeId')
  expect(shotPlacementOrigin(unfinished,'a','主厅')).toEqual({shotBlockingNewSpace:'主厅'})
  expect(shotPlacementOrigin([...videos,image('a'),image('b',{shotBlockingPending:{mode:'reuse',sourceVideoId:'a'}})],'a'))
    .toEqual({shotBlockingFirstInScene:true})
  expect(()=>shotPlacementOrigin([...videos,image('a'),image('b',{shotBlockingPending:{mode:'reuse',sourceVideoId:'missing'}})],'a'))
    .toThrow('同场已有')
  expect(shotPlacementOrigin([...unfinished,{...image('c'),result:{type:'image',id:'paid',url:'saved.png'}}],'c')).toEqual({})
  const start=(id:string)=>[{...videos[0],meta:{shotBlockingEndpoints:{startVideoId:id}}},...videos.slice(1)]
  expect(shotPlacementOrigin(start('deleted'),'a')).toEqual({shotBlockingFirstInScene:true})
  expect(shotPlacementOrigin(start('b'),'a','走廊外')).toEqual({shotBlockingNewSpace:'走廊外'})
})
