import { afterEach, expect, it } from 'vitest'
import { mergeGenerationDelivery, type CanvasGenerationDelivery } from '../../../../electron/shared/canvasGenerationDelivery'
import type { CanvasSnapshot } from '../../../../electron/capabilityCore/canvasGraph'
import { useGenerationCanvasStore as canvas } from './generationCanvasStore'
import { setCanvasEventSinkForTests, type CanvasShadowEvent } from '../events/canvasEventEmitter'
import type { GenerationCanvasNode, GenerationNodeResult } from '../model/generationCanvasTypes'
import { promoteNodeResult } from '../model/nodeResultLifecycle'
import { completeNodeRun } from './nodeRunUpdates'
import { generationCanvasNodeSchema } from '../model/generationCanvasSchema'
import { shotBlockingReferenceRemoval } from '../../../../electron/shared/shotBlockingMentions'
import { formatShotBlockingCue } from '../../../../electron/shared/shotBlockingDraft'
import { buildCatalogTaskRequest } from '../runner/catalogTaskActions'
import { resolveGenerationReferences } from '../runner/generationReferenceResolver'

const original = '[素材引用]\n@[asset:https%3A%2F%2Ffixture.test%2Fcostume.png] 人物造型\n[运镜]\n保留原文'
const position = { x: 0, y: 0 }
const video = (id: string, enabled = true): GenerationCanvasNode => ({
  id, title: id, kind: 'video', position, prompt: original,
  meta: enabled ? { shotBlockingReferenceMentions: true } : {},
})
const diagram = (id: string, videoId: string): GenerationCanvasNode => ({
  id, title: '站位', kind: 'image', position,
  meta: { sceneDraftKey: 'shot-blocking:' + videoId, blockingForVideoNodeId: videoId },
})
const result = (id: string): GenerationNodeResult => ({
  id, type: 'image', url: 'oxlyc-local://asset/project/scene/images/' + id + '.png', createdAt: 1,
})
const linkedUrls = (prompt: string) => [...prompt.matchAll(/@\[asset:([^\]]+)\]/g)].map(match => decodeURIComponent(match[1]))
const node = (id: string) => canvas.getState().nodes.find(item => item.id === id)!
afterEach(() => setCanvasEventSinkForTests(null))

it('renames default drawings with the shot but preserves explicitly named cards', () => {
  const image = { ...diagram('map', 'v'), title: 'v · 站位图' }
  canvas.getState().restoreSnapshot({ nodes: [video('v'), image], edges: [], groups: [], selectedNodeIds: [] })
  canvas.getState().updateNode('v', { title: '镜2 入场（6秒）' })
  expect(node('map').title).toBe('镜2 入场 · 站位图')
  canvas.getState().undo()
  expect(node('map').title).toBe(image.title)
  expect(node('v').title).toBe('v')
  canvas.getState().updateNode('map', { title: '前景图' }, { canvasTitleEdit: true })
  canvas.getState().updateNode('v', { title: '离开' })
  expect(node('map').title).toBe('前景图')
})

it.each(['running', 'recoverable', 'locked'] as const)('defers prompt and edges until the %s video becomes writable', condition => {
  const cue = { actors: [{ name: '蓝', color: '蓝色', position: '门边' }] }
  const shot = { ...video('v'), locked: condition === 'locked', status: condition === 'locked' ? 'idle' as const : condition,
    ...(condition === 'running' && { runs:[{id:'live',taskId:'submitted',status:'running' as const,startedAt:1,updatedAt:1}] }) }
  const map = diagram('map','v')
  map.meta = { ...map.meta, shotBlockingDeferredVideoSync: { cue, baseCueLine: null, referenceMentions: true } }
  canvas.setState({ nodes: [shot,map], edges: [], groups: [], selectedNodeIds: [] })
  const drawing = result('ready')
  canvas.getState().addNodeResult('map', drawing)
  expect(node('v').prompt).toBe(original)
  expect(node('map').meta?.shotBlockingDeferredVideoSync).toBeDefined()
  expect(canvas.getState().edges).toHaveLength(0)
  canvas.getState().restoreSnapshot(canvas.getState().readDocumentSnapshot())
  expect(node('v').prompt).toBe(original)
  if (condition === 'locked') canvas.getState().setNodeLocked('v',false)
  else if (condition === 'recoverable') canvas.getState().setNodeStatus('v','idle')
  else canvas.getState().addNodeResult('v',{ ...result('movie'), type:'video' })
  expect(node('map').meta?.shotBlockingDeferredVideoSync).toBeUndefined()
  expect(node('map').result?.id).toBe('ready')
  expect(node('v').prompt).toContain(formatShotBlockingCue(cue))
  expect(linkedUrls(node('v').prompt!)).toContain(drawing.url)
  expect(canvas.getState().edges).toEqual([expect.objectContaining({source:'map',target:'v'})])
  const saved = node('v').prompt
  canvas.getState().restoreSnapshot(canvas.getState().readDocumentSnapshot())
  expect(node('v').prompt).toBe(saved)
})

