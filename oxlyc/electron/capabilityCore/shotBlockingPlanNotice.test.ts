import { beforeEach,expect,it,vi } from 'vitest'
import type { ShotModelChoices,ShotModelPhase,ShotModelIdentity } from '../shared/shotBlockingModelChoice'
import { authorizeCanvasAssistantSpend, beginCanvasAssistantTurn, observeCanvasAssistantCall, scopedCanvasParams } from './canvasAssistantScope'
import { stagedShotBlockingPlan } from '../shared/shotBlockingChatPlan'
import { describeShotSpend } from './shotBlockingSpend'
import type { CanvasChatActivity } from '../shared/canvasChat'
vi.mock('./security', () => ({readToken:() => 'test-only'}))
let chosen:ShotModelChoices={}
beforeEach(()=>{chosen={}})
vi.mock('../settings/shotBlockingModelPreferences',()=>({
  getShotBlockingModelPreferences:()=>({selected:chosen,unavailable:{}}),
  setShotBlockingModelPreference:(phase:ShotModelPhase,model:ShotModelIdentity)=>{chosen[phase]=model},
}))
vi.mock('../catalog/catalogStore',() => ({readCatalog:() => ({vendors:[{key:'sixhome',name:'制作部六号'},{key:'other',name:''}],models:[
  {kind:'image',enabled:true,vendorKey:'sixhome',modelKey:'sun',labelZh:'GPT Sunburst'},
  {kind:'image',enabled:true,vendorKey:'sixhome',modelKey:'gemini-3.0',labelZh:'Nano Banana Pro'},
  {kind:'image',enabled:true,vendorKey:'other',modelKey:'edit',labelZh:'独立改图模型'},
]})}))

const videos=['N13','N14','N15'].map(title=>({id:title,kind:'video',title}))
const image=(videoId:string,meta:Record<string,unknown>={})=>({id:'image-'+videoId,kind:'image',meta:{
  sceneDraftKey:'shot-blocking:'+videoId,blockingForVideoNodeId:videoId,...meta}})
