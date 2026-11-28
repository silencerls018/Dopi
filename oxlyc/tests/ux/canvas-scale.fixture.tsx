import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import AssetBrowserPanel from '../../src/workbench/assets/AssetBrowserPanel'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import '../../src/media/canvasPerformanceEffects.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'

const mediaBase = new URLSearchParams(location.search).get('media')!
window.oxlycDesktop = { previewCache: {
  lookup: async (jobs: { url: string }[]) => jobs.map((job) => ({ url: `${mediaBase}/${encodeURIComponent(job.url)}.png`, durationSeconds: 3 })),
  info: async () => ({ retainOnDisable: true }),
} } as typeof window.oxlycDesktop
useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 1, offset: { x: 20, y: 20 } } } })
useProjectCanvasStore.setState({ projectId: 'stress', activeCanvasId: 'main' })
function load(count: number) {
  const nodes = Array.from({ length: count }, (_, index) => {
    const type = (['image', 'video', 'audio'] as const)[index % 3]
    return { ...createGenerationNode({ id: `scale-${index}`, kind: type === 'audio' ? 'audio' : 'asset',
      x: (index % 100) * 500, y: Math.floor(index / 100) * 350 }),
      title: `${type}-${index}`, categoryId: 'shots', status: 'success' as const,
      meta: { durationSec: 3, videoDuration: 3, imageWidth: 1024, imageHeight: 576 },
      result: { id: `result-${index}`, type, url: `oxlyc-local://asset/stress/${index}.${type === 'image' ? 'png' : type === 'video' ? 'mp4' : 'wav'}`, createdAt: index + 1 },
    }
  })
  const edges = nodes.slice(1).map((node, index) => ({ id: `edge-${index}`, source: nodes[index].id, target: node.id, order: 0 }))
  useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
}
load(1000)
void setCanvasPerformanceMode(true)
document.documentElement.setAttribute('data-canvas-performance', 'true')
Object.assign(window, { scaleTest: { load, canvas: useGenerationCanvasStore, workbench: useWorkbenchStore,
  setPerformanceMode: setCanvasPerformanceMode,
  reset: async () => { await setCanvasPerformanceMode(false); await setCanvasPerformanceMode(true) } } })
function App() {
  const [show, setShow] = React.useState(true)
  return <MantineProvider><div style={{ width: '100vw', height: '100vh', display: 'flex' }}>
    <aside style={{ width: 310, height: '100%', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
      <button onClick={() => setShow(!show)}>Toggle assets</button>
      <div style={{ display: show ? 'flex' : 'none', flex: 1, minHeight: 0, flexDirection: 'column' }}>
        <AssetBrowserPanel projectId="stress" active={show} />
      </div>
    </aside>
    <div style={{ flex: 1, minWidth: 0, height: '100%' }}><GenerationCanvas /></div>
  </div></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