it('integrates deferred shot positions only once on unlock and preserves later edits on reopening', () => {
  const cue = {actors:[{name:'宁',color:'红色',position:'门旁',endPosition:'桌边'}]}
  const prompt = original + '\n[场景与动作连续性]\n开场状态｜门口无人。\n空间与朝向｜镜头朝门。\n动作连续性｜宁推门。\n结束状态｜宁停下。'
  const shot = {...video('v'), prompt, locked:true}
  const map = diagram('map','v')
  map.meta = {...map.meta,shotBlockingDeferredVideoSync:{cue,baseCueLine:null,referenceMentions:true}}
  canvas.getState().restoreSnapshot({nodes:[shot,map],edges:[],groups:[],selectedNodeIds:[]})
  expect(node('v').prompt).toBe(prompt)
  canvas.getState().setNodeLocked('v',false)
  expect(node('v').prompt).toContain('开场状态｜门口无人。\n空间与朝向｜镜头朝门。按各自出场时点，宁在门旁。')
  expect(node('v').prompt).toContain('结束状态｜宁停下。宁在桌边。')
  const changed = node('v').prompt!.replace('宁在桌边','宁在柜旁')
  canvas.getState().updateNode('v',{prompt:changed})
  canvas.getState().addNodeResult('map',{...result('ready'),shotBlockingCue:cue})
  const saved = node('v').prompt!
  canvas.getState().restoreSnapshot(canvas.getState().readDocumentSnapshot())
  expect(node('v').prompt).toBe(saved)
  expect(saved).toContain('宁在柜旁')
  expect(saved).not.toMatch(/宁在桌边|本镜站位/)
  expect(saved.match(/红色＝宁/g)).toHaveLength(1)
})

it.each(['edited','deleted'] as const)('preserves a human-%s cue when a deferred draft becomes writable', change => {
  const cue = { actors: [] }, previous = formatShotBlockingCue(cue)
  const authored = previous + ' 手工改过的位置。'
  const shot = { ...video('v'), locked:true, prompt:change === 'deleted' ? original : original.replace('[素材引用]','[素材引用]\n' + authored),
    meta: { shotBlockingReferenceMentions:true, shotBlockingCueLine:previous } }
  const map = diagram('map','v')
  map.meta = { ...map.meta, shotBlockingDeferredVideoSync:{cue,baseCueLine:previous,baseCuePresent:true,referenceMentions:true} }
  canvas.getState().restoreSnapshot({nodes:[shot,{...map,result:result('file')}],edges:[],groups:[],selectedNodeIds:[]})
  canvas.getState().setNodeLocked('v',false)
  expect(node('v').prompt).toBe(shot.prompt)
  expect(node('map').meta?.shotBlockingDeferredVideoSync).toBeDefined()
  expect(canvas.getState().edges).toHaveLength(0)
})

it('resumes endpoint-only intent without inserting a cue and respects a subsequent endpoint edit', () => {
  const endpoints = { startVideoId:'v', endVideoId:'v' }
  const intent = { cue:{actors:[]}, baseCueLine:null, preserveVideoPrompt:true, endpoints, baseEndpoints:null }
  const map = diagram('map','v')
  map.meta = { ...map.meta,shotBlockingDeferredVideoSync:intent }
  const shot = { ...video('v',false),locked:true }
  const snapshot = {nodes:[shot,map],edges:[],groups:[],selectedNodeIds:[]}
  canvas.getState().restoreSnapshot(snapshot)
  canvas.getState().setNodeLocked('v',false)
  expect(node('v').prompt).toBe(original)
  expect(node('v').meta?.shotBlockingCueLine).toBeUndefined()
  expect(node('v').meta?.shotBlockingEndpoints).toEqual(endpoints)
  expect(node('map').meta?.shotBlockingDeferredVideoSync).toBeUndefined()
  const edited = { startVideoId:null,endVideoId:null,note:'手动选择' }
  canvas.getState().restoreSnapshot({...snapshot,nodes:[{...shot,meta:{shotBlockingEndpoints:edited}},map]})
  canvas.getState().setNodeLocked('v',false)
  expect(node('v').meta?.shotBlockingEndpoints).toEqual(edited)
  expect(node('map').meta?.shotBlockingDeferredVideoSync).toEqual(intent)
})

