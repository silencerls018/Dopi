import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { handleCapabilityApply } from '../capability/capabilityApplyHandler'
import type { GenerationCanvasSnapshot } from '../generationCanvas/model/generationCanvasTypes'
import { buildCatalogTaskRequest, runCatalogGenerationTask } from '../generationCanvas/runner/catalogTaskActions'
import { captureGenerationOrigin } from '../generationCanvas/runner/generationOwner'
import { sceneCanvasTool, type SceneCanvasRequest } from '../../../electron/shared/sceneCanvasTool'
import { formatShotBlockingCue } from '../../../electron/shared/shotBlockingDraft'
import { useGenerationCanvasStore } from '../generationCanvas/store/generationCanvasStore'
import { registerInsertionViewport } from '../generationCanvas/store/insertionViewport'
import { planTidyCategory } from '../generationCanvas/store/tidyCanvasLayout'
import { createDefaultWorkbenchProjectPayload, workbenchProjectPayloadSchema } from './projectRecordSchema'
import { createProjectCanvas, releaseProjectCanvases, switchProjectCanvas, useProjectCanvasStore } from './projectCanvasStore'
import { restoreWorkbenchProjectPayload, setActiveWorkbenchProjectSaveTarget } from './workbenchProjectSession'

const projectId = 'scene-routing-test'
const active = 'canvas-1-1'
let dir: string
const execute = (request: SceneCanvasRequest, expectedCanvasId = active) =>
  handleCapabilityApply('canvas.scene', { ...sceneCanvasTool.build({ projectId, ...request }), expectedCanvasId })
const video = (id: string) => ({ id, kind: 'video' as const, title: id, prompt: '原始提示词', position: { x: 42, y: 10 } })

it('places an explicit empty-shot cue and leaves other shots without a cue untouched', async () => {
  const cue = { actors: [], appliesTo: '冰面空镜' }
  const image = { key:'empty', title:'站位', kind:'image' as const, prompt:'只画空冰场', blockingForVideoNodeId:'v1', shotBlockingCue:cue }
  const request = { action:'place' as const,scene:active,drafts:[image] }
  await execute(request)
  const nodes = useGenerationCanvasStore.getState().nodes
  expect(nodes.find(n => n.meta?.blockingForVideoNodeId === 'v1')?.title).toBe('v1 · 站位图')
  expect(nodes.find(n => n.id === 'v1')?.prompt).toContain('原始提示词\n\n【人物站位参考图｜严禁入镜】\n本镜站位（逐镜线稿）：本镜无人入画。适用范围：冰面空镜。')
  expect(nodes.find(n => n.id === 'v2')?.prompt).toBe('原始提示词')
  expect(await execute(request)).toMatchObject({changed:false})
  expect(() => formatShotBlockingCue({actors:[{name:'甲',color:'BLUE',position:'左'},{name:'乙',color:' blue ',position:'右'}]}))
    .toThrow('线色重复')
})

it.each([
  ['idle', true, 'node_locked'], ['queued', false, 'generation_pending'],
  ['running', false, 'generation_pending'], ['recoverable', false, 'generation_pending'],
] as const)('places both images and defers only the protected video write (status %s, locked %s)', async (status, locked, reason) => {
  useGenerationCanvasStore.getState().updateNode('v2', { status, locked })
  const before = useGenerationCanvasStore.getState().readDocumentSnapshot()
  const draft = (id: string) => ({ key: id, kind: 'image' as const, title: '站位图', prompt: '空场',
    blockingForVideoNodeId: id, shotBlockingCue: { actors: [] }, ...(id === 'v2' && { newBlockingSpace: '另一间室内空间' }) })
  const place = (ids: string[]) => execute({ action: 'place', scene: active, drafts: ids.map(draft) })
  expect(await execute({ action: 'list', scene: active })).toMatchObject({
    entries: expect.arrayContaining([expect.objectContaining({ id: 'v2', cueWriteBlockReason: reason, nodeStatus: status })]),
  })
  const result = await place(['v1', 'v2']) as { placed: string[] }
  expect(result.placed).toHaveLength(2)
  expect(result).toMatchObject({ changed: true, deferredVideoSync: [{ reason, videoId: 'v2', imageNodeId: result.placed[1], nodeStatus: status }] })
  const node = (id: string) => useGenerationCanvasStore.getState().nodes.find(n => n.id === id)
  expect(node('v2')).toEqual(before.nodes.find(n => n.id === 'v2'))
  expect(node(result.placed[1])?.meta?.shotBlockingDeferredVideoSync).toMatchObject({ cue: { actors: [] }, baseCueLine: null, referenceMentions: true })
  expect(await place(['v1', 'v2'])).toMatchObject({ changed: false, placed: result.placed })
  useGenerationCanvasStore.getState().updateNode('v2', { status: 'success', locked: false,
    runs: [{ id: 'finished', taskId: 'old-provider-task', status: 'success', startedAt: 1, updatedAt: 2 }] })
  expect(await place(['v2'])).toMatchObject({ placed: [result.placed[1]] })
  expect(node('v2')?.prompt).toContain('本镜无人入画')
})

