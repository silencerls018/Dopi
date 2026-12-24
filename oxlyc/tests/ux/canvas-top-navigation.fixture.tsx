import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/styles/canvasAssistant.css'
import { OxlycAILabel } from '../../src/design/identity'
import { WorkbenchButton } from '../../src/design/workbenchActions'
import { WorkbenchProjectHeading } from '../../src/ui/app-shell/WorkbenchProjectHeading'
import GenerationWorkspace from '../../src/workbench/generation/GenerationWorkspace'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore as workbench } from '../../src/workbench/workbenchStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import type { DesktopBridge } from '../../src/desktop/bridge'

const audit = { generationRequests: 0 }
window.oxlycDesktop = {
  modelCatalog: { listVendors: () => [], listModels: () => [], listMappings: () => [], health: () => ({ ok: true, issues: [], byKind: [], counts: {} }),
    createTask: async () => { audit.generationRequests++; throw new Error('Generation is disabled in this fixture') } },
  projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) }, workspace: {},
  previewCache: { lookup: async (jobs: { url: string }[]) => jobs.map(job => ({ url: job.url })), info: async () => ({ retainOnDisable: true }) },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
const theme = new URLSearchParams(location.search).get('theme') === 'light' ? 'light' : 'dark'
document.documentElement.dataset.theme = theme
document.documentElement.setAttribute('data-mantine-color-scheme', theme)
localStorage.setItem('oxlyc-color-scheme', theme)
workbench.setState({ activeCategoryId: 'shots', assistantWidth: 340 })
canvas.getState().restoreSnapshot({ nodes: [], edges: [], groups: [], selectedNodeIds: [] })
useProjectCanvasStore.setState({ projectId: 'navigation-fixture', activeCanvasId: 'main', canvases: [
  { id: 'main', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: canvas.getState().readDocumentSnapshot() },
] })
Object.assign(window, { navigationTest: { workbench, audit, project: useProjectCanvasStore } })

function App() {
  const [collapsed, setCollapsed] = React.useState(false)
  // The layout uses the real canvas, dock, resize handle and capsule identity. No live agent is started.
  const sidebar = collapsed ? <aside className="generation-canvas-v2-assistant" data-collapsed="true">
    <WorkbenchButton className="generation-canvas-v2-assistant__launcher" onClick={() => setCollapsed(false)} aria-label="展开画布助手">
      <OxlycAILabel markSize={18} wordSize={13} suffix="AI" suffixVariant="dot" />
    </WorkbenchButton>
  </aside> : <aside className="canvas-assistant">
    <header className="canvas-assistant__header"><strong>画布助手</strong><button onClick={() => setCollapsed(true)}>收起画布助手</button></header>
    <div className="canvas-assistant__messages"><p>在这里讨论和调整当前画布。</p></div>
    <div className="canvas-assistant__composer"><div className="canvas-assistant__composer-surface"><textarea placeholder="告诉助手你想调整什么…" /></div></div>
  </aside>
  return <MantineProvider forceColorScheme={theme}><div className="workbench-shell" style={{ position: 'fixed', inset: 0, display: 'grid',
    gridTemplate: '36px minmax(0,1fr) / minmax(0,1fr)' }}>
    <header className="workbench-windowbar" style={{ display: 'flex', alignItems: 'center' }}>
      <WorkbenchProjectHeading projectId="navigation-fixture" projectName="导航验收" canvasActive />
    </header>
    <GenerationWorkspace canvas={<GenerationCanvas />} aiSidebar={sidebar} aiLayout={collapsed ? 'overlay' : 'sidebar'} />
  </div></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
