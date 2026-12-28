import { CanvasMultiSelectionBounds } from '../../src/workbench/generationCanvas/components/CanvasMultiSelectionBounds'
import { useDragToConnect } from '../../src/workbench/generationCanvas/components/useDragToConnect'
import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import i18n from '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import '../../src/media/canvasPerformanceEffects.css'
import BaseGenerationNode from '../../src/workbench/generationCanvas/nodes/BaseGenerationNode'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { useGenerationCanvasStore as canvas } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { preloadModelOptions, getCatalogHealth } from '../../src/config/modelCatalogCache'
import { setCanvasPerformanceMode } from '../../src/media/canvasPerformanceStore'
import type { DesktopBridge } from '../../src/desktop/bridge'
import { useCanvasPointerInteractions } from '../../src/workbench/generationCanvas/components/useCanvasPointerInteractions'
import { useCanvasLiveViewport } from '../../src/workbench/generationCanvas/components/useCanvasLiveViewport'
import { setDesktopActiveProjectId } from '../../src/desktop/activeProject'
import { useProjectCanvasStore } from '../../src/workbench/project/projectCanvasStore'

const parameters = [
  { key: 'aspect_ratio', label: '比例', type: 'select', defaultValue: '16:9', options: ['auto', '1:1', '9:16', '21:9', '16:9', '4:3'].map(value => ({ value, label: value })) },
  { key: 'resolution', label: '分辨率', type: 'select', defaultValue: '720p', options: ['720p', '1080p', '4K'].map(value => ({ value, label: value })) },
  { key: 'duration', label: '时长', type: 'select', defaultValue: 6, options: [3, 4, 5, 6, 7, 8, 9, 10].map(value => ({ value, label: `${value}s` })) },
  { key: 'seed', label: '种子', type: 'number', defaultValue: 42 },
]
const models = [...['image', 'video'].flatMap(kind => [0, 1].map(index => ({ modelKey: `fixture-${kind}-${index}`, vendorKey: 'fixture', kind, enabled: true,
  labelZh: index ? '测试模型 B' : '测试模型 A / 长名称', meta: { parameters: kind === 'video' ? parameters : parameters.filter(item => item.key !== 'duration') } }))),
  { modelKey: 'fixture-seedance', vendorKey: 'fixture', kind: 'video', enabled: true, labelZh: 'LibTV · Seedance 2.5', meta: { archetypeId: 'libtv-seedance-25' } },
  { modelKey: 'fixture-zimage', vendorKey: 'fixture', kind: 'image', enabled: true, labelZh: 'Z-image Turbo', meta: { archetypeId: 'libtv-z-image' } },
  { modelKey: 'fixture-image-pro', vendorKey: 'fixture', kind: 'image', enabled: true, labelZh: 'General Image Pro', meta: { archetypeId: 'libtv-general-image-pro' } },
]
const audit = { generationRequests: 0 }
const noop = () => {}
window.oxlycDesktop = {
  modelCatalog: { listVendors: async () => [{ key: 'fixture', name: 'Fixture', enabled: true, authType: 'none' }], listModels: async ({kind}: {kind: string}) => models.filter(model => model.kind === kind), health: async () => ({ ok: true, issues: [], byKind: [], counts: {} }) },
  projects: { list: async () => [] }, assets: { list: async () => ({ items: [] }) },
  previewCache: {
    lookup: async (jobs: unknown[]) => jobs.map(() => ({ url: '/thumbnail/result.png' })),
    info: async () => ({ retainOnDisable: true }),
  },
} as unknown as DesktopBridge
await i18n.changeLanguage('zh-CN')
await Promise.all([preloadModelOptions('image'), preloadModelOptions('video'), getCatalogHealth()])

