import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'

window.oxlycDesktop = { modelCatalog: {
  listVendors: () => [], listModels: () => [], listMappings: () => [],
  health: () => ({ ok: true, issues: [], byKind: [], counts: {
    vendors: 0, enabledVendors: 0, models: 0, enabledModels: 0, mappings: 0, enabledMappings: 0, enabledApiKeys: 0,
  } }),
}, previewCache: {
  lookup: async (jobs: { url: string }[]) => jobs.map(job => ({ url: job.url })),
  info: async () => ({ retainOnDisable: true }),
} } as typeof window.oxlycDesktop

useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 20, y: 20 } } } })
useProjectCanvasStore.setState({ projectId: 'minimap-test', activeCanvasId: 'main' })
useGenerationCanvasStore.getState().restoreSnapshot({
  nodes: Array.from({ length: 6 }, (_, i) => ({
    ...createGenerationNode({ id: `n${i}`, kind: 'text', x: (i % 3) * 650, y: Math.floor(i / 3) * 700 }),
    categoryId: 'shots',
  })), edges: [], groups: [], selectedNodeIds: [],
})
Object.assign(window, { minimapTest: { canvas: useGenerationCanvasStore, setCanvasPerformanceMode } })
createRoot(document.getElementById('root')!).render(
  <MantineProvider><div style={{ width: '100vw', height: '100vh' }}><GenerationCanvas /></div></MantineProvider>,
)