it('persists the requested supplier for a single opening diagram without endpoints, including a same-key vendor correction', async () => {
  const draft = { key:'opening', title:'空镜', kind:'image' as const, prompt:'场地轮廓', blockingForVideoNodeId:'v1',
    shotBlockingCue:{actors:[]}, modelKey:'gpt-image-2.5-sunburst' }
  const place=(vendor:string)=>execute({action:'place',scene:active,drafts:[{...draft,vendor}]}) as Promise<{placed:string[];changed:boolean}>
  const first=await place('second-vendor')
  expect(first).toMatchObject({blockingPlan:[{imageId:first.placed[0],videoTitle:'v1',mode:'initial',modelKey:draft.modelKey,vendor:'second-vendor'}]})
  const state=()=>useGenerationCanvasStore.getState().nodes.find(n=>n.id===first.placed[0])
  expect(state()?.meta).toMatchObject({modelKey:draft.modelKey,modelVendor:'second-vendor',vendor:'second-vendor'})
  expect(await place('sixhome')).toMatchObject({placed:first.placed,changed:true})
  expect(state()?.meta).toMatchObject({modelKey:draft.modelKey,modelVendor:'sixhome',vendor:'sixhome'})
  expect(await place('sixhome')).toMatchObject({placed:first.placed,changed:false})
  useGenerationCanvasStore.getState().updateNode(first.placed[0],{status:'running'})
  expect(await place('second-vendor')).toMatchObject({ status: 'blocked', reason: 'generation_pending', nodeId:first.placed[0], videoId:'v1' })
})

it('uses the enabled opening default for a new plain draft, then preserves the model selected on the card',async()=>{
  const draft={key:'opening',kind:'image' as const,title:'首图',prompt:'听证室布局',blockingForVideoNodeId:'v1',shotBlockingCue:{actors:[]}}
  const call=()=>handleCapabilityApply('canvas.scene',{...sceneCanvasTool.build({action:'place',scene:active,drafts:[draft],projectId}),
    expectedCanvasId:active,openingModel:{vendor:'my-studio',modelKey:'drawing'}}) as Promise<{placed:string[]}>
  const [id]=(await call()).placed
  const image=()=>useGenerationCanvasStore.getState().nodes.find(n=>n.id===id)!
  expect(image().meta).toMatchObject({shotBlockingFirstInScene:true,modelKey:'drawing',modelVendor:'my-studio'})
  useGenerationCanvasStore.getState().updateNode(id,{meta:{...image().meta,modelKey:'custom-image',modelVendor:'studio',vendor:'studio'}})
  await call()
  expect(image().meta).toMatchObject({modelKey:'custom-image',modelVendor:'studio'})
})

