import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import { buildOxlycTheme } from '../../src/design'
import '../../src/styles/globals.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/design/surfaces.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import i18n from '../../src/i18n'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { TaskRequestDto } from '../../src/workbench/api/taskApi'
import { initConversationPersistence, loadProjectConversations } from '../../src/workbench/ai/conversationPersistence'
import GenerationWorkspace from '../../src/workbench/generation/GenerationWorkspace'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import CanvasAssistantEntry from '../../src/workbench/generationCanvas/components/CanvasAssistantEntry'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { CanvasPetSection } from '../../src/workbench/settings/CanvasPetSection'

const params = new URLSearchParams(location.search)
const artModel = params.has('artModel')
const persistChat = params.has('persistChat')
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
document.documentElement.dataset.theme = theme
document.documentElement.dataset.mantineColorScheme = theme
await i18n.changeLanguage('zh-CN')
const projectId = 'pet-test'
const audit = {
  restoreArt(snapshot: unknown, activeCanvasId = 'garden') {
    useProjectCanvasStore.setState({ activeCanvasId })
    canvas.getState().restoreSnapshot(snapshot)
  },
  requests: [] as Record<string, unknown>[], generated: 0, cancelled: 0,
  messages: () => canvas.getState().generationAiMessages,
  steers: [] as { sessionId: string; text: string }[],
  grants: [] as { nodeIds: string[] }[], runs: [] as { vendor: string; request: TaskRequestDto }[],
  emit: (_event: unknown) => {}, finish: (_text?: string) => {},
  // Exercise the same run and result transitions as the desktop runner, without a provider.
  start(id: string, kind: 'image' | 'video' | 'audio' = 'image') {
    const state = canvas.getState()
    if (state.nodes.find(node => node.id === id)?.kind !== kind) {
      state.updateNode(id, { kind, result: undefined, history: [] }, { undo: false })
    }
    state.appendNodeRun(id, { status: 'running' })
  },
  finishNode(id: string, url?: string) {
    const state = canvas.getState()
    const node = state.nodes.find(item => item.id === id)
    if (!node || node.status !== 'running') throw new Error('Start the test node first')
    const type = node.kind === 'video' || node.kind === 'audio' ? node.kind : 'image'
    const media = { image: '/image/2.png', video: '/video/clip.webm', audio: '/audio/clip.wav' }
    state.addNodeResult(id, {
      id: 'result-' + node.runs?.[0].id, type, createdAt: Date.now(), url: url ?? media[type],
      ...(type === 'video' && { thumbnailUrl: '/image/2.png', durationSeconds: 4 }),
      ...(type === 'audio' && { durationSeconds: 1 }),
    })
  },
  snapshot: () => {
    const { nodes, edges, groups, selectedNodeIds, canvasZoom, canvasOffset, canUndo, canRedo } = canvas.getState()
    return { nodes, edges, groups, selectedNodeIds, canvasZoom, canvasOffset, canUndo, canRedo }
  },
}
Object.assign(window, { petTest: audit })
window.oxlycDesktop = {
  workspace: {},
  projects: { list: async () => [] },
  assets: {
    list: async () => ({ items: [] }),
    importFile: async ({ fileName }: { fileName: string }) => ({
      id: 'pet-attachment', name: fileName, data: { url: `oxlyc-local://asset/${projectId}/assets/upload/${encodeURIComponent(fileName)}` },
    }),
  },
  modelCatalog: {
    listVendors: () => artModel ? [{ key: 'fixture', name: '本地测试', enabled: true, authType: 'none' }] : [],
    listModels: ({ kind }: { kind?: string } = {}) => artModel && (!kind || kind === 'image')
      ? [{ modelKey: 'pet-imager', vendorKey: 'fixture', kind: 'image', enabled: true, labelZh: '花圃测试绘图' }] : [],
    listMappings: () => [], health: () => ({ ok: true, issues: [], byKind: [], counts: {} }),
    createTask: async () => { audit.generated++; throw new Error('Generation is disabled in the pet test') },
  },
  ...(artModel && { tasks: {
    grantSpend: async (grant: { nodeIds: string[] }) => {
      audit.grants.push(grant)
      return { grantId: 'pet-grant-' + audit.grants.length }
    },
    run: async (input: { vendor: string; request: TaskRequestDto }) => {
      audit.runs.push(input)
      audit.generated++
      const { kind, extras } = input.request
      if (input.vendor !== 'fixture' || kind !== 'text_to_image' || extras?.grantId !== 'pet-grant-' + audit.generated ||
          audit.grants[audit.generated - 1]?.nodeIds[0] !== extras?.nodeId) throw new Error('Unexpected pet image request')
      return { id: 'pet-result-' + audit.generated, kind, status: 'succeeded', assets: [{ type: 'image', url: '/image/2.png' }] }
    },
  } }),
  previewCache: { lookup: async (jobs: { url: string }[]) => jobs.map(job => ({ url: job.url })), info: async () => ({ retainOnDisable: true }) },
  conversations: {
    read: async () => ({ ok: true, conversations: (persistChat && JSON.parse(sessionStorage.getItem('pet-chat') || 'null')) || { v: 3, roles: {} } }),
    write: async (_id: string, value: object) => {
      if (persistChat) sessionStorage.setItem('pet-chat', JSON.stringify({ ...value, v: 3 }))
      return { ok: true }
    },
  },
  nativeCanvas: {
    skills: async () => [],
    models: async () => ({ installed: true, loggedIn: true, message: '', models: [{ id: 'local-test', name: '本机测试模型', isDefault: true }] }),
    onEvent: (_id: string, emit: (event: unknown) => void) => {
      audit.emit = emit
      audit.finish = (text = '本机助手已收到。') => emit({ type: 'result', result: { text } })
      return () => {}
    },
    start: async (request: Record<string, unknown>) => { audit.requests.push(request); return { sessionId: request.requestId } },
    steer: async (sessionId: string, _messageId: string, text: string) => { audit.steers.push({ sessionId, text }) },
    cancel: async () => { audit.cancelled++ },
  },
  roleProfiles: { migrateTextApis: async () => ({ ok: true }), canvasTextApi: async () => ({
    choices: [{ vendorKey: 'fixture', modelKey: 'hermes', label: '测试模型', available: true }],
    selected: null, effective: { vendorKey: 'fixture', modelKey: 'hermes' },
    reasoning: { selected: 'default', options: ['default'], state: 'available' },
  }) },
  agents: {
    seedSession: async () => ({ ok: true }),
    chatV2Start: async (request: Record<string, unknown>) => { audit.requests.push(request); return { sessionId: 'pet-mock' } },
    onChatV2Event: (_id: string, emit: (event: unknown) => void) => {
      audit.emit = emit
      audit.finish = (text = '已收到你的画面描述。') => {
        emit({ type: 'result', result: { text } })
        emit({ type: 'done', reason: 'finished' })
      }
      return () => {}
    },
    cancelChatV2: async () => { audit.cancelled++; return { ok: true } },
  },
} as unknown as DesktopBridge
setDesktopActiveProjectId(projectId)
useProjectCanvasStore.setState({ projectId, activeCanvasId: 'garden', canvases: [] })
useWorkbenchStore.setState({
  assistantWidth: 356, activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 90, y: 110 } } },
})
canvas.getState().restoreSnapshot({
  nodes: ['巷口相遇', '结伴回家'].map((title, index) => ({
    id: 'shot-' + index, kind: 'image', categoryId: 'shots', title, status: 'success',
    position: { x: 70 + index * 410, y: 125 + index * 65 }, size: { width: 280, height: 210 },
    meta: { imageAspectRatio: 4 / 3, previewHeight: 210, userResized: true },
    result: { id: 'image-' + index, type: 'image', url: '/image/' + index + '.png', createdAt: 1,
      ...(params.has('handoff') && { thumbnailUrl: '/thumbnail/' + index + '.png' }) },
  })),
  edges: [{ id: 'reference', source: 'shot-0', target: 'shot-1', mode: 'reference', order: 0 }],
  selectedNodeIds: [], groups: [],
})
if (persistChat) {
  const snapshot = canvas.getState().readDocumentSnapshot()
  useProjectCanvasStore.setState({ canvases: ['garden', 'station'].map((id, i) => ({
    id, name: '1-' + (i + 1), createdAt: i, updatedAt: i,
    snapshot: i ? { ...snapshot, nodes: [], edges: [], groups: [] } : snapshot,
  })) })
}
initConversationPersistence(() => projectId)
await loadProjectConversations(projectId)

function Workspace() {
  const collapsed = canvas(state => state.generationAiCollapsed)
  return <GenerationWorkspace aiLayout={collapsed ? 'overlay' : 'sidebar'}
    canvas={<GenerationCanvas />} aiSidebar={<CanvasAssistantEntry />} />
}

createRoot(document.getElementById('root')!).render(<MantineProvider theme={buildOxlycTheme()} forceColorScheme={theme}>
  <div className="workbench-shell" style={{ position: 'fixed', inset: 0, display: 'block' }}>
    {params.has('settings') ? <div style={{ maxWidth: 680 }}><CanvasPetSection /></div> : <Workspace />}
  </div>
</MantineProvider>)
