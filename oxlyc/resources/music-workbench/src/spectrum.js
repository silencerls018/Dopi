// Visualize the same media element the user hears; no synthetic beat animation.
;(() => {
  const player = document.getElementById('candidatePlayer')
  const canvas = document.getElementById('candidateSpectrum')
  const caption = document.getElementById('spectrumCaption')
  const paint = canvas.getContext('2d')
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let context, analyser, source, bins, waveform
  let frame = 0
  let visible = true
  let lastFrame = 0
  let waiting = false
  let ink = getComputedStyle(canvas).color

  function isPlaying() { return !player.paused && !player.ended && !waiting }
  function draw(live = false) {
    if (live && analyser) {
      analyser.getByteFrequencyData(bins)
      analyser.getFloatTimeDomainData(waveform)
      if (!waveform.some(sample => Math.abs(sample) > 0.0005)) bins.fill(0)
    }
    paint.clearRect(0, 0, canvas.width, canvas.height)
    paint.fillStyle = ink
    const columns = 40, rows = 9
    for (let column = 0; column < columns; column++) {
      let value = 0
      if (live && bins) {
        const min = Math.floor(40 * Math.pow(400, column / columns) * analyser.fftSize / context.sampleRate)
        const max = Math.min(bins.length, Math.max(min + 1, Math.ceil(40 * Math.pow(400, (column + 1) / columns) * analyser.fftSize / context.sampleRate)))
        for (let i = min; i < max; i++) value = Math.max(value, bins[i])
      }
      const height = Math.round(value / 255 * rows)
      for (let row = 0; row < rows; row++) {
        paint.globalAlpha = row < height ? 0.86 : 0.10
        paint.beginPath()
        paint.arc(9 + column * 18, 132 - row * 15, 3, 0, Math.PI * 2)
        paint.fill()
      }
    }
    paint.globalAlpha = 1
  }
  function stop() { cancelAnimationFrame(frame); frame = 0 }
  function tick(time) {
    frame = 0
    if (!isPlaying() || document.hidden || !visible || motion.matches) return
    if (time - lastFrame >= 1000 / 24) { draw(true); lastFrame = time }
    frame = requestAnimationFrame(tick)
  }
  function refresh() {
    stop()
    draw()
    caption.textContent = motion.matches ? '已减少动态效果' : isPlaying() && analyser ? '实时频谱 · 低音 → 高音' : '播放时随音乐律动'
    if (isPlaying() && analyser && !document.hidden && visible && !motion.matches) frame = requestAnimationFrame(tick)
  }
  async function start() {
    try {
      if (!context) {
        context = new AudioContext()
        analyser = context.createAnalyser()
        analyser.fftSize = 2048
        analyser.smoothingTimeConstant = 0.72
        bins = new Uint8Array(analyser.frequencyBinCount)
        waveform = new Float32Array(analyser.fftSize)
        source = context.createMediaElementSource(player)
        source.connect(context.destination)
        source.connect(analyser)
      }
      if (context.state === 'suspended') await context.resume()
      refresh()
    } catch {
      // Audio remains connected to its destination even if visualization fails.
      stop()
      draw()
      caption.textContent = '频谱暂不可用'
    }
  }
  player.addEventListener('play', () => { waiting = false; void start() })
  player.addEventListener('playing', () => { waiting = false; void start() })
  player.addEventListener('waiting', () => { waiting = true; refresh() })
  for (const event of ['pause', 'ended', 'emptied', 'error']) player.addEventListener(event, refresh)
  document.addEventListener('visibilitychange', refresh)
  motion.addEventListener('change', refresh)
  const observer = new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; refresh() })
  observer.observe(canvas)
  const theme = new MutationObserver(() => { ink = getComputedStyle(canvas).color; refresh() })
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
  window.addEventListener('pagehide', () => {
    stop(); observer.disconnect(); theme.disconnect()
    if (context) void context.close().catch(() => {})
  })
  draw()
})()
