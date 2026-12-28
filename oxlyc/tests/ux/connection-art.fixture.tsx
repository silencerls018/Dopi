// Both production surfaces share one origin so the actual storage listener can repaint a live canvas.
if (new URLSearchParams(location.search).has('settings')) {
  const { setCanvasPerformanceMode } = await import('../../src/media/canvasPerformanceStore')
  Object.assign(window, { setCanvasPerformanceMode })
  await import('./settings-performance.fixture')
} else {
  await import('./canvas-node-interactions.fixture')
}
export {}