it.each(['plain','expanded'])('places video text at the %s reference placeholder, preserves other sections and refuses manual conflicts atomically', async mode => {
  const diagram = 'oxlyc-local://asset/project/01A/images/%E7%AB%99%E4%BD%8D.png'
  const marker = mode === 'plain' ? '@站位' : '@[asset:' + encodeURIComponent(diagram) + '] 站位'
  const placeholder = marker + ' 作为NOAH、ADRIAN的站位参考图。'
  const before = ['[素材引用]','@合照（保留）',placeholder,'人工注记','[运镜]','保持机位'].join('\r\n')
  useGenerationCanvasStore.getState().updateNode('v1',{prompt:before})
  const scene = await execute({action:'place',scene:'01B',nodeIds:['v1','v2']}) as {canvasId:string}
  const cue = {actors:[{name:'NOAH',color:'红色',position:'门左',facing:'队友'},{name:'ADRIAN',color:'蓝色',position:'门右',endPosition:'中央'}],
    appliesTo:'碰手套止；切合照或惊醒后不沿用'}
  const draft = {key:'shot',kind:'image' as const,title:'站位',blockingForVideoNodeId:'v1',prompt:'本镜线稿',shotBlockingCue:cue}
  const place = () => execute({action:'place',scene:scene.canvasId,drafts:[draft]})
  await place()
  expect(await place()).toMatchObject({changed:false})
  const sceneSnapshot = () => useProjectCanvasStore.getState().canvases.find(row => row.id === scene.canvasId)!.snapshot
  expect(sceneSnapshot().nodes.find(n=>n.meta?.blockingForVideoNodeId==='v1')?.prompt)
    .toBe('本镜线稿\nNOAH（红色线）在门左，面向队友；ADRIAN（蓝色线）在门右。')
  const expected=['[素材引用]','@合照（保留）','人工注记','','【人物站位参考图｜严禁入镜】',formatShotBlockingCue(cue),'[运镜]','保持机位'].join('\r\n')
  expect(sceneSnapshot().nodes.find(n=>n.id==='v1')).toMatchObject({prompt:expected,
    meta:{shotBlockingCueLine:formatShotBlockingCue(cue),...(mode==='expanded' && {shotBlockingDiagramRefs:[diagram]})}})
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active)
  switchProjectCanvas(scene.canvasId)
  useGenerationCanvasStore.getState().updateNode('v1',{prompt:before.replace(placeholder,formatShotBlockingCue(cue).replace('门左','手动修订'))})
  const graph = useGenerationCanvasStore.getState().readDocumentSnapshot()
  await expect(execute({action:'place',scene:scene.canvasId,drafts:[
    {...draft,key:'other',blockingForVideoNodeId:'v2',newBlockingSpace:'室外走廊'},draft]})).rejects.toThrow('人工修改')
  expect(useGenerationCanvasStore.getState().readDocumentSnapshot()).toEqual(graph)
})

it('binds one background diagram per actual video across lost acknowledgements and different caller keys', async () => {
  const scene = await execute({ action: 'place', scene: '01B', nodeIds: ['v1','v2'] }) as { canvasId: string }
  const draft = { key: 'first', kind: 'image' as const, title: '01B 第一镜站位', prompt: '门口两人站位', blockingForVideoNodeId: 'v1',
    modelKey: 'gpt-image-2', params: { aspect_ratio: '16:9', resolution: '2160p', count: 1, detail_level: 'medium' } }
  const place = (values: typeof draft & {newBlockingSpace?:string;shotBlockingCue?:{actors:[]}}) => execute({ action: 'place', scene: scene.canvasId, drafts: [values] }) as Promise<{ placed: string[]; changed: boolean }>
  const first = await place(draft)
  expect(await place({ ...draft, key: 'retry' })).toMatchObject({ changed: false, placed: first.placed })
  await expect(place({ ...draft, blockingForVideoNodeId: 'stay' })).rejects.toThrow('目标场次')
  await expect(place({ ...draft, blockingForVideoNodeId: 'v2' })).rejects.toThrow('同场已有')
  expect(await place({ ...draft, blockingForVideoNodeId: 'v2',newBlockingSpace:'走廊尽头',shotBlockingCue:{actors:[]} })).not.toMatchObject({ placed: first.placed })
  const stored = useProjectCanvasStore.getState().canvases.find(canvas => canvas.id === scene.canvasId)!.snapshot
  expect(stored.nodes).toHaveLength(4)
  const shot = stored.nodes.find(n => n.id === 'v1')!
  const diagram = stored.nodes.find(n => n.id === first.placed[0])!
  expect(diagram.position.y).toBe(shot.position.y)
  expect(diagram.position.x).toBeGreaterThan(shot.position.x)
  expect(stored.nodes.find(n => n.id === first.placed[0])).toMatchObject({ kind: 'image', prompt: draft.prompt,
    meta: { blockingForVideoNodeId: 'v1', sceneDraftKey: 'shot-blocking:v1', stagingComposition: true, ...draft.params } })
  expect(stored.edges.map(e => e.source)).not.toContain(first.placed[0])
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active)
})