function load(count = 2, projectId?: string) {
  if (projectId) {
    setDesktopActiveProjectId(projectId)
    useProjectCanvasStore.setState({ projectId })
  }
  const nodes = Array.from({ length: count }, (_, index) => {
    const kind = index % 2 ? 'image' : 'video'
    return { ...createGenerationNode({ id: `node-${index}`, kind, x: index % 2 * 680 + 140, y: Math.floor(index / 2) * 850 + 155 }),
      title: index ? '雨后街角' : '日落海岸', categoryId: 'shots', size: { width: 600, height: 280 },
      meta: { modelKey: `fixture-${kind}-0`, modelLabel: '测试模型 A / 长名称', modelVendor: 'fixture', vendor: 'fixture', aspect_ratio: '16:9', resolution: '720p', duration: 6 },
    }
  })
  canvas.getState().restoreSnapshot({ nodes, edges: [], groups: [], selectedNodeIds: [] })
}
load()
function portrait() {
  const node = canvas.getState().nodes.find(item => item.id === 'node-0')!
  canvas.getState().updateNode(node.id, { position: { x: 140, y: 100 }, size: { width: 320, height: 568 }, prompt: '落日将海面染成金色。人物沿海岸缓缓前行，衣角随风摆动。\n'.repeat(24),
    meta: { ...node.meta, modelKey: 'fixture-seedance', modelLabel: 'LibTV · Seedance 2.5', archetype: { id: 'libtv-seedance-25', modeId: 'multimodal' }, ratio: '9:16', aspect_ratio: '9:16', aspect_ratio_user_set: true, resolution: '720p', duration: 5,
      referenceImageUrls: ['/image/ref-1.png', '/image/ref-2.png'], referenceVideoUrls: ['/video/ref.mp4'], referenceAudioUrls: ['/audio/ref.mp3'],
    } })
  canvas.getState().selectNode(node.id)
}
const preview = new URLSearchParams(location.search).has('preview')
if (preview) {
  portrait()
  document.documentElement.dataset.mantineColorScheme = 'dark'
}
Object.assign(window, { inlineTest: { canvas, load, audit,
  portrait,
  imageReferences: (single = false) => {
    load(4, 'fixture-project')
    const store = canvas.getState()
    store.updateNode('node-1', { position: { x: 200, y: 120 }, meta: { modelKey: single ? 'fixture-zimage' : 'fixture-image-pro', modelVendor: 'fixture', vendor: 'fixture', archetype: { id: single ? 'libtv-z-image' : 'libtv-general-image-pro', modeId: 't2i' } } })
    for (const index of [0, 2, 3]) store.updateNode(`node-${index}`, { kind: 'image', title: `参考素材 ${index}`, position: { x: 1800, y: index * 700 }, result: { id: `reference-${index}`, type: 'image', url: `/image/reference-${index}.png`, createdAt: index + 1 }, status: 'success' })
    store.selectNode('node-1')
  },
  result: (id: string) => canvas.getState().updateNode(id, { result: { id: `result-${id}`, type: 'image', url: '/image/result.png', createdAt: 1 }, status: 'success' }),
  performance: async (enabled: boolean) => { await setCanvasPerformanceMode(enabled); document.documentElement.dataset.canvasPerformance = String(enabled) },
} })
function App() {
  const nodes = canvas(state => state.nodes)
  const selected = canvas(state => state.selectedNodeIds)
  const pendingConnectionSourceId = canvas(state => state.pendingConnectionSourceId)
  const pendingConnectionSourceSide = canvas(state => state.pendingConnectionSourceSide)
  const cancelConnection = canvas(state => state.cancelConnection)
  const [dark, setDark] = React.useState(preview)
  const [performanceMode, setPerformance] = React.useState(false)
  const { viewport, setViewport, stageRef, canvasLayerRef, offsetRef, zoomRef } = useCanvasLiveViewport({ zoom: 1, offset: { x: 0, y: 0 } })
  const gestures = useCanvasPointerInteractions({ readOnly: false, stageRef, offsetRef, zoomRef, setViewport, setContextNodeMenu: noop, setActiveEdge: noop, activeEdgeId: null,
    activeCategoryId: 'shots', clearSelection: canvas.getState().clearSelection, selectNodesInRect: canvas.getState().selectNodesInRect })
  useDragToConnect({ readOnly: false, pendingConnectionSourceId, pendingConnectionSourceSide, stageRef, offsetRef, zoomRef, cancelConnection })
  const selectedNodes = nodes.filter(node => selected.includes(node.id))
  const bounds = selectedNodes.length > 1 ? {
    minX: Math.min(...selectedNodes.map(node => node.position.x)), minY: Math.min(...selectedNodes.map(node => node.position.y)),
    width: Math.max(...selectedNodes.map(node => node.position.x + (node.size?.width || 600))) - Math.min(...selectedNodes.map(node => node.position.x)),
    height: Math.max(...selectedNodes.map(node => node.position.y + (node.size?.height || 280))) - Math.min(...selectedNodes.map(node => node.position.y)),
  } : null
  React.useEffect(() => {
    Object.assign((window as unknown as { inlineTest: object }).inlineTest, { zoom: (zoom: number, offset = { x: 0, y: 0 }) => gestures.setViewportTransform(zoom, offset) })
  }, [gestures.setViewportTransform])
  const reset = () => { load(); gestures.setViewportTransform(1, { x: 0, y: 0 }) }
  return <MantineProvider>
    <div style={{ position: 'fixed', top: 14, left: 20, right: 20, zIndex: 30, display: 'flex', alignItems: 'center', gap: 18, padding: '12px 16px', background: 'var(--oxlyc-paper)', border: '1px solid var(--oxlyc-line)', borderRadius: 12, color: 'var(--oxlyc-ink)', fontSize: 13 }}>
      <strong style={{ marginRight: 'auto' }}>节点排版 · 本地试验<span style={{ marginLeft: 12, fontWeight: 400, color: 'var(--oxlyc-ink-40)' }}>体验布局与交互</span></strong>
      <button onClick={reset}>横屏</button>
      <button onClick={() => { reset(); portrait() }}>竖屏</button>
      <button onClick={() => canvas.getState().updateNode(selected[0] || 'node-0', { prompt: '落日下的海岸，人物沿着潮汐留下的痕迹缓缓前行。\n'.repeat(48) })}>长文本</button>
      <button onClick={() => canvas.getState().updateNode(selected[0] || 'node-0', { prompt: '' })}>清空文本</button>
      <button onClick={() => canvas.getState().selectNode('')}>取消选择</button>
      <button onClick={() => { setDark(!dark); document.documentElement.dataset.mantineColorScheme = dark ? 'light' : 'dark' }}>{dark ? '浅色' : '深色'}</button>
      <button onClick={() => { setPerformance(!performanceMode); void setCanvasPerformanceMode(!performanceMode); document.documentElement.dataset.canvasPerformance = String(!performanceMode) }}>性能模式{performanceMode ? ' · 开' : ' · 关'}</button>
    </div>
    <div ref={stageRef} className="workbench-generation__canvas generation-canvas-v2__stage group/canvas" data-fixture-viewport={JSON.stringify(viewport)}
      style={{ position: 'fixed', inset: 0, overflow: 'hidden', background: 'radial-gradient(var(--oxlyc-ink-10) 1px, transparent 1px) 0 0 / 22px 22px, var(--oxlyc-bg)' }}
      onPointerDownCapture={gestures.onPointerDownCapture} onPointerDown={gestures.onPointerDown} onPointerMove={gestures.onPointerMove}
      onPointerUp={gestures.onPointerUp} onPointerCancel={gestures.onPointerCancel}>
      <div ref={canvasLayerRef} style={{ transform: `translate(${viewport.offset.x}px, ${viewport.offset.y}px) scale(${viewport.zoom})`, transformOrigin: '0 0' }}>
        <CanvasMultiSelectionBounds bounds={bounds} selectedNodeIds={selected} padding={18} disabled={false} onPointerDown={event => event.stopPropagation()} />
        {nodes.map(node => <BaseGenerationNode key={node.id} node={node} selected={selected.includes(node.id)} />)}
      </div>
    </div>
  </MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
