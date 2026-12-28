import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/workbench.css'
import '../../src/workbench/creation/creation-background.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/workbench/generationCanvas/styles/cosmicGroups.css'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore as workbench } from '../../src/workbench/workbenchStore'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import type { DesktopBridge } from '../../src/desktop/bridge'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'

const audit = { generationRequests: 0 }
const withVideoModel = new URLSearchParams(location.search).has('videoModel')
window.oxlycDesktop = {
  modelCatalog: {
    listVendors: () => withVideoModel ? [{ key: 'fixture', name: 'Fixture', enabled: true, authType: 'none' }] : [],
    listModels: ({ kind }: { kind: string }) => withVideoModel && kind === 'video'
      ? [{ modelKey: 'agnes-video', vendorKey: 'fixture', labelZh: '测试视频', kind, enabled: true }] : [],
    listMappings: () => [], health: () => ({ ok: true, issues: [], byKind: [], counts: {} }),
    createTask: async () => { audit.generationRequests++; throw new Error('Generation is disabled in this fixture') } },
  projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) },
  previewCache: { lookup: async (jobs: { url: string }[]) => jobs.map(job => ({ url: job.url })), info: async () => ({ retainOnDisable: true }) },
} as unknown as DesktopBridge
const params = new URLSearchParams(location.search)
const scheme = params.get('scheme') === 'light' ? 'light' : 'dark'
if (params.has('scheme')) document.documentElement.dataset.theme = scheme
await i18n.changeLanguage(params.get('language') === 'en' ? 'en' : 'zh-CN')
const zoom = Number(new URLSearchParams(location.search).get('zoom') || 1)
workbench.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom, offset: { x: 100, y: 120 } } } })
useProjectCanvasStore.setState({ projectId: 'interaction-fixture', activeCanvasId: 'main' })
function load() {
  const nodes: GenerationCanvasNode[] = [0, 1].map(i => ({ id: `node-${i}`, kind: 'image', categoryId: 'shots', title: `图片 ${i + 1}`,
    position: { x: 120 + i * 650, y: 100 }, size: { width: 300, height: 180 }, prompt: '清晨的竹林，轻柔的光线。',
    meta: { imageAspectRatio: 5 / 3, previewHeight: 180, userResized: true }, status: 'success',
    result: { id: `result-${i}`, type: 'image', url: `/image/${i}.png`, createdAt: 1 } }))
  canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
  canvas.getState().selectNode('node-0')
}
load()
Object.assign(window, { interactionTest: { canvas, workbench, load, audit, setCanvasPerformanceMode } })
createRoot(document.getElementById('root')!).render(<MantineProvider forceColorScheme={scheme}>
  <div className="workbench-shell" style={{ position: 'fixed', inset: 0, display: 'block' }}><GenerationCanvas /></div>
</MantineProvider>)
