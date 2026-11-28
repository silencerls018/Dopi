import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import { buildOxlycTheme } from '../../src/design'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '../../src/styles/globals.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/design/surfaces.css'
import i18n from '../../src/i18n'
import CanvasAssistantEntry from '../../src/workbench/generationCanvas/components/CanvasAssistantEntry'
import GenerationWorkspace from '../../src/workbench/generation/GenerationWorkspace'
import { AgentWorkBanner } from '../../src/workbench/kanban/AgentWorkBanner'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { initConversationPersistence, loadProjectConversations } from '../../src/workbench/ai/conversationPersistence'
import type { DesktopBridge } from '../../src/desktop/bridge'

const theme = new URLSearchParams(location.search).get('theme') || 'light'
document.documentElement.dataset.theme = theme
document.documentElement.setAttribute('data-mantine-color-scheme', theme)
const legacy = { activeId: 'legacy-chat', threads: [{ id: 'legacy-chat', title: '旧导演画布聊天', createdAt: 100, updatedAt: 100, messages: [{ id: 'legacy-msg', role: 'user', content: '原来的台词，标点和换行\n都保留。' }] }] }
const audit = { writes: [] as unknown[], requests: [] as Record<string, unknown>[], cancelled: 0, finish: () => {} }
window.oxlycDesktop = {
  conversations: { read: async () => ({ ok: true, conversations: { v: 3, roles: { director: { generation: legacy, creation: { activeId: null, threads: [] } } } } }), write: async (_id: string, value: unknown) => { audit.writes.push(value); return { ok: true } } },
  nativeCanvas: { skills: async () => [] },
  roleProfiles: { migrateTextApis: async () => ({ ok: true }), canvasTextApi: async () => ({
    choices: [{ vendorKey: 'fixture', modelKey: 'hermes', label: '测试模型', available: true }],
    selected: null, effective: { vendorKey: 'fixture', modelKey: 'hermes' },
    reasoning: { selected: 'default', options: ['default'], state: 'available' },
  }) },
  agents: { seedSession: async () => ({ ok: true }),
    chatV2Start: async (payload: Record<string, unknown>) => { audit.requests.push(payload); return { sessionId: 'fixture-' + audit.requests.length } },
    onChatV2Event: (_id: string, emit: (event: unknown) => void) => { audit.finish = () => { emit({ type: 'content-delta', delta: '已完成画布操作。' }); emit({ type: 'result', result: { text: '已完成画布操作。' } }); emit({ type: 'done', reason: 'finished' }) }; return () => {} },
    cancelChatV2: async () => { audit.cancelled++; return { ok: true } },
  },
} as unknown as DesktopBridge
setDesktopActiveProjectId('fixture')
useProjectCanvasStore.setState({ projectId: 'fixture', activeCanvasId: 'canvas-one', canvases: [] })
useGenerationCanvasStore.setState({ generationAiCollapsed: false, generationAiMode: 'refine', nodes: [], edges: [], groups: [] })
useWorkbenchStore.setState({ assistantWidth: 340 })
Object.assign(window, { canvasAssistantAudit: audit, canvasAssistantFixture: {
  resize: (width: number) => useWorkbenchStore.setState({ assistantWidth: width }),
  switchCanvas: (canvasId: string) => useProjectCanvasStore.setState({ activeCanvasId: canvasId }),
} })
initConversationPersistence(() => 'fixture')
void i18n.changeLanguage('zh-CN')
void loadProjectConversations('fixture').then(() => {
  function App() {
    const collapsed = useGenerationCanvasStore(state => state.generationAiCollapsed)
    return <MantineProvider theme={buildOxlycTheme()} forceColorScheme={theme === 'dark' ? 'dark' : 'light'}><div className="workbench-shell" style={{ height: '100dvh', display: 'flex', flexDirection: 'column' }}>
      <AgentWorkBanner />
      <div style={{ flex: 1, minHeight: 0 }}><GenerationWorkspace aiLayout={collapsed ? 'overlay' : 'sidebar'} canvas={<div className="studio-grid" style={{ height: '100%' }}>画布</div>} aiSidebar={<CanvasAssistantEntry defaultCollapsed={false} />} /></div>
    </div></MantineProvider>
  }
  createRoot(document.getElementById('root')!).render(<App />)
})
