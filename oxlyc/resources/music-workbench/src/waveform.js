// Full-track amplitude envelope, styled like the main canvas audio player.
// The existing audio element remains the sole playback clock and seek target.
;(() => {
  const root = document.getElementById('musicWaveform'), canvas = document.getElementById('musicWaveformCanvas')
  const status = document.getElementById('musicWaveformStatus'), time = document.getElementById('musicWaveformTime')
  const dock = document.getElementById('playbackDock'), paint = canvas.getContext('2d')
  const players = [document.getElementById('candidatePlayer'), document.getElementById('player')]
  // Read the palette only on theme changes, outside the playback animation loop.
  const palette = getComputedStyle(root)
  let played, unplayed
  function updatePalette() {
    played = palette.getPropertyValue('--accent')
    unplayed = palette.getPropertyValue('--wave-rest')
    draw()
  }
  const cache = new Map()
  let media, url = '', envelope, controller, frame = 0, revision = 0, decodeQueue = Promise.resolve()
  const clock = seconds => `${Math.floor((seconds || 0) / 60)}:${Math.floor((seconds || 0) % 60).toString().padStart(2, '0')}`
  const duration = () => Number.isFinite(media?.duration) ? media.duration : envelope?.duration || 0
  function draw() {
    const box = root.getBoundingClientRect(), ratio = window.devicePixelRatio || 1
    if (!box.width) return
    const width = Math.round(box.width * ratio), height = Math.round(box.height * ratio)
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height }
    paint.setTransform(ratio, 0, 0, ratio, 0, 0); paint.clearRect(0, 0, box.width, box.height)
    const total = duration(), now = media?.currentTime || 0, progress = total ? Math.min(1, now / total) : 0
    root.setAttribute('aria-valuemax', String(total)); root.setAttribute('aria-valuenow', String(now))
    root.setAttribute('aria-valuetext', `${clock(now)} / ${clock(total)}`); root.setAttribute('aria-disabled', String(!total))
    time.textContent = `${clock(now)} / ${clock(total)}`
    const bars = Math.max(1, Math.floor(box.width / 4)), available = box.height - 6
    if (!envelope) {
      paint.fillStyle = unplayed; paint.fillRect(0, box.height / 2 - 1, box.width, 2)
      paint.fillStyle = played; paint.fillRect(0, box.height / 2 - 1, box.width * progress, 2)
      return
    }
    for (let i = 0; i < bars; i++) {
      const x = i * 4, start = Math.floor(i / bars * (envelope?.peaks.length || 0)), end = Math.max(start + 1, Math.floor((i + 1) / bars * (envelope?.peaks.length || 0)))
      let value = 0
      if (envelope) for (let j = start; j < end; j++) value = Math.max(value, envelope.peaks[j] || 0)
      const h = Math.max(1, value * available)
      paint.fillStyle = x <= progress * box.width ? played : unplayed
      paint.fillRect(x, (box.height - h) / 2, 2, h)
    }
    if (total) { paint.fillStyle = played; paint.fillRect(progress * Math.max(0, box.width - 1), 1, 1, box.height - 2) }
  }
  updatePalette()
  new MutationObserver(updatePalette).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

  function animate() {
    cancelAnimationFrame(frame); frame = 0; draw()
    if (media && !media.paused && !media.ended && !document.hidden && !dock.classList.contains('hidden')) frame = requestAnimationFrame(animate)
  }
  async function load(source, token, signal) {
    try {
      const fetchUrl = new URL(source)
      if (fetchUrl.protocol === 'music-preview:') fetchUrl.searchParams.set('waveform', '1')
      const response = await fetch(fetchUrl.href, { signal })
      if (!response.ok) throw new Error('unavailable')
      const limit = 32 * 1024 * 1024
      if (Number(response.headers.get('content-length')) > limit) throw new Error('large')
      const reader = response.body.getReader(), chunks = []; let length = 0
      try {
        while (true) {
          const { done, value } = await reader.read(); if (done) break
          length += value.byteLength; if (length > limit) throw new Error('large')
          chunks.push(value)
        }
      } finally { await reader.cancel().catch(() => {}) }
      if (signal.aborted || token !== revision) return
      const bytes = new Uint8Array(length); let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      // Serialize decoding so rapid track changes never retain multiple PCM buffers.
      const job = decodeQueue.then(async () => {
        if (signal.aborted || token !== revision) return
        const context = new OfflineAudioContext(1, 1, 8000)
        const audio = await context.decodeAudioData(bytes.buffer)
        if (signal.aborted || token !== revision) return
        const peaks = new Float32Array(1024), stride = Math.max(1, Math.ceil(audio.length / peaks.length))
        for (let channel = 0; channel < Math.min(2, audio.numberOfChannels); channel++) {
          const samples = audio.getChannelData(channel)
          for (let i = 0; i < samples.length; i++) {
            const slot = Math.floor(i / stride)
            peaks[slot] = Math.max(peaks[slot], Math.abs(samples[i]))
          }
        }
        return { peaks, duration: audio.duration }
      })
      decodeQueue = job.then(() => {}, () => {})
      const value = await job
      if (!value || signal.aborted || token !== revision) return
      cache.set(source, value); while (cache.size > 12) cache.delete(cache.keys().next().value)
      envelope = value; status.textContent = ''; root.dataset.state = 'ready'; animate()
    } catch {
      if (token !== revision) return
      root.dataset.state = 'unavailable'; status.textContent = '波形暂不可用，可继续拖动进度'; root.title = status.textContent; animate()
    }
  }
  function sync() {
    const next = players[dock.dataset.mode === 'generated' ? 1 : 0]
    const source = dock.classList.contains('hidden') ? '' : next.getAttribute('src') || ''
    if (next === media && source === url) { animate(); return }
    media = next; url = source; revision++; controller?.abort(); controller = new AbortController()
    envelope = cache.get(source); root.dataset.state = envelope ? 'ready' : source ? 'loading' : 'idle'
    status.textContent = envelope ? '' : source ? '正在读取波形…' : '选择音乐后显示波形'
    root.title = '点击或拖动波形定位 · 方向键微调 · 空格播放/暂停'
    if (source && !envelope) void load(source, revision, AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]))
    animate()
  }
  function seek(seconds) {
    if (!media || !duration()) return
    media.currentTime = Math.max(0, Math.min(duration(), seconds)); animate()
  }
  const seekPointer = event => { const box = root.getBoundingClientRect(); seek((event.clientX - box.left) / box.width * duration()) }
  root.addEventListener('pointerdown', event => { if (event.button !== 0 || !duration()) return; root.setPointerCapture(event.pointerId); seekPointer(event) })
  root.addEventListener('pointermove', event => { if (root.hasPointerCapture(event.pointerId)) seekPointer(event) })
  root.addEventListener('pointerup', event => { if (root.hasPointerCapture(event.pointerId)) root.releasePointerCapture(event.pointerId) })
  root.addEventListener('keydown', event => {
    const now = media?.currentTime || 0
    const target = event.key === 'Home' ? 0 : event.key === 'End' ? duration() : ['ArrowRight', 'ArrowUp'].includes(event.key) ? now + 5 : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? now - 5 : null
    if (target !== null) { event.preventDefault(); seek(target) }
    if (event.code === 'Space' && !event.repeat && media?.getAttribute('src')) { event.preventDefault(); if (media.paused) void media.play().catch(() => {}); else media.pause() }
  })
  const observer = new MutationObserver(sync)
  for (const player of players) {
    observer.observe(player, { attributes: true, attributeFilter: ['src'] })
    for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'play', 'pause', 'seeked', 'ended', 'emptied']) player.addEventListener(event, () => { if (player === media) animate() })
  }
  observer.observe(dock, { attributes: true, attributeFilter: ['class', 'data-mode'] })
  new ResizeObserver(draw).observe(root)
  document.addEventListener('visibilitychange', animate)
  window.addEventListener('pagehide', () => { controller?.abort(); cancelAnimationFrame(frame) })
  sync()
})()
