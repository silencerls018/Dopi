import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import { narrateDoubaoProgress } from '../../src/workbench/observability/narrate'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { doubaoMediaPauseMessages } from '../../electron/shared/doubaoMediaPause'
import type { FetchWorkbenchTaskResultRequestDto } from '../../src/workbench/api/taskApi'
import { nativeMediaVendorKey, type NativeMediaKind } from '../../electron/ai/nativeMedia/contract'
import { doubaoMediaModels } from '../../electron/ai/nativeMedia/doubaoModels'
import { nativeParameterValues } from '../../electron/ai/nativeMedia/parameters'
import { taskTemplateParams } from '../../electron/catalog/taskParams'
import { encodeMention } from '../../src/workbench/assets/promptMentions'
import { buildCatalogTaskRequest } from '../../src/workbench/generationCanvas/runner/catalogTaskActions'
import { resolveGenerationReferences } from '../../src/workbench/generationCanvas/runner/generationReferenceResolver'
import { NativeMediaSettings } from '../../src/workbench/settings/NativeMediaSettings'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'

// As in the desktop catalog, disabling a capability leaves its model registered
// and only disables the corresponding vendor. The renderer must refresh both.
const enabled = { image: false, video: false }
const originalQuery = { taskId: 'media-12345678-1234-4132-8987-000000000001', taskKind: 'image_to_video',
  vendor: 'doubao-native-video', modelKey: 'doubao-native-video/seedance-2.0-fast' } as const
const calls = {
  queries: [] as FetchWorkbenchTaskResultRequestDto[], submissions: 0,
  reviews: [] as unknown[], grants: [] as unknown[], confirmations: [] as unknown[],
}
const summary = '模型　Seedance 2.0 Fast\n时长　4 秒\n比例　16:9 横屏\n创作方向　保持参考图的构图与光影，镜头缓慢推进。'
let reviewMode: 'normal' | 'markup' = 'normal'
let release: () => void
const confirmation = new Promise<void>(resolve => { release = resolve })
const params = new URLSearchParams(location.search)
const menu = {
  image: ['5.5', '5.0 Pro', '5.0 Flash', '4.5', '4.0'].map(version => ({
    id: 'seedream-' + version.toLowerCase().replaceAll(' ', '-'), model: version, name: 'Seedream ' + version,
    locked: version === '5.0 Pro', ratios: ['auto', '1:1', '16:9'], backgrounds: version === '5.5' ? ['disable', 'enable'] : [],
  })),
  video: ['Fast', 'Mini'].map(version => ({
    id: 'seedance-2.0-' + version.toLowerCase(), name: 'Seedance 2.0 ' + version, model: version,
    ratios: ['auto', '3:4', '4:3', '9:16', '16:9', '1:1', '21:9'], durations: Array.from({ length: 12 }, (_, i) => i + 4),
    ...(version === 'Fast' ? { maxReferences: 10, maxVideoReferences: 1, maxVideoSeconds: 15 } : {}),
  })),
}
const capabilities = () => (['image', 'video'] as const).map(kind => ({
  kind, vendorKey: nativeMediaVendorKey('doubao', kind), supported: true, available: true,
  enabled: enabled[kind], models: doubaoMediaModels(kind, menu), reason: '',
}))
const originalVideos = menu.video
let pendingVideos: typeof menu.video | undefined
const status = async () => {
  const catalogChanged = !!pendingVideos
  if (pendingVideos) menu.video = pendingVideos
  pendingVideos = undefined
  return { provider: 'doubao', version: '2.39.20', capabilities: capabilities(), catalogChanged }
}
window.oxlycDesktop = {
  tasks: {
    grantSpend: async (input: unknown) => { calls.grants.push(input); return { grantId: 'fixture-grant' } },
    run: async () => { calls.submissions++; throw new Error('Unexpected generation request') },
    result: async (query: FetchWorkbenchTaskResultRequestDto) => {
      calls.queries.push(query)
      return { vendor: originalQuery.vendor, result: { id: originalQuery.taskId, kind: originalQuery.taskKind, status: 'running', assets: [],
        raw: { doubaoProgress: 'paused', fail_reason: calls.confirmations.length ? doubaoMediaPauseMessages.sent : doubaoMediaPauseMessages.parameters } } }
    },
  },
  nativeMedia: {
    status,
    reviewDoubaoVideo: async (input: unknown) => {
      calls.reviews.push(input)
      return { taskId: originalQuery.taskId, token: 'fixture-review',
        text: reviewMode === 'markup' ? '<a href="https://example.invalid">fixture</a>' : summary }
    },
    confirmDoubaoVideo: async (input: unknown) => {
      calls.confirmations.push(input)
      await confirmation
    },
    setEnabled: async (_provider: string, kind: NativeMediaKind, value: boolean) => {
      enabled[kind] = value
      return status()
    },
  },
  modelCatalog: {
    listVendorsAsync: async () => [
      { key: 'fixture', name: 'Fixture', enabled: !params.has('empty'), authType: 'none' },
      ...capabilities().map(({ vendorKey, kind, enabled }) => ({
        key: vendorKey, name: `豆包 ${kind === 'image' ? '图片' : '视频'}（账号）`, enabled, authType: 'none',
        baseUrlHint: `local://doubao/${kind}`, meta: { nativeMedia: { provider: 'doubao', kind, available: true } },
      })),
    ],
    listModelsAsync: async (filter?: { kind?: string }) => capabilities().flatMap(({ vendorKey, kind, models }) => [
      { vendorKey: 'fixture', modelKey: `fixture-${kind}`, labelZh: `Other ${kind}`, kind, enabled: true },
      ...models.map(model => ({
        vendorKey, modelKey: `${vendorKey}/${model.id}`, labelZh: `豆包 · ${model.name}`, kind, enabled: true,
        meta: { nativeMedia: { ...model, provider: 'doubao', kind, model: model.id, available: true } },
      })),
    ]).filter(row => !filter?.kind || row.kind === filter.kind),
    healthAsync: async () => ({ ok: true, issues: [], byKind: [], counts: {} }),
  },
  projects: { list: async () => [] },
  assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })) },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
