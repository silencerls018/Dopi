import React from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasMinimap } from '../../src/workbench/generationCanvas/components/CanvasMinimap'
import { useCanvasViewport } from '../../src/workbench/generationCanvas/components/useCanvasViewport'
import { useGenerationCanvasStore } from '../../src/workbench/generationCanvas/store/generationCanvasStore'
import { createGenerationNode } from '../../src/workbench/generationCanvas/model/graphOps'
import { setCanvasPerformanceMode, useCanvasPerformanceStore } from '../../src/media/canvasPerformanceStore'
import { useAssetPool } from '../../src/workbench/assets/useAssetPool'

window.oxlycDesktop = { previewCache: {
  lookup: async (jobs: { url: string }[]) => jobs.map((job) => ({ url: job.url })),
  info: async () => ({ retainOnDisable: true }),
} } as typeof window.oxlycDesktop
const makeNodes = (count: number) => Array.from({ length: count }, (_, index) => ({
  ...createGenerationNode({ id: `n${index}`, kind: 'asset', x: (index % 100) * 440, y: Math.floor(index / 100) * 360 }),
  title: `Asset ${index}`, categoryId: 'shots',
  result: { id: `r${index}`, type: 'image' as const, url: `oxlyc-local://asset/audit/image-${index}.png` },
}))
useGenerationCanvasStore.getState().restoreSnapshot({ nodes: makeNodes(1000), edges: [], groups: [], selectedNodeIds: [] })
const emptySelection = new Set<string>()

function Fixture() {
  const nodes = useGenerationCanvasStore((state) => state.nodes)
  const enabled = useCanvasPerformanceStore((state) => state.enabled)
  const viewport = useCanvasViewport('shots', nodes)
  const [selection, setSelection] = React.useState(emptySelection)
  const [newNodeIds, setNewNodeIds] = React.useState(emptySelection)
  const [jump, setJump] = React.useState({ x: 0, y: 0 })
  const [theme, setTheme] = React.useState(false)
  const { canvasAssets } = useAssetPool(null)
  React.useLayoutEffect(() => {
    document.documentElement.style.setProperty('--oxlyc-accent', theme ? '#ff0000' : '#00ff00')
    document.documentElement.style.setProperty('--oxlyc-ink-30', '#777777')
    document.documentElement.style.setProperty('--oxlyc-paper', '#ffffff')
  }, [theme])
  React.useEffect(() => {
    const state = window as unknown as Record<string, unknown>
    state.auditVisibleNodes = viewport.visibleNodesForRender
    state.auditAssetRefs = canvasAssets
  }, [viewport.visibleNodesForRender, canvasAssets])
  return <div style={{ padding: 20 }}>
    <button onClick={() => void setCanvasPerformanceMode(!enabled)}>Toggle mode</button>
    <button onClick={() => viewport.setViewport({ zoom: 1, offset: { x: -1000, y: -500 } })}>Pan inside</button>
    <button onClick={() => viewport.setViewport({ zoom: 1, offset: { x: -1001, y: -500 } })}>Pan one pixel</button>
    <button onClick={() => viewport.setViewport({ zoom: 1, offset: { x: 5000, y: 5000 } })}>Pan outside</button>
    <button onClick={() => setSelection(new Set(['n0']))}>Select first</button>
    <button onClick={() => setTheme((value) => !value)}>Change theme</button>
    <button onClick={() => useGenerationCanvasStore.getState().updateNode('n0', { title: 'Renamed' })}>Rename</button>
    <button onClick={() => useGenerationCanvasStore.getState().deleteNode('n0')}>Delete</button>
    <button onClick={() => useGenerationCanvasStore.getState().restoreSnapshot({ nodes: makeNodes(10000), edges: [], groups: [], selectedNodeIds: [] })}>Ten thousand</button>
    <div style={{ position: 'absolute', left: 240 }}>
      <button onClick={() => setNewNodeIds(new Set(['n0', 'n500', 'other-category']))}>Mark new</button>
      <button onClick={() => setNewNodeIds(new Set(nodes.map(node => node.id)))}>Mark all</button>
      <button onClick={() => setNewNodeIds(emptySelection)}>Seen</button>
      <output id="mode">{String(enabled)}</output><output id="jump">{JSON.stringify(jump)}</output>
      <output id="asset-count">{canvasAssets.length}</output><output id="first-asset">{canvasAssets[0]?.name}</output>
    </div>
    <CanvasMinimap nodes={nodes} selectedIds={selection} newNodeIds={newNodeIds} zoom={viewport.zoom} offset={viewport.offset}
      stageSize={{ width: 1200, height: 800 }} onJumpToCanvasPoint={setJump} />
    <div ref={viewport.stageRef} style={{ width: 1200, height: 800 }}>
      <output id="visible-count">{viewport.visibleNodesForRender.length}</output>
    </div>
  </div>
}
createRoot(document.getElementById('root')!).render(<Fixture />)
