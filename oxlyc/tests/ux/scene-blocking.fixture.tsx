import React from 'react'
import { createRoot } from 'react-dom/client'
import { SceneBlockingEntry } from '../../src/workbench/dramaAssets/SceneBlockingEntry'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { emptyBlockingFrame, type SceneBlockingSave, type SceneBlockingRecord } from '../../electron/shared/sceneBlocking'
import type { BlockingGenerationJob, BlockingGenerationRequest } from '../../electron/shared/blockingGeneration'
import { missingBlockingScript } from '../../electron/shared/blockingGeneration'

const params = new URLSearchParams(location.search)
const sceneId = params.has('mixed') ? '1-1' : '01'
const current = (): SceneBlockingRecord | null => JSON.parse(localStorage.getItem('fixture-record') || 'null')
const read = () => { const record = current(); return { sceneId, record, readyA: !!record?.A.image, readyB: !!record?.B.image } }
const automatic = params.has('automatic')
const jobs = new Set<(job: BlockingGenerationJob) => void>()
const changed = new Set<(event: {projectId: string; sceneId: string; revision: number}) => void>()
let job: BlockingGenerationJob | undefined
function publish(status: BlockingGenerationJob['status'], slot: 'A' | 'B', error?: string) {
  job = { projectId: 'project', sceneId: '01', status, slot, error }
  jobs.forEach(listener => listener(job!))
  return job
}
function deliver(part: 'A' | 'B') {
  const record = current()!
  record[part].image = { url: '/image/' + part, name: part, mediaKey: part }
  record.revision++
  localStorage.setItem('fixture-record', JSON.stringify(record))
  changed.forEach(listener => listener({projectId:'project',sceneId:'01',revision:record.revision}))
}
window.addEventListener('fixture-finish-opening', () => { deliver('A'); publish('failed','B','本场测试额度不足') })
window.addEventListener('fixture-await-result', () => publish('recoverable','B','原任务仍可查询'))
window.addEventListener('fixture-replacement-failed', () => publish('failed','B','重绘失败，测试模型不可用'))
Object.assign(window, { oxlycDesktop: {
  modelCatalog: { listVendors: () => [{ key:'fixture', name:'测试渠道', enabled:true, authType:'none' }],
    listModels: () => [{ modelKey:'fixture-imager', labelZh:'测试绘图', vendorKey:'fixture', kind:'image', enabled:true }],
    health: () => ({ok:true, issues:[], byKind:[], counts:{}}) },
  tasks: { grantSpend: async (request: unknown) => {
    const grants = JSON.parse(localStorage.getItem('fixture-grants') || '[]')
    grants.push(request); localStorage.setItem('fixture-grants', JSON.stringify(grants))
    return {grantId:'fixture-grant'}
  } },
  ...(automatic && { blockingGeneration: {
    previewLocalDraft: async () => ({ revision: current()!.revision, B: { prompt:'队长穿过过道后站在入口，队医仍在长椅旁。',description:'队长站在入口。' } }),
    list: async () => job ? [job] : [],
    onChanged: (listener: (job: BlockingGenerationJob) => void) => {jobs.add(listener);return () => jobs.delete(listener)},
    prepare: async () => {
      if (params.has('missing')) {
        sessionStorage.setItem('fixture-prepare', 'attempted')
        throw new Error(missingBlockingScript)
      }
      if (!current()) localStorage.setItem('fixture-record', JSON.stringify({sceneId:'01',revision:1,bindings:{},movement:'队长走到门口',
        A:{...emptyBlockingFrame(),prompt:'开场：队长站在长椅旁',description:'队长站在长椅旁。'},
        B:{...emptyBlockingFrame(),promptOrigin:'local',prompt:'走位后：队长站在入口',description:'队长站在入口。'}}))
      return read()
    },
    start: async (request: BlockingGenerationRequest) => {
      const submissions: BlockingGenerationRequest[] = JSON.parse(localStorage.getItem('fixture-submissions') || '[]')
      submissions.push(request); localStorage.setItem('fixture-submissions', JSON.stringify(submissions))
      return publish('running',request.slots![0])
    },
    recover: async () => { deliver('B'); return publish('complete','B') },
  } }),
  sceneBlocking: {
    inspect: async (query: unknown) => { sessionStorage.setItem('fixture-lookup',JSON.stringify(query)); return read() },
    onChanged: (listener: (event: {projectId: string; sceneId: string; revision: number}) => void) => {changed.add(listener);return () => changed.delete(listener)},
    save: async ({ patch, expectedRevision, images }: SceneBlockingSave) => {
      const previous = current()
      if (expectedRevision !== (previous?.revision || 0)) throw new Error('已更新，请重新载入')
      const record = { sceneId, movement: '', bindings: {}, ...previous, ...patch, revision: expectedRevision + 1,
        A: { ...emptyBlockingFrame(), ...previous?.A, ...patch.A }, B: { ...emptyBlockingFrame(), ...previous?.B, ...patch.B } }
      record.bindings = Object.fromEntries(Object.entries({ ...previous?.bindings, ...patch.bindings }).filter(([,v]) => v))
      record.shotPositions = Object.fromEntries(Object.entries({ ...previous?.shotPositions, ...patch.shotPositions }).filter(([,v]) => v))
      record.shotEndpoints = { ...previous?.shotEndpoints }
      for (const [key, change] of Object.entries(patch.shotEndpoints ?? {})) {
        const merged = change && Object.fromEntries(Object.entries({ ...record.shotEndpoints[key], ...change }).filter(([, value]) => value != null))
        if (merged && Object.keys(merged).length) record.shotEndpoints[key] = merged
        else delete record.shotEndpoints[key]
      }
      for (const slot of ['A','B'] as const) if (images?.[slot]) record[slot].image = { url: images[slot]!, name: slot, mediaKey: slot }
      localStorage.setItem('fixture-record', JSON.stringify(record))
      return read()
    },
  },
  dramaAssets: { read: async () => ({ revision: 0, document: null }) },
} })
useProjectCanvasStore.setState({ projectId: 'project', activeCanvasId: 'canvas-01' })
const video = (id: string, title: string, prompt = '') => ({ id, kind:'video', title, prompt, categoryId:'shots',
  position:{ x:0, y:0 }, size:{width:220,height:140} })
