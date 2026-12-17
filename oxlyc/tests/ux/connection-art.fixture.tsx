// Both production surfaces share one origin so the actual storage listener can repaint a live canvas.
if (new URLSearchParams(location.search).has('settings')) {
  await import('./settings-performance.fixture')
} else {
  await import('./canvas-node-interactions.fixture')
}
export {}
