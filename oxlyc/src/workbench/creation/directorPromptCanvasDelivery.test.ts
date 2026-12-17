import { beforeEach, describe, expect, it, onTestFinished } from 'vitest'
import { videoTemplatePackage, videoTemplatePrompt } from '../../../electron/kanban/videoPromptTemplateFixtures'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../workbenchStore'
import { deliverDirectorPromptToCanvas, parseFinalVideoPromptsPayload, isProgramFinalActivity, reconcileDirectorPromptReferences, pushDirectorPromptUnitToCanvas } from './directorPromptCanvasDelivery'
import { encodeMention } from '../assets/promptMentions'
import { useProjectCanvasStore, releaseProjectCanvases } from '../project/projectCanvasStore'
import { createDefaultGenerationCanvasSnapshot } from '../generationCanvas/store/generationCanvasDefaults'

const payload=()=>parseFinalVideoPromptsPayload(JSON.stringify(videoTemplatePackage()))!
const video=()=>useGenerationCanvasStore.getState().nodes.find(n=>n.kind==='video')!
describe('current prompt canvas delivery and edit protection',()=>{
  beforeEach(()=>{useGenerationCanvasStore.setState({nodes:[],edges:[],groups:[],selectedNodeIds:[]});useWorkbenchStore.setState({workspaceMode:'creation',activeCategoryId:'shots'})})
  it('accepts only completed program activity for automatic delivery',()=>{
    const event={fromRoleId:'oxlyc-program-assembly',status:'done',taskBody:'stage: final_synthesis\nexecution_mode: program_assembly/v1'}
    expect(isProgramFinalActivity(event)).toBe(true)
    expect(isProgramFinalActivity({...event,fromRoleId:'film-director'})).toBe(false)
    expect(isProgramFinalActivity({...event,status:'running'})).toBe(false)
  })
  it('delivers one Markdown document and one video, with idempotent retries',()=>{
    const p=payload();expect(p).not.toBeNull()
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'one',reveal:false}).createdNodes).toBe(2)
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'one',reveal:false}).createdNodes).toBe(0)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(2)
    expect(video().prompt).toBe(p.variants['30s'][0].prompt)
  })
  it('binds named scene and character assets even before image generation',()=>{
    for(const [name,type] of [['雨夜街道','scene'],['林夏','character']])useGenerationCanvasStore.getState().addNode({kind:'image',title:name,prompt:'资产',select:false,meta:{assetId:name,referenceTag:'@'+name,assetType:type}})
    const result=deliverDirectorPromptToCanvas(payload(),{deliveryKey:'refs',reveal:false})
    expect(result.connectedEdges).toBe(2)
    expect(video().meta?.directorReferenceTags).toEqual(['@雨夜街道','@林夏'])
  })
  it('does not guess between two assets with the same name',()=>{
    for(const id of ['a','b'])useGenerationCanvasStore.getState().addNode({kind:'image',title:'林夏',prompt:'资产',select:false,meta:{assetId:id,referenceTag:'@林夏',assetType:'character'}})
    expect(deliverDirectorPromptToCanvas(payload(),{deliveryKey:'ambiguous',reveal:false}).connectedEdges).toBe(0)
  })
  it('binds a separate tool’s exact canvas title and keeps its stable identity when that node is renamed', () => {
    const store = useGenerationCanvasStore.getState()
    const image = store.addNode({ kind: 'image', title: '林夏', select: false })
    expect(deliverDirectorPromptToCanvas(payload(), { deliveryKey: 'shared-canvas', reveal: false }).connectedEdges).toBe(1)
    expect(video().meta?.directorReferenceBindings).toMatchObject([{ tag: '@林夏', assetId: image.id }])
    store.updateNode(image.id, { title: '林夏（雨衣）' })
    const homonym = store.addNode({ kind: 'image', title: '林夏', select: false })
    expect(reconcileDirectorPromptReferences()).toBe(0)
    expect(useGenerationCanvasStore.getState().edges.some(edge => edge.source === homonym.id && edge.target === video().id)).toBe(false)
    store.addNodeResult(image.id, { id: 'new-result', type: 'image', url: 'oxlyc-local://raincoat.png', createdAt: 1 })
    expect(video().prompt).toContain(encodeMention('oxlyc-local://raincoat.png'))
  })
  it('refreshes untouched documents and videos without duplicating them',()=>{
    const p=payload();deliverDirectorPromptToCanvas(p,{deliveryKey:'revision',reveal:false})
    const ids=useGenerationCanvasStore.getState().nodes.map(n=>n.id)
    p.variants['30s'][0].prompt=p.variants['30s'][0].prompt.replace('眉间收紧','嘴角绷紧')
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'revision',reveal:false}).updatedNodes).toBe(2)
    expect(useGenerationCanvasStore.getState().nodes.map(n=>n.id)).toEqual(ids)
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'revision',reveal:false}).updatedNodes).toBe(0)
  })
  it('protects edited rich text and a running video while exposing the revised source',()=>{
    const p=payload();deliverDirectorPromptToCanvas(p,{deliveryKey:'protected',reveal:false})
    const text=useGenerationCanvasStore.getState().nodes.find(n=>n.kind==='text')!, old=video()
    const edited={type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'用户编辑'}]}]}
    useGenerationCanvasStore.getState().updateNode(text.id,{contentJson:edited})
    useGenerationCanvasStore.getState().updateNode(old.id,{status:'running'})
    p.variants['30s'][0].prompt=p.variants['30s'][0].prompt.replace('眉间收紧','嘴角绷紧')
    deliverDirectorPromptToCanvas(p,{deliveryKey:'protected',reveal:false})
    const nodes=useGenerationCanvasStore.getState().nodes
    expect(nodes.find(n=>n.id===text.id)?.contentJson).toEqual(edited)
    expect(nodes.find(n=>n.id===old.id)).toMatchObject({status:'running',prompt:old.prompt})
    expect(nodes.some(n=>n.title.endsWith(' · 修订版'))).toBe(true)
    const count=nodes.length;deliverDirectorPromptToCanvas(p,{deliveryKey:'protected',reveal:false})
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(count)
  })
  it('upgrades logical tags after an image result arrives',()=>{
    const asset=useGenerationCanvasStore.getState().addNode({kind:'image',title:'林夏',prompt:'资产',select:false,meta:{assetId:'actor',referenceTag:'@林夏',assetType:'character'}})
    deliverDirectorPromptToCanvas(payload(),{deliveryKey:'late',reveal:false})
    expect(video().prompt).toContain('@林夏')
    useGenerationCanvasStore.getState().addNodeResult(asset.id,{id:'result',type:'image',url:'oxlyc-local://actor.png',createdAt:Date.now()})
    reconcileDirectorPromptReferences()
    expect(video().prompt).toContain(encodeMention('oxlyc-local://actor.png'))
  })
  it('manual edited prompt reuses the video and reference edges',()=>{
    const p=payload();deliverDirectorPromptToCanvas(p,{deliveryKey:'manual',reveal:false});const id=video().id
    const result=pushDirectorPromptUnitToCanvas({taskId:'manual',scriptTitle:'雨夜',variant:'30s',unit:p.variants['30s'][0],prompt:videoTemplatePrompt().replace('眉间收紧','嘴角绷紧')})
    expect(result).toMatchObject({createdNodes:0,updatedNodes:1});expect(video().id).toBe(id)
  })
  it('leaves manually edited, locked and executed prompts untouched on manual push', () => {
    const p = payload()
    deliverDirectorPromptToCanvas(p, { deliveryKey: 'protected-manual', reveal: false })
    const node = video()
    for (const update of [{ locked: true }, { status: 'running' as const }, { prompt: '手动创作' }]) {
      const protectedNode = { ...node, ...update }
      useGenerationCanvasStore.setState({ nodes: [protectedNode] })
      const result = pushDirectorPromptUnitToCanvas({ taskId: 'protected-manual', scriptTitle: '夜', variant: '30s',
        unit: p.variants['30s'][0], prompt: '修改稿' })
      expect(result.skippedNodes).toBe(1)
      expect(video()).toEqual(protectedNode)
    }
  })
  it('replays revised references after a receipt without recreating deleted cards',()=>{
    const p=payload();deliverDirectorPromptToCanvas(p,{deliveryKey:'receipt',rootTaskId:'root',reveal:false})
    const id=video().id
    p.variants['30s'][0].prompt=p.variants['30s'][0].prompt.replace('@林夏','@林夏人物图')
    deliverDirectorPromptToCanvas(p,{deliveryKey:'receipt',rootTaskId:'root',existingOnly:true,reveal:false})
    expect(video().id).toBe(id);expect(video().prompt).toContain('@林夏人物图')
    useGenerationCanvasStore.setState({nodes:[],edges:[]})
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'receipt',rootTaskId:'root',existingOnly:true,reveal:false}).createdNodes).toBe(0)
    expect(useGenerationCanvasStore.getState().nodes).toHaveLength(0)
  })
  it.each([15,45])('delivers and retries one selected %s-second variant without changing actual duration',target=>{
    const raw=videoTemplatePackage(videoTemplatePrompt([18]),[18])
    const p=parseFinalVideoPromptsPayload(JSON.stringify({...raw,target_duration_seconds:target,variants:{[`${target}s`]:raw.variants['30s']}}))!
    expect(p).not.toBeNull()
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:`target-${target}`,reveal:false}).createdNodes).toBe(2)
    const nodes=useGenerationCanvasStore.getState().nodes
    expect(nodes.find(node=>node.kind==='text')!.title).toContain(`${target}秒版`)
    expect(video().meta).toMatchObject({duration:18,directorPromptVariant:`${target}s`,directorPromptTargetDurationSeconds:target})
    expect(video().meta?.directorPromptDeliveryWarnings).toEqual(expect.arrayContaining([expect.stringContaining('实际 18 秒')]))
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:`target-${target}`,reveal:false}).createdNodes).toBe(0)
  })
  it('binds the same exact dotted and middle-dot scene name accepted by the package',()=>{
    const name='深眸·茶室.内景｜日'
    const asset=useGenerationCanvasStore.getState().addNode({kind:'image',title:name,prompt:'场景资产',select:false,meta:{assetId:'tea',referenceTag:`@${name}`,assetType:'scene'}})
    const raw=videoTemplatePackage(videoTemplatePrompt().replaceAll('@雨夜街道',`@${name}`))
    const p=parseFinalVideoPromptsPayload(JSON.stringify(raw))!
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'exact-asset',reveal:false}).connectedEdges).toBe(1)
    expect(video().meta?.directorReferenceTags).toContain(`@${name}`)
    expect(useGenerationCanvasStore.getState().edges.some(edge=>edge.source===asset.id&&edge.target===video().id)).toBe(true)
  })
  it.each(['ready', 'pending', 'missing'])('resolves a director voice when the local recording is %s', local => {
    const store = useGenerationCanvasStore.getState()
    const remoteUrl = 'oxlyc-local://asset/project/remote.wav'
    const localUrl = 'oxlyc-local://asset/project/local.wav'
    const remote = { id: 'away', kind: 'audio' as const, title: '高岩', position: { x: 0, y: 0 },
      result: { id: 'away-file', type: 'audio' as const, url: remoteUrl, createdAt: 1 } }
    useProjectCanvasStore.setState({ projectId: 'project', activeCanvasId: 'here', canvases: [
      { id: 'other', name: '其他场', createdAt: 0, updatedAt: 0,
        snapshot: { ...createDefaultGenerationCanvasSnapshot(), nodes: [remote] } },
    ] })
    onTestFinished(releaseProjectCanvases)
    if (local !== 'missing') {
      const audio = store.addNode({ kind: 'audio', categoryId: 'cast', title: '高岩', select: false })
      if (local === 'ready') store.addNodeResult(audio.id, { id: 'voice', type: 'audio', url: localUrl, createdAt: 1 })
    }
    const raw=videoTemplatePackage();raw.shots[0].audible_speaker='高岩';raw.variants['30s'][0].audible_speakers=['高岩']
    raw.variants['30s'][0].prompt=raw.variants['30s'][0].prompt.replace('全场空间基准 /','高岩音色参考：@高岩\n\n全场空间基准 /')
    const p=parseFinalVideoPromptsPayload(JSON.stringify(raw))!;expect(p).not.toBeNull()
    deliverDirectorPromptToCanvas(p,{deliveryKey:'voice',reveal:false})
    expect(video().meta?.directorReferenceTags).toEqual(['@雨夜街道','@林夏'])
    const state = useGenerationCanvasStore.getState()
    const urls = state.edges.filter(edge => edge.target === video().id)
      .map(edge => state.nodes.find(node => node.id === edge.source)?.result?.url)
    const expected = local === 'ready' ? localUrl : remoteUrl
    expect(urls).toEqual(local === 'pending' ? [] : [expected])
    expect(video().prompt).toContain(local === 'pending' ? '高岩音色参考：@高岩' : encodeMention(expected))
    expect(reconcileDirectorPromptReferences()).toBe(0)
  })
  it('delivers a staging asset and binds its source image and the video idempotently',()=>{
    const scene=useGenerationCanvasStore.getState().addNode({kind:'image',title:'雨夜街道',prompt:'场景资产',select:false,meta:{assetId:'scene',referenceTag:'@雨夜街道',assetType:'scene'}})
    const raw = { ...videoTemplatePackage(), staging_assets: [{assetId:'staging',referenceTag:'@站位图',sourceReferenceTags:['@雨夜街道'],title:'站位图',prompt:'按场景生成位置与朝向示意图。'}] }
    raw.variants['30s'][0].prompt=raw.variants['30s'][0].prompt.replace('环境氛围与空间层次 /','- @站位图：人物位置与朝向示意。\n\n环境氛围与空间层次 /')
    const p=parseFinalVideoPromptsPayload(JSON.stringify(raw))!;expect(p).not.toBeNull()
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'staging',reveal:false}).connectedEdges).toBe(3)
    const nodes=useGenerationCanvasStore.getState().nodes,staging=nodes.find(n=>n.meta?.assetId==='staging')!
    expect(staging.meta?.assetSourceReferenceBindings).toEqual([{tag:'@雨夜街道',assetId:'scene'}])
    expect(useGenerationCanvasStore.getState().edges).toEqual(expect.arrayContaining([expect.objectContaining({source:scene.id,target:staging.id}),expect.objectContaining({source:staging.id,target:video().id})]))
    expect(deliverDirectorPromptToCanvas(p,{deliveryKey:'staging',reveal:false}).createdNodes).toBe(0)
  })
})
