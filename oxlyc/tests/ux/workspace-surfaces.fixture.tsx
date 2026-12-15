import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@fontsource-variable/inter/wght.css'
import '@fontsource-variable/fraunces/wght.css'
import '@mantine/core/styles/UnstyledButton.css'
import '@mantine/core/styles/CloseButton.css'
import '@mantine/core/styles/Notification.css'
import '@mantine/notifications/styles.css'
import i18n from '../../src/i18n'
import { buildOxlycTheme } from '../../src/design'
import ProjectLibraryPage from '../../src/workbench/library/ProjectLibraryPage'
import { PromptLibraryContent } from '../../src/workbench/promptLibrary/PromptLibraryPanel'
import AssetBrowserPanel from '../../src/workbench/assets/AssetBrowserPanel'
import { AssetBrowserDialog } from '../../src/workbench/assets/AssetBrowserDialog'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import type { DesktopBridge } from '../../src/desktop/bridge'

const params = new URLSearchParams(location.search)
const view = params.get('view') || 'compare'
const titles = ['竹林 · 雨后晨光', '镜中的另一面', '角色设定 · 女主角', '古城夜景', '示例短片与一个足够长的中文项目名称用于检查省略显示', '环境与光线']
// Local fixture illustrations, never requests user files or model services.
const cover = (index: number) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400" viewBox="0 0 640 400"><defs><linearGradient id="a" x2="1" y2="1"><stop stop-color="${['#233c42','#42394e','#4d423c'][index % 3]}"/><stop offset="1" stop-color="#101b28"/></linearGradient></defs><path fill="url(#a)" d="M0 0h640v400H0z"/><circle cx="440" cy="110" r="65" fill="#dcd5c3" opacity=".6"/><path d="M0 330 150 110 290 295 380 180 640 370V400H0" fill="#17272f"/><path d="M0 370 180 270 320 350 530 220 640 305V400H0" fill="#32484b"/></svg>`)}`
const audit = { opened: '', selected: 0, writes: 0 }
Object.assign(window, { surfaceAudit: audit })
window.oxlycDesktop = {
  assets: { list: async () => ({ items: [], cursor: null }), onUpdated: () => () => {} },
  projects: { list: () => [], listAsync: async () => [] },
  workspace: {
    openArchive: async () => { audit.writes++; return null },
    exportArchive: async () => { audit.writes++; return null },
  },
  promptLibrary: { userList: async () => ({ ok: true, prompts: titles.map((title, index) => ({ id: String(index), title, prompt: '清晨的竹林，微风吹过枝叶，平视镜头缓慢推进。', promptType: index % 2 ? 'video' : 'image', mediaUrl: index === 3 ? '' : cover(index), mediaType: 'image', origin: 'user' })) }) },
  previewCache: { lookup: async (requests: { url: string }[]) => requests.map((_, index) => ({ url: cover(index) })) },
} as unknown as DesktopBridge
useProjectCanvasStore.setState({ projectId: 'fixture', activeCanvasId: 'one', canvases: [] })
useGenerationCanvasStore.setState({ nodes: titles.map((title, index) => ({ id: `node-${index}`, title, kind: 'image', result: { id: `result-${index}`, type: index % 2 ? 'video' : 'image', createdAt: 1_700_000_000_000 - index, url: `oxlyc-local://asset/fixture/${index}.png` } })) as GenerationCanvasNode[] })
void i18n.changeLanguage('zh-CN')
const projects = titles.map((name, index) => ({ id: `project-${index}`, name, source: index % 2 ? 'folder' as const : 'native' as const, createdAt: 1_700_000_000_000, updatedAt: Date.now() - index * 100000, ...(index % 2 ? { thumbnail: cover(index) } : {}) }))
function Library() {
  return <ProjectLibraryPage
    embedded={view === 'compare'} projects={projects} onOpenProject={id => { audit.opened = id }}
    onNewProject={() => { audit.writes++ }} onDeleteProject={() => { audit.writes++ }}
    onOpenFolder={() => { audit.writes++ }}
    onOpenArchive={view === 'project' ? id => { audit.opened = id } : undefined}
    beforeExport={view === 'project' ? async () => { audit.writes++ } : undefined}
  />
}
function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return <section style={{ minWidth: 0, minHeight: 0, height: '100%', display: 'flex', flexDirection: 'column', borderRight: '1px solid var(--oxlyc-line)' }}><header className="studio-panel-header flex items-center">{title}</header>{children}</section>
}
function App() {
  const [dialog, setDialog] = React.useState(view === 'dialog')
  const prompt = <PromptLibraryContent active projectId="fixture" compact showHeader={false} />
  const assets = <AssetBrowserPanel projectId="fixture" />
  return <MantineProvider theme={buildOxlycTheme()} forceColorScheme={params.get('theme') === 'dark' ? 'dark' : 'light'}>
    <div className="workbench-shell" style={{ height: '100dvh', color: 'var(--oxlyc-ink)', display: 'grid', gridTemplateColumns: view === 'compare' ? '1.25fr 1fr 1fr' : '1fr' }}>
      {view === 'project' ? <Library /> : view === 'prompt' ? <Panel title="提示词">{prompt}</Panel> : view === 'asset' ? <Panel title="素材库">{assets}</Panel> : view === 'dialog' ? <button onClick={() => setDialog(true)}>打开素材库</button> : <><Library /><Panel title="提示词">{prompt}</Panel><Panel title="素材库">{assets}</Panel></>}
    </div>
    {dialog && <AssetBrowserDialog projectId="fixture" layer="app" onClose={() => setDialog(false)} onConfirm={items => { audit.selected = items.length }} />}
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