it('delivers the run snapshot after a reload even if the drawing card was edited', () => {
  const submitted={actors:[{name:'林',color:'深蓝',position:'门内'}]}
  const card:GenerationCanvasNode=generationCanvasNodeSchema.parse({...diagram('image','video'),
    meta:{...diagram('image','video').meta,shotBlockingCue:{actors:[]}},
    runs:[{id:'run',status:'recoverable',startedAt:1,updatedAt:2,shotBlockingCue:submitted}]})
  completeNodeRun(card,result('drawing'),[card],[])
  const saved=generationCanvasNodeSchema.parse(card)
  expect(saved.result?.shotBlockingCue).toEqual(submitted)
  expect(saved.history?.[0].shotBlockingCue).toEqual(submitted)
})

it('keeps the prompt, primary image selection and replay events in sync across completion, promotion and rollback', () => {
  const marked = video('N01'), legacy = video('N02', false), locked = { ...video('N03'), locked: true }
  const first = result('first'), second = result('second')
  canvas.getState().restoreSnapshot({
    nodes: [marked, legacy, locked, diagram('i1', marked.id), diagram('i2', legacy.id), diagram('i3', locked.id)],
    edges: [], groups: [], selectedNodeIds: [],
  })
  const events:CanvasShadowEvent[] = []
  const migrated = canvas.getState().edges
  expect(migrated).toEqual([expect.objectContaining({source:'i1',target:marked.id,mode:'character_ref'})])
  setCanvasEventSinkForTests(batch => events.push(...batch))
  const assertCurrent = (expected:GenerationNodeResult) => {
    const prompt = node(marked.id).prompt!
    expect(linkedUrls(prompt)).toEqual(['https://fixture.test/costume.png', expected.url])
    expect(prompt).toContain('@[asset:'+encodeURIComponent(expected.url)+'] 这是人物站位参考图（开场与结尾）')
    expect(prompt).toContain('[运镜]\n保留原文')
    expect(node(marked.id).references).toBeUndefined()
    expect(canvas.getState().edges).toEqual([expect.objectContaining({source:'i1',target:marked.id,mode:'character_ref'})])
    const patch = events.find(entry => entry.type === 'canvas.node.updated' && entry.payload.nodeId === marked.id)
    expect(patch?.payload.patch).toEqual({prompt})
    const imageEvent = events.find(entry => entry.payload.nodeId === 'i1' ||
      (entry.payload.node as GenerationCanvasNode | undefined)?.id === 'i1')
    expect(imageEvent?.txnId).toBe(patch?.txnId)
    expect(new Set(events.map(entry=>entry.txnId))).toEqual(new Set([patch?.txnId]))
    events.length = 0
  }
  canvas.getState().addNodeResult('i1',first)
  expect(events.some(entry=>entry.type==='canvas.edge.added')).toBe(false)
  expect(canvas.getState().edges).toEqual(migrated)
  assertCurrent(first)
  canvas.getState().addNodeResult('i1',second)
  assertCurrent(second)
  canvas.getState().updateNode('i1',promoteNodeResult(node('i1'), first.id)!)
  assertCurrent(first)
  canvas.getState().rollbackHistory('i1',second.id)
  assertCurrent(second)
  canvas.getState().addNodeResult('i2',first)
  canvas.getState().addNodeResult('i3',second)
  expect([node(legacy.id).prompt,node(locked.id).prompt]).toEqual([original,original])
})

it('materializes a legacy image inserted after hydration in the result transaction and preserves a manual disconnect after the next result', () => {
  const shot=video('shot')
  canvas.getState().restoreSnapshot({nodes:[shot],edges:[],groups:[],selectedNodeIds:[]})
  const image=canvas.getState().addNode({kind:'image',title:'站位',meta:diagram('image',shot.id).meta})
  expect(canvas.getState().edges).toHaveLength(0)
  const events:CanvasShadowEvent[]=[]
  setCanvasEventSinkForTests(batch=>events.push(...batch))
  canvas.getState().addNodeResult(image.id,result('one'))
  expect(canvas.getState().edges).toEqual([expect.objectContaining({source:image.id,target:shot.id,mode:'character_ref'})])
  expect(events.filter(event=>event.type==='canvas.edge.added')).toHaveLength(1)
  expect(events.map(event=>event.type)).toContain('canvas.node.run-updated')
  expect(new Set(events.map(event=>event.txnId)).size).toBe(1)

  canvas.getState().disconnectEdge(canvas.getState().edges[0].id)
  events.length=0
  canvas.getState().addNodeResult(image.id,result('two'))
  expect(canvas.getState().edges).toHaveLength(0)
  expect(events.some(event=>event.type==='canvas.edge.added')).toBe(false)
  canvas.getState().restoreSnapshot(canvas.getState().readDocumentSnapshot())
  expect(canvas.getState().edges).toHaveLength(0)
})

