import React from 'react'
import { createRoot } from 'react-dom/client'
import { MantineProvider } from '@mantine/core'
import '@mantine/core/styles.css'
import '../../src/i18n'
import '../../src/theme/oxlyc-tokens.css'
import '../../src/workbench/creation/creation-background.css'
import '../../src/workbench/generationCanvas/styles/generationCanvas.css'
import { TooltipProvider } from '../../src/design'
import { CanvasStarfieldControl } from '../../src/workbench/generationCanvas/components/CanvasStarfieldControl'
import { CanvasStarfieldBackground } from '../../src/workbench/generationCanvas/components/CanvasStarfieldBackground'
import { isStarfieldActive, useCanvasAppearancePreference } from '../../src/workbench/generationCanvas/components/canvasAppearancePreference'
import { setCanvasPerformanceMode, useCanvasPerformanceStore } from '../../src/media/canvasPerformanceStore'

function App() {
  const [appearance, change] = useCanvasAppearancePreference()
  const enabled = useCanvasPerformanceStore(s => s.enabled)
  const [selected, select] = React.useState(false)
  const [mounted, mount] = React.useState(true)
  const [orb, setOrb] = React.useState(false)
  const active = isStarfieldActive(appearance, enabled)
  const stage = React.useRef<HTMLDivElement>(null)
  return <MantineProvider defaultColorScheme="dark"><TooltipProvider><main style={{ padding: 20 }}>
    <nav style={{ display: 'flex', gap: 20, marginBottom: 12 }}>
      <CanvasStarfieldControl appearance={appearance} onChange={change} />
      <button onClick={() => { void setCanvasPerformanceMode(!enabled) }}>性能模式</button>
      <button onClick={() => mount(!mounted)}>挂载背景</button>
      <button onClick={() => setOrb(!orb)}>分类画布</button>
      <output data-style>{appearance.starfieldStyle}</output>
    </nav>
    <div ref={stage} data-fixture-stage className={orb ? 'canvas-orb-board' : 'generation-canvas-v2__stage'}
      data-canvas-pointer-lock={orb ? 'true' : undefined} data-starfield={active || undefined}
      style={{ position: 'relative', width: '100%', height: 600, overflow: 'hidden', backgroundColor: '#080d10' }}>
      {mounted && active && <CanvasStarfieldBackground mode={appearance.starfieldStyle} zoom={1} offset={{ x: 0, y: 0 }} />}
      <div className="generation-canvas-v2__canvas" style={{ position: 'absolute', inset: 0 }}>
        <div className="generation-canvas-v2__nodes" style={{ position: 'absolute', inset: 0 }}>
          <div data-node-id="sample" className={orb ? 'orb-board-node' : 'generation-canvas-v2-node'}
            onPointerDown={event => { event.stopPropagation(); select(true) }}
            style={{ position: 'absolute', top: 90, left: 100, width: 180, padding: 20, background: '#1c292a', border: '1px solid #42786b', borderRadius: 12, color: '#e4eeeb' }}>
            <p>参考图片</p><button onClick={() => select(!selected)}>节点操作</button>
            <output data-selected>{String(selected)}</output>
          </div>
        </div>
      </div>
    </div>
  </main></TooltipProvider></MantineProvider>
}
createRoot(document.getElementById('root')!).render(<App />)
