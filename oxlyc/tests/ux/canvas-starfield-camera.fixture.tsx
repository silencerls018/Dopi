import React from 'react'
import { createRoot } from 'react-dom/client'
import { CanvasStarfieldBackground } from '../../src/workbench/generationCanvas/components/CanvasStarfieldBackground'
import { useCanvasLiveViewport } from '../../src/workbench/generationCanvas/components/useCanvasLiveViewport'
import { trackCanvasInteractions } from '../../src/workbench/generationCanvas/components/canvasInteractionQuiet'
import { createStarfieldRenderer } from '../../src/workbench/generationCanvas/components/canvasStarfieldRenderer'

declare global { interface Window { starfieldAudit: Record<string, ReturnType<typeof useCanvasLiveViewport>>; referenceStarfield: typeof createStarfieldRenderer } }
window.starfieldAudit = {}
window.referenceStarfield = createStarfieldRenderer
const seed = { zoom: 1, offset: { x: 40, y: 30 } }

function Stage({ id }: { id: string }) {
  const camera = useCanvasLiveViewport(seed)
  const [mode, setMode] = React.useState<'space' | 'nebula'>('space')
  const [mounted, setMounted] = React.useState(true)
  React.useLayoutEffect(() => { window.starfieldAudit[id] = camera })
  return <section data-audit={id}>
    <button onClick={() => setMode(mode === 'space' ? 'nebula' : 'space')}>Switch {id}</button>
    <button onClick={() => setMounted(!mounted)}>Mount {id}</button>
    <output>{mode}</output>
    <div ref={camera.stageRef} className="generation-canvas-v2__stage" style={{ position: 'relative', width: 900, height: 550, overflow: 'hidden' }}>
      {mounted && <CanvasStarfieldBackground mode={mode} zoom={camera.viewport.zoom} offset={camera.viewport.offset} liveViewport={camera.liveViewport} />}
      <div ref={camera.canvasLayerRef} data-camera-layer style={{ position: 'absolute', transformOrigin: '0 0' }} />
    </div>
  </section>
}
function App() {
  React.useEffect(trackCanvasInteractions, [])
  return <><Stage id="active" /><Stage id="other" /></>
}
createRoot(document.getElementById('root')!).render(<App />)