it.each([true,false])('keeps a removed file out of managed inputs after another delivery or reload, preserving the endpoint plan (authored chip=%s)', hasChip => {
  const endpoints = {startVideoId:'shot',endVideoId:'shot'}
  const shot = {...video('shot'),meta:{shotBlockingEndpoints:endpoints,shotBlockingReferenceMentions:true,
    modelKey:'seedance-2.5',modelVendor:'sixhome',archetype:{id:'sixhome-video',modeId:'reference'}}}
  const first=result('old')
  canvas.getState().restoreSnapshot({nodes:[shot,diagram('own','shot'),video('other'),diagram('other-map','other')],edges:[],groups:[],selectedNodeIds:[]})
  canvas.getState().addNodeResult('own',first)
  if (!hasChip) canvas.getState().updateNode('shot',{prompt:original})
  const removal=shotBlockingReferenceRemoval(node('shot'),canvas.getState().nodes,first.url!)!
  expect(removal.prompt).toBe(original)
  canvas.getState().updateNode('shot',removal)
  const request=() => {
    const {nodes,edges}=canvas.getState()
    const references=resolveGenerationReferences(node('shot'),{nodes,edges})
    return buildCatalogTaskRequest(node('shot'),{blockingCanvasNodes:nodes,references}).request
  }
  const assertRemoved=() => {
    expect(node('shot').prompt).toBe(original)
    expect(node('shot').meta?.shotBlockingEndpoints).toEqual(endpoints)
    expect(canvas.getState().edges.some(e=>e.target==='shot')).toBe(false)
    expect(JSON.stringify(request())).not.toContain(first.url)
  }
  assertRemoved()
  canvas.getState().addNodeResult('other-map',result('unrelated'))
  canvas.getState().restoreSnapshot(canvas.getState().readDocumentSnapshot())
  assertRemoved()
  // Explicit @ selections still work after removing a managed input, even if the edge alone is then cut.
  const marker='@[asset:'+encodeURIComponent(first.url!)+']'
  canvas.getState().updateNode('shot',{prompt:original.replace('[素材引用]','[素材引用]\n'+marker+' 手动选择')})
  const edge=canvas.getState().edges.find(e=>e.target==='shot')!
  canvas.getState().disconnectEdge(edge.id)
  expect(request().extras?.referenceImages).toContain(first.url)
  canvas.getState().updateNode('shot',{prompt:original})
  const fresh=result('replacement')
  canvas.getState().addNodeResult('own',fresh)
  expect(linkedUrls(node('shot').prompt!)).toContain(fresh.url)
  expect(canvas.getState().edges.some(e=>e.source==='own' && e.target==='shot')).toBe(true)
  expect(request().extras?.referenceImages).toContain(fresh.url)
})

it('writes pinned start and completed end mentions with a background delivery and accepts the lost acknowledgement', () => {
  const pinned = result('pinned'), latest = result('other'), end = result('end')
  const base = {...diagram('i1','N01'), result:latest, history:[latest,pinned]}
  const edit = diagram('i2','N02')
  edit.meta = {...edit.meta, blockingBaseImageNodeId:base.id, blockingBaseResultId:pinned.id}
  const snapshot:CanvasSnapshot = {
    capabilityCanvasId:'scene', nodes:[video('N01',false),video('N02'),base,edit],edges:[],
  }
  const delivery:CanvasGenerationDelivery = {
    id:'paid', projectId:'project',canvasId:'scene',nodeId:edit.id,blockingForVideoNodeId:'N02',
    expectedResultId:null,expectedRunId:null,results:[end],
  }
  const merged = mergeGenerationDelivery(snapshot,delivery)
  const updated = merged.nodes.find(item=>item.id==='N02')!
  expect(linkedUrls(updated.prompt!)).toEqual(['https://fixture.test/costume.png',pinned.url,end.url])
  expect(updated.prompt).toContain('@[asset:'+encodeURIComponent(pinned.url)+'] 这是人物站位参考图（开场）')
  expect(updated.prompt).toContain('@[asset:'+encodeURIComponent(end.url)+'] 这是人物站位参考图（结尾）')
  expect(merged.nodes[0].prompt).toBe(original)
  expect(merged.edges).toEqual([
    expect.objectContaining({source:base.id,target:'N02',mode:'character_ref'}),
    expect.objectContaining({source:edit.id,target:'N02',mode:'character_ref'}),
  ])
  expect(updated.references).toBeUndefined()
  expect(mergeGenerationDelivery(merged,delivery)).toBe(merged)
})