it('reuses the blocking image node across project BOT retries, accepts revised prompts and protects active tasks', async () => {
  const draft = { key:'blocking:02:A',kind:'image' as const,blocking:{sceneId:'02',slot:'A' as const},title:'02 · 起始站位',prompt:'45°俯拍门口' }
  const place = (prompt:string) => handleCapabilityApply('canvas.scene', {projectId,blockingPlacement:true,
    request:{action:'place',scene:'02',drafts:[{...draft,prompt}]}}) as Promise<{canvasId:string;placed:string[];changed:boolean}>
  const first = await place(draft.prompt)
  const retry = await place(draft.prompt)
  expect(retry).toMatchObject({canvasId:first.canvasId,placed:first.placed,changed:false})
  const updated = await place('45°俯拍长凳')
  expect(updated).toMatchObject({canvasId:first.canvasId,placed:first.placed,changed:true})
  switchProjectCanvas(first.canvasId)
  const node = useGenerationCanvasStore.getState().nodes.find(n => n.id === first.placed[0])!
  expect(node.prompt).toBe('45°俯拍长凳')
  useGenerationCanvasStore.getState().updateNode(node.id,{status:'running'})
  await expect(place('更换站位')).rejects.toThrow('待完成任务')
})
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dopi-scene-test-'))
  const payload = createDefaultWorkbenchProjectPayload()
  payload.generationCanvas = { nodes: [video('v1'), video('v2'), video('stay')], groups: [],
    edges: [{ id: 'edge', source: 'v1', target: 'v2', mode: 'first_frame' }] }
  restoreWorkbenchProjectPayload(payload, projectId)
  setActiveWorkbenchProjectSaveTarget({
    projectId, projectName: '测试项目', canPersist: () => true, onSaved: vi.fn(),
    saveProject: async (id, value, name) => {
      writeFileSync(join(dir, 'project.json'), JSON.stringify(value))
      return { id, name, version: 1, createdAt: 1, updatedAt: 1, payload: value }
    },
  })
})
afterEach(() => {
  setActiveWorkbenchProjectSaveTarget(null)
  releaseProjectCanvases()
  rmSync(dir, { recursive: true, force: true })
})

it('lays out new scene drafts like Tidy without using the active scene viewport or moving cards on retry', async () => {
  const unregister = registerInsertionViewport(() => ({ x: -20000, y: -10000, width: 4000, height: 3000 }))
  const request = { action: 'place' as const, scene: '1-2', drafts: Array.from({ length: 8 }, (_, i) => ({
    key: 'draft-' + i, title: '镜头 ' + i, prompt: '晨光', params: { aspect_ratio: i % 2 ? '16:9' : '9:16' },
  })) }
  try {
    const first = await execute(request) as { canvasId: string; createdNodeIds: string[]; placed: string[] }
    expect(first.createdNodeIds).toEqual(first.placed)
    const snapshot = useProjectCanvasStore.getState().canvases.find(c => c.id === first.canvasId)!.snapshot
    const tidy = planTidyCategory(snapshot, { mode: 'flow', categoryId: 'shots', targetAspect: 1.6 })
    expect(snapshot.nodes).toHaveLength(8)
    expect(new Set(snapshot.nodes.map(n => n.position.x)).size).toBeGreaterThan(1)
    expect(new Set(snapshot.nodes.map(n => n.position.y)).size).toBeGreaterThan(1)
    expect(tidy.summary.beforeOverlapCount).toBe(0)
    for (const node of snapshot.nodes) expect(node.position).toEqual(tidy.positions.get(node.id))
    expect(await execute(request)).toMatchObject({ changed: false, nodeCount: 8, createdNodeIds: [] })
    expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active)
  } finally {
    unregister()
  }
})