useGenerationCanvasStore.setState({ nodes: params.has('empty') ? [] : params.has('mixed') ? [
  video('hall','1-2 宴会厅 · 惊醒与香槟（升格·叠化）','[剧本原文]\n林岚靠在高背沙发上。'),
  video('washroom','1-1 洗手间 · 镜1（23s）','[剧本原文]\n小林站在洗手台前。小林走到门口。'),
] as never : params.has('three') ? [
  video('one','SCENE 01 · 节点 01 · 入场','[剧本原文]\n队长走到长椅旁。'),
  video('two','SCENE 01 · 节点 02 · 离席','[剧本原文]\n队长站在长椅旁。队长走到入口。'),
  video('three','SCENE 01 · 节点 03 · 对话','[剧本原文]\n队长站在入口。队医向他招手。'),
] as never : [video('shot-1','镜段一')] as never })
window.addEventListener('fixture-create-shots', () => useGenerationCanvasStore.setState({
  nodes:[video('future-3','SCENE 01 · 节点 03 · 换位'),video('future-4','SCENE 01 · 节点 04 · 看台')] as never,
}))
window.addEventListener('fixture-pin-drawing', () => {
  const url = location.origin + '/image/pinned'
  const prior = { id:'old', type:'image', url, createdAt:1 }
  const drawing = { id:'drawing', kind:'image', title:'本镜站位图', position:{ x:210, y:0 },
    meta:{ sceneDraftKey:'shot-blocking:washroom', blockingForVideoNodeId:'washroom' },
    result:{ ...prior, id:'new', url:location.origin + '/image/new' }, history:[prior] }
  useGenerationCanvasStore.setState({ nodes: [
    video('washroom','1-1 洗手间 · 镜1','[素材引用]\n起止站位图：@[asset:' + encodeURIComponent(url) + ']\n[剧本原文]\n小林站在洗手台前。'),
    drawing,
  ] as never })
})
const scope = { projectId:'project', sceneId:'01', canvasId:'canvas-01', sceneName:'场次 01' }
createRoot(document.getElementById('root')!).render(<>
  <SceneBlockingEntry {...scope} />
  <SceneBlockingEntry {...scope} eventOnly />
</>)
