import { useCanvasPerformanceStore } from '../../src/media/canvasPerformanceStore'

// An isolated real GenerationCanvas with local sample nodes; no model/generation calls.
document.documentElement.dataset.theme = 'dark'
if (!localStorage.getItem('oxlyc.canvas-appearance.v1')) {
  localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({ style: 'dots', color: 'default', starfield: true, starfieldStyle: 'foliage' }))
}
Object.assign(window, { foliageTest: { performance: useCanvasPerformanceStore } })
await import('./canvas-node-interactions.fixture')