it('uses the visible scene for additions and keeps manually positioned retries as obstacles', async () => {
  const view = { x: -9000, y: -7000, width: 4000, height: 3000 }
  const unregister = registerInsertionViewport(() => view)
  const drafts = ['A', 'B', 'C', 'D'].map(key => ({ key, title: key, prompt: '晨光' }))
  try {
    const first = await execute({ action: 'place', scene: active, drafts: drafts.slice(0, 1) }) as { placed: string[] }
    const pinned = { x: -6300, y: -5400 }
    useGenerationCanvasStore.getState().moveNode(first.placed[0], pinned)
    const before = useGenerationCanvasStore.getState().nodes.map(node => ({ ...node.position }))
    await execute({ action: 'place', scene: active, drafts })
    const store = useGenerationCanvasStore.getState()
    expect(store.nodes).toHaveLength(7)
    expect(store.nodes.slice(0, 4).map(node => node.position)).toEqual(before)
    const additions = store.nodes.slice(3)
    expect(additions[0].position).toEqual(pinned)
    for (const node of additions) {
      expect(node.position.x).toBeGreaterThanOrEqual(view.x)
      expect(node.position.x).toBeLessThan(view.x + view.width)
      expect(node.position.y).toBeGreaterThanOrEqual(view.y)
      expect(node.position.y).toBeLessThan(view.y + view.height)
    }
    const tidy = planTidyCategory({ nodes: additions, edges: [], groups: [] }, { mode: 'flow', categoryId: 'shots', targetAspect: 1.6 })
    expect(tidy.summary.beforeOverlapCount).toBe(0)
  } finally {
    unregister()
  }
})

it('routes scenes 03–20, reuses a padded scene, and reopens the project with exactly one copy of each node', async () => {
  await execute({ action: 'place', scene: '1-03' })
  for (let n = 3; n <= 20; n++) {
    const request = { action: 'place' as const, scene: '1-' + n,
      ...(n === 3 ? { nodeIds: ['v1', 'v2'] } : {}),
      drafts: [{ key: 'shot-a', title: 'SCENE ' + n, prompt: '场次 ' + n, modelKey: 'video-model', params: { duration: 8 } }] }
    await execute(request)
    expect(await execute(request)).toMatchObject({ changed: false, nodeCount: n === 3 ? 3 : 1 })
  }
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(active)
  const disk = workbenchProjectPayloadSchema.parse(JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')))
  releaseProjectCanvases()
  restoreWorkbenchProjectPayload({ ...createDefaultWorkbenchProjectPayload(), ...disk } as ReturnType<typeof createDefaultWorkbenchProjectPayload>, projectId)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['stay'])
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(19)
  const scene = useProjectCanvasStore.getState().canvases.find(c => c.name === '1-03')!
  expect(await execute({ action: 'list', scene: '1-3' })).toMatchObject({ canvasId: scene.id, entries: [{ id: 'v1' }, { id: 'v2' }, { title: 'SCENE 3' }] })
  expect(switchProjectCanvas(scene.id)).toBe(true)
  expect(useGenerationCanvasStore.getState().nodes).toMatchObject([
    { id: 'v1', prompt: '原始提示词' }, { id: 'v2' }, { prompt: '场次 3', meta: { modelKey: 'video-model', duration: 8 } },
  ])
  expect(useGenerationCanvasStore.getState().edges).toMatchObject([{ id: 'edge', source: 'v1', target: 'v2', mode: 'first_frame' }])
})

it('places named groups on one project canvas per episode and reuses a manually created episode', async () => {
  const manual = createProjectCanvas('第01集')
  switchProjectCanvas(active)
  const draftsFor = (episode: string) => ['赛前九十分钟', '更衣室'].map((title, i) => ({
    key: 'group-' + (i + 1), title, prompt: episode + ' / ' + title,
  }))
  for (const episode of ['第1集', '第02集']) {
    const request = { action: 'place' as const, scene: episode, drafts: draftsFor(episode) }
    const first = await execute(request)
    expect(await execute(request)).toEqual({ ...(first as object), created: false, changed: false, createdNodeIds: [] })
  }
  expect(await execute({ action: 'list', scene: '第 1 集' })).toMatchObject({ scene: '第01集', canvasId: manual.id })
  const disk = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))
  releaseProjectCanvases()
  restoreWorkbenchProjectPayload(disk, projectId)
  const { canvases, activeCanvasId } = useProjectCanvasStore.getState()
  expect(activeCanvasId).toBe(active)
  expect(canvases.map(c => c.name)).toEqual(['1-1', '第01集', '第02集'])
  expect(canvases[1].id).toBe(manual.id)
  for (const episode of canvases.slice(1)) {
    expect(episode.snapshot.nodes.map(({ title, prompt, kind }) => ({ title, prompt, kind }))).toEqual(
      draftsFor(episode.id === manual.id ? '第1集' : episode.name).map(({ title, prompt }) => ({ title, prompt, kind: 'video' })))
  }
})