const first=image('N13',{modelKey:'sun',modelVendor:'sixhome'})
const second=image('N14',{modelKey:'edit',modelVendor:'other',shotBlockingPending:{mode:'edit',sourceVideoId:'N13'}})
const third=image('N15',{shotBlockingReuse:{videoId:'N14',imageNodeId:second.id}})
const request={request:{action:'place'}}
it.each(['hermes','workbuddy'])('requires the %s generation to use the vendor and model picked for this stage and turn',agent=>{
  const scope={projectId:'picker-project',canvasId:'01B',agent}
  chosen.initial={vendor:'sixhome',modelKey:'edit'}
  const events=vi.fn()
  const release=beginCanvasAssistantTurn({...scope,message:'生成站位图\n站位改图模型：用户选择的模型 [other/edit]'},events)
  const spend={projectId:scope.projectId,nodeId:'img',intent:'image',prompt:'原位移至门口',
    modelKey:'edit',vendor:'sixhome',shotBlocking:{mode:'edit' as const,videoTitle:'N04',modelLabel:'同名模型'}}
  try {
    const params=scopedCanvasParams(scope,'generate',{})
    expect(()=>authorizeCanvasAssistantSpend(params,spend)).toThrow('other / edit')
    expect(events).not.toHaveBeenCalled()
    expect(authorizeCanvasAssistantSpend(params,{...spend,vendor:'other'})).toBeTruthy()
    expect(authorizeCanvasAssistantSpend(params,{...spend,shotBlocking:{...spend.shotBlocking,mode:'initial'}})).toBeTruthy()
  } finally {release()}
  const fresh=beginCanvasAssistantTurn({...scope,message:'这次用默认模型'})
  try {
    expect(()=>authorizeCanvasAssistantSpend(scopedCanvasParams(scope,'generate',{}),spend)).toThrow('other / edit')
    expect(authorizeCanvasAssistantSpend(scopedCanvasParams(scope,'generate',{}),{...spend,vendor:'other'})).toBeTruthy()
  } finally {fresh()}
})
it.each(['hermes','workbuddy'])('shows the %s plan before spend, merges repeated stages, and retains ordinary fee notices',async agent=>{
  const scope={projectId:'p',canvasId:'origin',agent}, events:CanvasChatActivity[]=[]
  const release=beginCanvasAssistantTurn(scope,activity=>events.push(activity))
  const notices=()=>events.filter(event=>event.kind==='notice')
  const place = (blockingPlan:unknown) => observeCanvasAssistantCall(scope,'canvas.scene',scopedCanvasParams(scope,'canvas.scene',request),
    async()=>({canvasId:'remote',scene:'05A',placed:[first.id],blockingPlan}))
  try {
    const initial=stagedShotBlockingPlan([...videos,first],new Set(['N13']))
    await place(initial)
    await place(initial)
    expect(notices()).toHaveLength(1)
    expect(notices()[0].shotBlockingPlan?.savedEditModel).toBeUndefined()
    expect(notices()[0].shotBlockingPlan).toMatchObject({rows:[
      {imageId:first.id,videoTitle:'N13',vendor:'sixhome',vendorLabel:'制作部六号',modelLabel:'GPT Sunburst',mode:'initial'}]})
    // A later stage already configured on this scene is visible even when this call only touches N13.
    chosen.edit={modelKey:'edit',vendor:'other'}
    const all=stagedShotBlockingPlan([...videos,first,second,third],new Set(['N13']))
    await place(all)
    const spend={projectId:'p',nodeId:second.id,intent:'image',vendor:'other',modelKey:'edit',prompt:'move',
      shotBlocking:{mode:'edit' as const,videoTitle:'N14',sourceTitle:'N13',modelLabel:'最终改图名称'}}
    const params=scopedCanvasParams(scope,'generate',{})
    expect(authorizeCanvasAssistantSpend(params,spend,'remote')).toBeTruthy()
    expect(new Set(notices().map(event=>event.id)).size).toBe(1)
    expect(notices().at(-1)?.shotBlockingPlan).toMatchObject({canvasId:'remote',scene:'05A',rows:[
      {mode:'initial',modelKey:'sun'},{mode:'edit',state:'authorized',sourceTitle:'N13',modelLabel:'最终改图名称'},{mode:'reuse',sourceTitle:'N14'}]})
    expect(notices().at(-1)?.shotBlockingPlan?.savedEditModel).toBeUndefined()
    const {shotBlocking:_,...ordinary}=spend
    authorizeCanvasAssistantSpend(params,ordinary)
    expect(notices().at(-1)).toMatchObject({label:'生成费用提醒'})
    expect(notices().at(-1)?.shotBlockingPlan).toBeUndefined()
  } finally { release() }
})
it('cancels before a spend grant if the host-authored plan notice ends the turn',()=>{
  chosen.initial={vendor:'sixhome',modelKey:'sun'}
  const scope={projectId:'p',canvasId:'origin'}
  const release=beginCanvasAssistantTurn(scope,activity=>{ if(activity.shotBlockingPlan) release() })
  expect(()=>authorizeCanvasAssistantSpend(scopedCanvasParams(scope,'generate',{}),{projectId:'p',nodeId:first.id,intent:'image',vendor:'sixhome',
    modelKey:'sun',prompt:'首图',shotBlocking:{mode:'initial',videoTitle:'N13',modelLabel:'GPT Sunburst'}})).toThrow(/已停止或过期/)
})

it('resumes the saved chain on direct first-shot spend without adding an unrelated room or substituting the default edit model',()=>{
  chosen.initial={vendor:'studio',modelKey:'custom-first'}
  const otherVideos=['N21','N22'].map(title=>({id:title,kind:'video',title}))
  const nodes=[...videos,...otherVideos,{...first,meta:{...first.meta,modelKey:'custom-first',modelVendor:'studio'}},
    second,third,image('N21'),image('N22',{blockingBaseImageNodeId:'image-N21',modelKey:'unrelated'})]
    .map(node=>({...node,position:{x:0,y:0},title:'title' in node ? node.title : '站位'}))
  const scope={projectId:'p',canvasId:'c'}, events:CanvasChatActivity[]=[]
  const release=beginCanvasAssistantTurn(scope,event=>events.push(event))
  try {
    authorizeCanvasAssistantSpend(scopedCanvasParams(scope,'generate',{}),{projectId:'p',nodeId:first.id,intent:'image',vendor:'studio',
      modelKey:'custom-first',prompt:'首图',shotBlocking:describeShotSpend(nodes,'N13','自选首图')})
    expect(events).toHaveLength(1)
    expect(events[0].shotBlockingPlan?.rows.map(row=>[row.videoTitle,row.modelLabel,row.sourceTitle])).toEqual([
      ['N13','自选首图',undefined],['N14','独立改图模型','N13'],['N15',undefined,'N14']])
    expect(events[0].shotBlockingPlan?.savedEditModel).toBeUndefined()
  } finally {release()}
})
