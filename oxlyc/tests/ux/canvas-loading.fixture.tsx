import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import GenerationCanvasEntry from '../../src/workbench/generationCanvas/loading/GenerationCanvasEntry'
import { beginCanvasProjectOpening, useCanvasOpeningStore } from '../../src/workbench/generationCanvas/loading/canvasOpeningStore'
import { observeCanvasReadiness } from '../../src/workbench/generationCanvas/loading/observeCanvasReadiness'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { switchProjectCanvas, useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'

window.oxlycDesktop = { workspace: {
  activateSceneFolder: async ({ name }) => ({ ok: true, name, relativePath: name }),
}, modelCatalog: {
  listVendors: () => [], listModels: () => [], listMappings: () => [],
  health: () => ({ ok: true, issues: [], byKind: [], counts: {} }),
}, projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) }, previewCache: {
  lookup: async (jobs: { url: string }[]) => jobs.map(job => ({ url: job.url })),
  info: async () => ({ retainOnDisable: true }),
} } as typeof window.oxlycDesktop
await i18n.changeLanguage('zh-CN')
let revision = 0
function load(kind = 'images', readingMs: number | null = 150) {
  const id = `loading-test-${++revision}`
  const finish = beginCanvasProjectOpening(id, useProjectCanvasStore.getState().projectId)
  useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: .7, offset: { x: 20, y: 80 } } } })
  const nodes = kind === 'empty' ? [] : Array.from({ length: 3 }, (_, i) => ({
    ...createGenerationNode({ id: `n${i}`, kind: kind === 'text' ? 'text' : 'image', x: i === 2 ? 12000 : 50 + i * 650, y: 80 }),
    categoryId: 'shots', title: `预览 ${i + 1}`, size: { width: 600, height: 350 },
    ...(kind === 'text' ? {} : { result: { type: 'image' as const, url: `/image/${kind}-${revision}-${i}.png`, createdAt: 1 }, status: 'success' as const }),
  }))
  canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
  const request = useCanvasOpeningStore.getState().request
  window.setTimeout(() => {
    if (useCanvasOpeningStore.getState().request !== request) return
    useProjectCanvasStore.setState({ projectId: id, activeCanvasId: 'main', canvases: [
      { id: 'main', name: '1-1', createdAt: 1, updatedAt: 1, snapshot: { nodes, edges: [], groups: [] } },
      { id: 'empty', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { nodes: [], edges: [], groups: [] } },
    ] })
  }, Math.min(60, (readingMs ?? 120) / 2))
  if (readingMs !== null) window.setTimeout(finish, readingMs)
  return finish
}
const finishInitialRead = load('images', new URLSearchParams(location.search).has('manual') ? null : 1200)
Object.assign(window, { loadingTest: { load, finishInitialRead, switchProjectCanvas, canvas, workbench: useWorkbenchStore, opening: useCanvasOpeningStore, observeCanvasReadiness, setCanvasPerformanceMode } })
createRoot(document.getElementById('root')!).render(<MantineProvider>
  <header data-fixture-toolbar style={{ position: 'fixed', inset: '0 0 auto 0', height: 48 }}>工具栏</header>
  <aside data-fixture-sidebar style={{ position: 'fixed', inset: '48px auto 0 0', width: 220 }}>项目导航</aside>
  <main data-fixture-canvas style={{ position: 'fixed', inset: '48px 0 0 220px' }}><GenerationCanvasEntry /></main>
</MantineProvider>)