it('resolves pre-existing episode aliases by exact name or ID and preserves titled canvases', async () => {
  const padded = createProjectCanvas('第01集')
  const plain = createProjectCanvas('第1集')
  switchProjectCanvas(active)
  expect(await execute({ action: 'list', scene: '第01集' })).toMatchObject({ canvasId: padded.id })
  expect(await execute({ action: 'place', scene: '第1集' })).toMatchObject({ canvasId: plain.id, created: false })
  await expect(execute({ action: 'place', scene: '第 1 集' })).rejects.toThrow('画布 ID')
  expect(await execute({ action: 'place', scene: padded.id })).toMatchObject({ scene: padded.name, created: false })
  for (const name of ['第1集 赛前', '第01集 赛前']) {
    expect(await execute({ action: 'place', scene: name })).toMatchObject({ scene: name, created: true })
  }
})

it('keeps the source and scene list intact for incomplete connections, unknown IDs, locked nodes and a stale conversation', async () => {
  for (const ids of [['v1'], ['stay', 'missing']]) {
    await expect(execute({ action: 'place', scene: '1-3', nodeIds: ids })).rejects.toThrow()
  }
  useGenerationCanvasStore.getState().updateNode('stay', { locked: true })
  await expect(execute({ action: 'place', scene: '1-3', nodeIds: ['stay'] })).rejects.toThrow('锁定')
  await expect(execute({ action: 'place', scene: '1-3' }, 'another-canvas')).rejects.toThrow('切换')
  expect(useProjectCanvasStore.getState().canvases).toHaveLength(1)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['v1', 'v2', 'stay'])
})

it('keeps unrelated edits undoable without bringing transferred nodes or their links back', async () => {
  const store = useGenerationCanvasStore.getState()
  store.updateNode('stay', { title: '留下的镜头已改名' })
  await execute({ action: 'place', scene: '1-4', nodeIds: ['v1', 'v2'] })
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['stay'])
  expect(useGenerationCanvasStore.getState().edges).toHaveLength(0)
  useGenerationCanvasStore.getState().redo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['留下的镜头已改名'])
  expect(await execute({ action: 'list', scene: '1-4' })).toMatchObject({ entries: [{ id: 'v1' }, { id: 'v2' }] })
})

it('keeps the active 02 node and selection unchanged when a pending 01B image arrives for the same node ID and title', async () => {
  const original = createProjectCanvas('01B')
  const image = { id: 'duplicate-image', title: '同名镜头', kind: 'image' as const, position: { x: 0, y: 0 }, prompt: '01B 初稿' }
  const graph = useGenerationCanvasStore.getState
  graph().restoreSnapshot({ nodes: [image], edges: [], groups: [] })
  expect(await handleCapabilityApply('canvas.read-doc', { projectId })).toMatchObject({ capabilityCanvasId: original.id, capabilitySceneName: '01B' })
  const other = createProjectCanvas('02')
  graph().restoreSnapshot({ nodes: [{ ...image, prompt: '02 初稿' }], edges: [], groups: [] })
  graph().selectNode(image.id)
  const before = graph().readDocumentSnapshot()
  const delivery = { id: 'ordinary-image', projectId, canvasId: original.id, nodeId: image.id, expectedResultId: null, expectedRunId: null,
    results: [{ id: 'provider-image', type: 'image', url: 'oxlyc-local://asset/' + projectId + '/01B/frame.png', createdAt: 1 }] }
  expect(await handleCapabilityApply('canvas.generation-result', { projectId, targetCanvasId: original.id, delivery }))
    .toEqual({ nodeIds: [image.id], resultIds: ['provider-image'] })
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(other.id)
  expect(graph().readDocumentSnapshot()).toEqual(before)
  expect(graph().selectedNodeIds).toEqual([image.id])
  const saved = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8')) as {generationCanvases: {id: string; snapshot: GenerationCanvasSnapshot}[]}
  expect(saved.generationCanvases.find(entry => entry.id === original.id)?.snapshot.nodes[0]).toMatchObject({ prompt: '01B 初稿', result: delivery.results[0] })
  expect(saved.generationCanvases.find(entry => entry.id === other.id)?.snapshot.nodes[0].result).toBeUndefined()
})

