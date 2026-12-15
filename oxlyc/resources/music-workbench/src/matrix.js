// Decorative idle motion for the music landing page, not a simulated audio spectrum.
const ambientCanvas = document.getElementById('ambientMatrix')
const ambientContext = ambientCanvas.getContext('2d')
const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)')
const ambientStyle = getComputedStyle(ambientCanvas)
const ambientWave = ambientStyle.getPropertyValue('--label-wave')
const ambientDot = ambientStyle.getPropertyValue('--label-dot')
let ambientFrame = 0
let ambientVisible = true
let ambientLastPaint = -Infinity
function paintAmbient(time) {
  const t = motionPreference.matches ? 0 : time / 1000
  ambientContext.clearRect(0, 0, 360, 360)
  for (let x = 0; x < 25; x++) {
    const phase = x * .48 + t * (document.body.classList.contains('is-analyzing') ? 3 : 1.3)
    const level = (2 + 7 * (1 + Math.sin(phase)) / 2) * Math.sin((x + 1) / 26 * Math.PI)
    for (let y = 0; y < 25; y++) {
      if ((x - 12) ** 2 + (y - 12) ** 2 > 144) continue
      const lit = Math.abs(y - 12) < level
      ambientContext.fillStyle = lit ? ambientWave : ambientDot
      ambientContext.beginPath()
      ambientContext.arc(36 + x * 12, 36 + y * 12, lit ? 3.1 : 2, 0, Math.PI * 2)
      ambientContext.fill()
    }
  }
}
function ambientTick(time) {
  if (time - ambientLastPaint >= 1000 / 24) { paintAmbient(time); ambientLastPaint = time }
  ambientFrame = requestAnimationFrame(ambientTick)
}
function syncAmbient() {
  cancelAnimationFrame(ambientFrame)
  ambientFrame = 0
  if (ambientVisible && !document.hidden && !motionPreference.matches) ambientFrame = requestAnimationFrame(ambientTick)
  else paintAmbient(0)
}
const ambientObserver = new IntersectionObserver(entries => { ambientVisible = entries[0]?.isIntersecting ?? false; syncAmbient() })
ambientObserver.observe(ambientCanvas)
document.addEventListener('visibilitychange', syncAmbient)
motionPreference.addEventListener('change', syncAmbient)
window.addEventListener('pagehide', () => { cancelAnimationFrame(ambientFrame); ambientObserver.disconnect() }, { once: true })
syncAmbient()
