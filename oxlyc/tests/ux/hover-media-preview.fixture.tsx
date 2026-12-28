import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import GenerationCanvas from '../../src/workbench/generationCanvas/components/GenerationCanvas'
import AssetBrowserPanel from '../../src/workbench/assets/AssetBrowserPanel'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'
import { useWorkbenchStore } from '../../src/workbench/workbenchStore'
import type { GenerationCanvasNode } from '../../src/workbench/generationCanvas/model/generationCanvasTypes'
import i18n from '../../src/i18n'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'

void i18n.changeLanguage('zh')
const media = new URLSearchParams(location.search).get('media')!
const nodes: GenerationCanvasNode[] = ['image', 'video'].map((type, index) => ({
  id: type, kind: 'asset', title: `Hover ${type}`, categoryId: 'shots',
  position: { x: 100 + index * 380, y: 130 }, size: { width: 320, height: 200 }, status: 'success',
  meta: { imageWidth: 320, imageHeight: 200, imageAspectRatio: 1.6, previewHeight: 200 },
  result: { id: `${type}-result`, type: type as 'image' | 'video', url: `${media}/media.${type === 'image' ? 'png' : 'mp4'}`, createdAt: 1 },
}))
useGenerationCanvasStore.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
useWorkbenchStore.setState({ activeCategoryId: 'shots', categoryViewports: { shots: { zoom: 0.8, offset: { x: 0, y: 0 } } } })
const snapshot = { nodes: [], edges: [], groups: [], selectedNodeIds: [] }
useProjectCanvasStore.setState({ projectId: 'hover-test', activeCanvasId: 'current', canvases: [
  { id: 'current', name: '1-1', createdAt: 1, updatedAt: 1, snapshot },
  { id: 'other', name: '1-2', createdAt: 1, updatedAt: 1, snapshot: { ...snapshot, nodes: [{ ...nodes[0], title: 'Other image', result: { ...nodes[0].result!, url: `${media}/other.png` } }] } },
] })
Object.assign(window, { hoverTest: { store: useGenerationCanvasStore, canvases: useProjectCanvasStore } })
function AssetPanelFixture(): React.JSX.Element {
  const [active, setActive] = React.useState(true)
  React.useEffect(() => {
    const changeActive = (event: Event) => setActive((event as CustomEvent<boolean>).detail)
    window.addEventListener('hover-test-sidebar-active', changeActive)
    return () => window.removeEventListener('hover-test-sidebar-active', changeActive)
  }, [])
  return <div style={{ display: active ? 'flex' : 'none', flex: 1 }}>
    <AssetBrowserPanel projectId="hover-test" active={active} />
  </div>
}
createRoot(document.getElementById('root')!).render(
  <React.StrictMode><MantineProvider>
    <div style={{ display: 'flex', height: '100vh' }}>
      <aside style={{ display: 'flex', width: 360, flexShrink: 0 }}><AssetPanelFixture /></aside>
      <div className="workbench-generation" style={{ flex: 1, minWidth: 0 }}>
        <div className="workbench-generation__canvas" style={{ height: '100%' }}><GenerationCanvas /></div>
      </div>
    </div>
  </MantineProvider></React.StrictMode>,
)