it('binds a video to a prop created in the same canvas.apply and submits its delivered image with the written directions', async () => {
  const origin = captureGenerationOrigin('v1')
  const scope = { projectId, targetCanvasId: origin.canvasId }
  const readTarget = () => handleCapabilityApply('canvas.read-doc', scope) as Promise<GenerationCanvasSnapshot>
  const prop = { id: 'key', kind: 'image' as const, title: '铜钥匙', position: { x: 0, y: 0 } }
  const assetRoot = 'oxlyc-local://asset/' + projectId + '/'
  const other = createProjectCanvas('02')
  const foreignImage = { id: 'other-key', type: 'image' as const, url: assetRoot + '02/key.png', createdAt: 1 }
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes: [{ ...prop, result: foreignImage }], edges: [], groups: [] })

  const directions = '作为右手道具，钥匙齿朝向镜头。'
  const prompt = '[素材引用]\n@铜钥匙 ' + directions
  const expected = await readTarget()
  const meta = { modelKey: 'bytedance/seedance-2', modelVendor: 'kie', archetype: { id: 'seedance-2', modeId: 'omni' } }
  const nodes = expected.nodes.map(node => node.id === 'v1' ? { ...node, prompt, meta } : node)
  await handleCapabilityApply('canvas.apply', { ...scope, expected, snapshot: { ...expected, nodes: [...nodes, prop] } })
  const readShot = async () => (await readTarget()).nodes.find(node => node.id === 'v1')!
  const shot = await readShot()
  expect(shot).toMatchObject({ prompt, meta: { videoAssetBindings: [{ canvasId: origin.canvasId, nodeId: prop.id, name: prop.title }] } })
  const waiting = buildCatalogTaskRequest(shot, { origin }).request
  expect(waiting.extras?.referenceImages ?? []).toEqual([])
  expect(waiting.prompt).toBe('[素材引用]\n铜钥匙 ' + directions)

  const image = { ...foreignImage, id: 'delivered-key', url: assetRoot + origin.sceneName + '/key.png' }
  await handleCapabilityApply('canvas.generation-result', { ...scope, delivery: {
    id: 'draw-key', projectId, canvasId: origin.canvasId, nodeId: prop.id, expectedResultId: null, expectedRunId: null, results: [image],
  } })
  const runTask = vi.fn().mockResolvedValue({ id: 'clip', status: 'succeeded', kind: 'text_to_video',
    assets: [{ type: 'video', url: assetRoot + origin.sceneName + '/clip.mp4' }], raw: {} })
  await runCatalogGenerationTask(await readShot(), { origin, runTask })
  expect(runTask).toHaveBeenCalledExactlyOnceWith('kie', expect.objectContaining({
    prompt: '[素材引用]\n@image1 ' + directions, extras: expect.objectContaining({ referenceImages: [image.url] }),
  }))
  expect((await readShot()).prompt).toBe(prompt)
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(other.id)
  expect(useGenerationCanvasStore.getState().nodes[0].result).toEqual(foreignImage)
})

it('reports only new background canvas.apply IDs and never persists the notification', async () => {
  const other = createProjectCanvas('1-2')
  const scope = { projectId, targetCanvasId: active }
  const read = async () => await handleCapabilityApply('canvas.read-doc', scope) as GenerationCanvasSnapshot
  const before = await read()
  const replacement = { ...before, nodes: [...before.nodes.filter(node => node.id !== 'stay'), video('replacement')] }
  await handleCapabilityApply('canvas.apply', { ...scope, expected: before, snapshot: replacement })
  const notice = useProjectCanvasStore.getState().transientSceneCreations
  expect(notice).toEqual([{ canvasId: active, nodeIds: ['replacement'] }])
  const edited = await read()
  await handleCapabilityApply('canvas.apply', {
    ...scope, expected: edited, snapshot: { ...edited, nodes: edited.nodes.slice().reverse() },
  })
  expect(useProjectCanvasStore.getState().transientSceneCreations).toBe(notice)
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(other.id)
  expect(useGenerationCanvasStore.getState().transientCreatedNodeIds).toEqual([])
  const saved = readFileSync(join(dir, 'project.json'), 'utf8')
  expect(saved).toContain('replacement')
  expect(saved).not.toMatch(/transientSceneCreation|transientCreatedNodeIds/)
})

