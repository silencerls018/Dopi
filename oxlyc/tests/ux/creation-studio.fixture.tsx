import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import i18n from '../../src/i18n'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import CreationWorkspace from '../../src/workbench/creation/CreationWorkspace'
import { useWorkbenchStore as studio } from '../../src/workbench/workbenchStore'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore as project, hydrateProjectCanvases, serializeProjectCanvases } from '../../src/workbench/project/projectCanvasStore'
import { useNodeVisualTagMenu } from '../../src/workbench/generationCanvas/nodes/NodeVisualTagMenu'
import { createDefaultWorkbenchProjectPayload } from '../../src/workbench/project/projectRecordSchema'
import { normalizePayload } from '../../src/workbench/project/projectNormalize'

const params = new URLSearchParams(location.search)
await i18n.changeLanguage(params.get('lang') || 'zh-CN')
const dark = params.get('theme') !== 'light'
const projectId = 'creation-example'
setDesktopActiveProjectId(projectId)
const base = createDefaultWorkbenchProjectPayload()
const defaults = { ...base, generationCanvases: ['1-1','1-2','1-3'].map(id => ({
  id, name: id, createdAt: 1, updatedAt: 1, snapshot: base.generationCanvas,
})) }
Object.assign(window, { oxlycDesktop: {
  script: { import: async () => ({ ok: true, text: '1-1 夜 外 港口\n灯光闪烁。', fileName: '港口.txt' }) },
  dramaAssets: { read: async () => ({ revision: 0, document: null }) },
}})
function load() {
  const payload = normalizePayload(JSON.parse(sessionStorage.getItem('creationFixture') || 'null') || defaults)
  studio.getState().setWorkbenchDocument(payload.workbenchDocument)
  canvas.getState().restoreSnapshot(hydrateProjectCanvases(projectId, payload))
  studio.getState().setWorkspaceMode('creation')
  studio.getState().setCreationAiCollapsed(!params.has('assistant'))
}
load()
Object.assign(window, { creationFixture: { studio, canvas, project, save: () => {
  sessionStorage.setItem('creationFixture', JSON.stringify({ ...base, ...serializeProjectCanvases(), workbenchDocument: studio.getState().workbenchDocument }))
} } })
function NodeMenu() {
  const nodeId = canvas(s => s.selectedNodeIds[0])
  const menu = useNodeVisualTagMenu({ nodeId })
  return <><button type="button" onContextMenu={menu.onContextMenu} data-target-node>{nodeId}</button>{menu.menu}</>
}
function App() {
  const generation = studio(s => s.workspaceMode === 'generation')
  return <MantineProvider forceColorScheme={dark ? 'dark' : 'light'}>
    <main className="workbench-shell" data-creation-background="starfield" style={{ width:'100%', height:'100vh', background:'var(--oxlyc-bg)' }}>
      <div style={{height:'100%'}} hidden={generation}><CreationWorkspace/></div>
      {generation && <NodeMenu/>}
    </main>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