setDesktopActiveProjectId('fixture')
useProjectCanvasStore.setState({ projectId: 'fixture', activeCanvasId: 'canvas-1-1' })
const kind = params.get('kind') === 'video' ? 'video' : 'image'
const target = createGenerationNode({ id: 'target', kind, x: 190, y: 210 })
const portrait = {
  ...createGenerationNode({ id: 'valeria', kind: 'image' }),
  title: 'Valeria Vance',
  result: { id: 'portrait', type: 'image' as const, url: location.origin + '/image/valeria.png', createdAt: 1 },
}
const size = { width: 600, height: 250 }
if (kind === 'video' && params.has('frames')) {
  enabled.video = true
  const pictures = ['actor', 'partner', 'house', 'room'].map(id => ({
    ...createGenerationNode({ id, kind: 'image', title: id }),
    result: { id, type: 'image' as const, url: location.origin + '/image/' + id + '.png', createdAt: 1 },
  }))
  const prompt = '[素材引用]\n' + pictures.map(node => encodeMention(node.result.url)).join('；') + '\n[镜头] 夜景'
  const modes = ['first_frame', 'last_frame', 'reference', 'reference'] as const
  canvas.getState().restoreSnapshot({
    nodes: [{ ...target, prompt, size, meta: {
      modelVendor: 'fixture', modelKey: 'fixture-video', lastFrameUrl: location.origin + '/image/hidden.png',
    } }, ...pictures],
    // The old end frame was wired first. The panel still shows the starting picture first.
    edges: pictures.map(({ id }, i) => ({ id: 'edge-' + id, source: id, target: target.id, mode: modes[i], order: [1, 0, 2, 3][i] })),
    groups: [], selectedNodeIds: [target.id],
  })
} else {
  canvas.getState().restoreSnapshot({
    nodes: [{ ...target, prompt: '保留这段提示词', size }, ...(kind === 'video' ? [portrait] : [])],
    edges: [], groups: [], selectedNodeIds: [target.id],
  })
}
Object.assign(window, { doubaoPicker: {
  snapshot: () => canvas.getState().nodes[0],
  calls: () => calls,
  reviewMode: (mode: typeof reviewMode) => { reviewMode = mode },
  releaseConfirmation: () => release(),
  language: async (language: string) => { await i18n.changeLanguage(language) },
  compact: (width: number, height: number) => {
    const node = canvas.getState().nodes[0]
    canvas.getState().updateNode(target.id, { size: { width, height }, meta: { ...node.meta, userResized: true } })
  },
  pause: (reason: keyof typeof doubaoMediaPauseMessages, taskId: string = originalQuery.taskId) => {
    const error = doubaoMediaPauseMessages[reason]
    const time = Date.now()
    canvas.setState(state => ({ nodes: state.nodes.map(node => node.id !== target.id ? node : {
      ...node, status: 'recoverable' as const, error, progress: undefined, runs: [{
        id: 'original-run', taskId, query: { ...originalQuery, taskId }, status: 'recoverable' as const,
        error, startedAt: time - 20_000, updatedAt: time,
      }],
    }) }))
  },
  videoRequest: () => {
    const { request, vendor } = buildCatalogTaskRequest(canvas.getState().nodes[0])
    const model = doubaoMediaModels('video', menu).find(m => request.extras?.modelKey === vendor + '/' + m.id)!
    const parameters = nativeParameterValues(model.parameters!.text_to_video!, taskTemplateParams(request))
    return { input: { kind: 'video', model: model.id, prompt: request.prompt, parameters }, choices: menu.video }
  },
  frameRequest: () => {
    const { nodes, edges } = canvas.getState()
    const node = nodes[0]
    const references = resolveGenerationReferences(node, { nodes, edges })
    const { request } = buildCatalogTaskRequest(node, { references, blockingCanvasNodes: nodes, canvasEdges: edges })
    return { request, parameters: taskTemplateParams(request) }
  },
  observe: (stage: string) => {
    canvas.setState(state => ({ nodes: state.nodes.map(node => node.id !== target.id ? node : {
      ...node, status: stage === 'paused' ? 'recoverable' as const : 'running' as const,
      error: stage === 'paused' ? '豆包已受理，暂时无法确认进度。请检查豆包连接和登录账号，再重新拉取原任务。' : undefined,
      progress: { phase: 'generating', message: narrateDoubaoProgress(stage, 68000), updatedAt: Date.now() },
    }) }))
  },
  edges: () => canvas.getState().edges,
  imageReceipt: (referenceMismatch: boolean) => {
    canvas.setState(state => ({ nodes: state.nodes.map(node => node.id !== target.id ? node : {
      ...node, result: { id: 'edit', createdAt: 1, type: 'image' as const, url: location.origin + '/image/edit.png',
        provenance: { timestamp: 1, provider: 'doubao-native-image', params: { referenceMismatch } } },
    }) }))
  },
  // Only a fresh desktop probe applies these changes to the catalog.
  changeVideos: (restore: boolean) => {
    pendingVideos = restore ? originalVideos : [
      originalVideos[0], { ...originalVideos[0], id: 'seedance-2.7', name: 'Seedance 2.7', model: 'new-option' },
    ]
  },
} })
export function App() {
  const node = canvas(state => state.nodes[0])
  return <MantineProvider>
    <div className="generation-canvas-v2__stage" style={{ position: 'fixed', inset: 0 }}>
      <BaseGenerationNode node={node} selected />
    </div>
    <div style={{ position: 'fixed', top: 0, left: 20, width: 730 }}>
      <NativeMediaSettings provider="doubao" loggedIn />
    </div>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