it('applies background edits and generation to the bound scene, including after reopening the project', async () => {
  await execute({ action: 'place', scene: '1-2', drafts: [{ key: 'other', title: '另一场', prompt: '另一场的镜头' }] })
  const other = useProjectCanvasStore.getState().canvases[1]
  switchProjectCanvas(other.id)
  const store = useGenerationCanvasStore.getState()
  store.selectNode(store.nodes[0].id)
  store.updateNode(store.nodes[0].id, { title: '前台画布内正在编辑的素材' })
  const foreground = store.readDocumentSnapshot()
  const selected = useGenerationCanvasStore.getState().selectedNodeIds
  const scope = { projectId, targetCanvasId: active }
  expect(await handleCapabilityApply('canvas.reference-canvases', scope)).toEqual([
    { id: other.id, nodes: [{ id: store.nodes[0].id, title: '前台画布内正在编辑的素材', kind: 'video' }] },
  ])
  const expected = await handleCapabilityApply('canvas.read-doc', scope) as GenerationCanvasSnapshot
  const next = { ...expected, nodes: expected.nodes.map(n => n.id === 'stay' ? { ...n, title: '原场新标题' } : n) }
  await handleCapabilityApply('canvas.apply', { ...scope, expected, snapshot: next })
  await expect(handleCapabilityApply('canvas.apply', { ...scope, expected, snapshot: expected })).rejects.toThrow('画布已变化')
  const delivery = { id: 'done-run', projectId, canvasId: active, nodeId: 'stay', expectedResultId: null, expectedRunId: null,
    results: [{ id: 'result', type: 'video', url: 'asset.mp4', createdAt: 1 }] }
  const receipt = await handleCapabilityApply('canvas.generation-result', { ...scope, delivery })
  expect(receipt).toMatchObject({ resultIds: ['result'] })
  expect(await handleCapabilityApply('canvas.generation-result', { ...scope, delivery })).toEqual(receipt)
  expect(useGenerationCanvasStore.getState().readDocumentSnapshot()).toEqual(foreground)
  expect(useGenerationCanvasStore.getState().selectedNodeIds).toEqual(selected)
  await expect(handleCapabilityApply('canvas.read-doc', { projectId, targetCanvasId: 'deleted' })).rejects.toThrow()
  const disk = JSON.parse(readFileSync(join(dir, 'project.json'), 'utf8'))
  restoreWorkbenchProjectPayload(disk, projectId)
  expect(useProjectCanvasStore.getState().activeCanvasId).toBe(other.id)
  switchProjectCanvas(active)
  expect(useGenerationCanvasStore.getState().nodes.find(n => n.id === 'stay')).toMatchObject({ title: '原场新标题', result: { id: 'result' } })
})

it('allows an explicit scene transfer from an inactive source without losing foreground edits or duplicating nodes on undo', async () => {
  await execute({ action: 'place', scene: '1-2', drafts: [{ key: 'other', title: '原有镜头', prompt: '原文' }] })
  const other = useProjectCanvasStore.getState().canvases[1]
  switchProjectCanvas(other.id)
  const store = useGenerationCanvasStore.getState()
  const local = store.nodes[0].id
  store.updateNode(local, { title: '我改过标题' })
  await expect(execute({ action: 'list' })).resolves.toMatchObject({ activeCanvasId: active })
  await execute({ action: 'place', scene: '1-2', nodeIds: ['v1', 'v2'] })
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['我改过标题', 'v1', 'v2'])
  useGenerationCanvasStore.getState().undo()
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.title)).toEqual(['原有镜头', 'v1', 'v2'])
  expect(useGenerationCanvasStore.getState().edges.map(e => e.id)).toEqual(['edge'])
  switchProjectCanvas(active)
  expect(useGenerationCanvasStore.getState().nodes.map(n => n.id)).toEqual(['stay'])
})
