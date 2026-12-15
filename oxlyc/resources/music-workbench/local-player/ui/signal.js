// The audio element owns playback and seeking. Cache the whole-track envelope
// independently of the real-time meters so redraws never decode audio.
window.createAudioSignal = function createAudioSignal({ audio, canvas, meter, onRange, onSeek }) {
  const art = canvas.getContext('2d')
  const level = meter.getContext('2d')
  const clock = seconds => {
    const ms = Math.round(seconds * 1000)
    const whole = Math.floor(ms / 1000)
    const pair = n => String(n).padStart(2, '0')
    const hours = whole >= 3600 ? Math.floor(whole / 3600) + ':' : ''
    return hours + pair(Math.floor(whole / 60) % 60) + ':' + pair(whole % 60) + '.' + String(ms % 1000).padStart(3, '0')
  }
  const clamp = (x, max = 1) => Math.min(max, Math.max(0, x))
  const font = '10px Consolas, monospace'
  const mint = '#459766'
  const gold = '#e7ab37'
  const ticks = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
  const backing = document.createElement('canvas')
  const played = document.createElement('canvas')
  let peaks = [], seconds = 0, mode = 'waveform', start = null, end = null
  let drag = null, hover = null, frame = 0, last = 0, dirty = true
  let width = 0, height = 0, ratio = 1, meterWidth = 0, meterHeight = 0
  let context, source
  const channels = []
  const duration = () => Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : seconds

  function size(element, w, h) {
    element.width = Math.max(1, Math.round(w * ratio))
    element.height = Math.max(1, Math.round(h * ratio))
    const ctx = element.getContext('2d')
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.font = font
    return ctx
  }

  function resize() {
    ratio = window.devicePixelRatio || 1
    width = canvas.clientWidth
    height = canvas.clientHeight
    meterWidth = meter.clientWidth
    meterHeight = meter.clientHeight
    size(canvas, width, height)
    size(meter, meterWidth, meterHeight)
    dirty = true
    refresh()
  }

  function drawBacking(total) {
    const base = size(backing, width, height)
    const active = size(played, width, height)
    const middle = (height + 17) / 2
    const half = Math.max(1, height - 31) / 2
    const spacing = total * 75 / width
    const step = ticks.find(t => t >= spacing) || Math.ceil(spacing / 3600) * 3600
    base.fillStyle = '#d8dfe6'
    base.fillRect(0, middle, width, 1)
    base.fillRect(0, 17, width, 1)
    if (!total) return
    for (let i = 0; i * step / 5 < total; i++) {
      const time = i * step / 5, x = Math.round(time / total * width)
      if (i % 5) {
        base.fillStyle = '#b2bec9'
        base.fillRect(x, 13, 1, 4)
      } else {
        base.fillStyle = '#e6eaef'
        base.fillRect(x, 0, 1, height)
        base.fillStyle = '#576a79'
        const label = clock(time).slice(0, step < 1 ? -1 : -4)
        if (width - x > label.length * 6 + 5) base.fillText(label, x + 4, 11)
      }
    }
    if (!peaks.length) return
    function gradient(ctx, edge, core) {
      const fill = ctx.createLinearGradient(0, middle - half, 0, middle + half)
      fill.addColorStop(0, edge)
      fill.addColorStop(0.5, core)
      fill.addColorStop(1, edge)
      return fill
    }
    base.fillStyle = gradient(base, '#93a9bd', '#4e687f')
    active.fillStyle = gradient(active, '#a6c867', '#578335')
    const count = Math.min(canvas.width, Math.max(peaks.length, width))
    const stride = width / count
    for (let i = 0; i < count; i++) {
      const first = Math.floor(i * peaks.length / count)
      const next = Math.max(first + 1, Math.floor((i + 1) * peaks.length / count))
      let peak = 0
      for (let j = first; j < next; j++) peak = Math.max(peak, peaks[j] || 0)
      const amplitude = Math.max(0.5 / ratio, clamp(peak) * half)
      const x = i * stride
      base.fillRect(x, middle - amplitude, stride, amplitude * 2)
      active.fillRect(x, middle - amplitude, stride, amplitude * 2)
    }
  }

  // Attach only to a running context. If Web Audio is blocked, leave the
  // element's own output intact. Keep analysis off the audible output path.
  async function connect() {
    try {
      context ??= new AudioContext()
      if (context.state !== 'running') await context.resume()
      if (source || audio.paused || context.state !== 'running') return
      source = context.createMediaElementSource(audio)
      source.connect(context.destination)
      const stereo = context.createGain()
      stereo.channelCount = 2
      stereo.channelCountMode = 'explicit'
      const splitter = context.createChannelSplitter(2)
      source.connect(stereo).connect(splitter)
      for (let i = 0; i < 2; i++) {
        const node = context.createAnalyser()
        node.fftSize = 4096
        node.smoothingTimeConstant = 0.72
        node.minDecibels = -90
        node.maxDecibels = -12
        splitter.connect(node, i)
        channels.push({ node, samples: new Float32Array(node.fftSize), bins: new Uint8Array(node.frequencyBinCount), value: 0, hold: 0 })
      }
    } catch { /* The timeline and wave remain usable without live meters. */ }
  }

  function meters(live) {
    if (!meterWidth || !meterHeight) return
    level.clearRect(0, 0, meterWidth, meterHeight)
    const row = meterHeight / 2, left = 12, span = meterWidth - left
    const fill = level.createLinearGradient(left, 0, meterWidth, 0)
    fill.addColorStop(0, '#579fcb')
    fill.addColorStop(0.76, mint)
    fill.addColorStop(0.93, gold)
    fill.addColorStop(1, '#ef8585')
    for (let i = 0; i < 2; i++) {
      const mid = row * (i + 0.5), c = channels[i]
      level.fillStyle = '#536371'
      level.fillText(i === 0 ? 'L' : 'R', 0, mid + 3)
      level.fillStyle = '#cbd2da'
      level.fillRect(left, mid - 2.5, span, 5)
      if (!c) continue
      let peak = 0
      if (live) {
        c.node.getFloatTimeDomainData(c.samples)
        for (let n = c.samples.length - 1536; n < c.samples.length; n++) peak = Math.max(peak, Math.abs(c.samples[n]))
      }
      // -60 dBFS to 0 dBFS, fast attack and slower decay.
      c.value = live ? Math.max(clamp(1 + Math.log10(peak) / 3), c.value - 0.062) : 0
      c.hold = live ? Math.max(c.value, c.hold - 0.012) : 0
      level.fillStyle = fill
      level.fillRect(left, mid - 2.5, span * c.value, 5)
      if (c.hold) level.fillRect(left + (span - 1) * c.hold, mid - 3, 1, 6)
    }
  }

  function drawSpectrum(live) {
    const floor = height - 29
    const pos = hz => width * Math.log(hz / 25) / Math.log(800)
    for (const hz of [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000]) {
      const x = Math.round(pos(hz))
      art.fillStyle = '#e0e6ec'
      art.fillRect(x, 0, 1, floor)
      art.fillStyle = '#526678'
      art.fillText(hz >= 1000 ? hz / 1000 + 'k' : String(hz), x - 5, floor + 13)
    }
    art.fillStyle = '#e7ebf0'
    for (let i = 1; i <= 4; i++) art.fillRect(0, floor * i / 4, width, 1)
    if (!live || channels.length !== 2) return
    const [l, r] = channels
    l.node.getByteFrequencyData(l.bins)
    r.node.getByteFrequencyData(r.bins)
    const cols = Math.ceil(width / 5)
    const bin = i => Math.floor(25 * Math.pow(800, i / cols) * l.node.fftSize / context.sampleRate)
    const gradient = art.createLinearGradient(0, floor, 0, 0)
    gradient.addColorStop(0, '#455f76')
    gradient.addColorStop(0.45, '#58979a')
    gradient.addColorStop(1, mint)
    art.fillStyle = gradient
    for (let i = 0; i < cols; i++) {
      const first = bin(i), next = Math.min(l.bins.length, Math.max(first + 1, bin(i + 1)))
      let peak = 0
      for (let j = first; j < next; j++) peak = Math.max(peak, l.bins[j], r.bins[j])
      const h = peak / 255 * (floor - 5)
      art.fillRect(width * i / cols, floor - h, width / cols - 1, h)
    }
  }

  function drawTimeline(total, x) {
    const wave = mode === 'waveform'
    const top = wave ? 17 : height - 10
    if (!wave) {
      art.fillStyle = '#d2d9e0'
      art.fillRect(0, top, width, 6)
      art.fillStyle = mint
      art.fillRect(0, top, x, 6)
    }
    const a = drag?.range ? Math.min(drag.anchor, drag.time) : start
    const b = drag?.range ? Math.max(drag.anchor, drag.time) : end
    if (a != null && b != null) {
      art.fillStyle = '#eabd7527'
      art.fillRect(a / total * width, top, (b - a) / total * width, height - top)
    }
    for (const [label, at] of [['A', a], ['B', b]]) {
      if (at == null) continue
      const edge = clamp(at / total) * (width - 1)
      art.fillStyle = gold
      art.fillRect(edge, top, 1, height - top)
      const tag = clamp(edge - (label === 'A' ? 13 : 0), width - 14)
      art.fillRect(tag, top - 14, 14, 14)
      art.fillStyle = '#24212f'
      art.fillText(label, tag + 4, top - 4)
    }
    art.fillStyle = '#da5234'
    art.fillRect(clamp(x, width - 1.5), top, 1.5, height - top)
    if (hover != null) {
      const px = hover * width
      const text = clock(hover * total), w = Math.ceil(art.measureText(text).width) + 12
      const tag = clamp(px - w / 2, width - w)
      art.fillStyle = '#44556799'
      art.fillRect(px, top, 1, height - top)
      art.fillStyle = '#101218ed'
      art.fillRect(tag, height - 19, w, 18)
      art.fillStyle = '#e9ebf5'
      art.fillText(text, tag + 6, height - 6)
    }
  }

  function draw() {
    const live = !audio.paused && !audio.ended && audio.readyState >= 2
    meters(live)
    if (!width || !height) return
    const total = duration(), now = clamp(audio.currentTime || 0, total)
    const x = total ? width * now / total : 0
    art.clearRect(0, 0, width, height)
    if (mode === 'waveform') {
      if (dirty) { drawBacking(total); dirty = false }
      art.drawImage(backing, 0, 0, width, height)
      if (x > 0) art.drawImage(played, 0, 0, played.width * x / width, played.height, 0, 0, x, height)
    } else drawSpectrum(live)
    if (total) drawTimeline(total, x)
    const value = String(Math.min(total, Math.round(now * 10) / 10))
    if (canvas.getAttribute('aria-valuemax') !== String(total) || !canvas.hasAttribute('aria-disabled')) {
      canvas.setAttribute('aria-valuemax', String(total))
      canvas.setAttribute('aria-disabled', String(!total))
      canvas.removeAttribute('aria-valuenow')
    }
    if (canvas.getAttribute('aria-valuenow') !== value) {
      canvas.setAttribute('aria-valuenow', value)
      canvas.setAttribute('aria-valuetext', clock(now) + ' / ' + clock(total))
    }
  }

  function refresh() {
    if (frame || document.hidden) return
    frame = requestAnimationFrame(time => {
      frame = 0
      if (time - last >= 30 || audio.paused || (dirty && mode === 'waveform') || drag) {
        draw()
        last = time
      }
      if (!audio.paused && !audio.ended && !audio.error) refresh()
    })
  }

  function position(event) {
    const box = canvas.getBoundingClientRect()
    return clamp((event.clientX - box.left) / box.width)
  }
  canvas.style.touchAction = 'none'
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || drag || !duration()) return
    const time = position(event) * duration()
    const near = at => at != null && Math.abs(time - at) * width / duration() < 6
    const handle = !event.shiftKey && end != null && start != null && (near(start) || near(end))
    const anchor = handle ? (near(start) ? end : start) : time
    drag = { id: event.pointerId, range: event.shiftKey || handle, anchor, time }
    canvas.setPointerCapture(event.pointerId)
    if (!drag.range) onSeek(time)
    refresh()
  })
  canvas.addEventListener('pointermove', event => {
    if (drag && drag.id !== event.pointerId) return
    hover = position(event)
    if (drag) {
      drag.time = hover * duration()
      if (!drag.range) onSeek(drag.time)
    }
    refresh()
  })
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return
    const { anchor, range, time: previous } = drag
    drag = null
    const time = position(event) * duration()
    if (!range) {
      if (time !== previous) onSeek(time)
    } else if (Math.abs(anchor - time) >= 0.04) {
      start = Math.min(time, anchor)
      end = Math.max(time, anchor)
      onRange(start, end)
    }
    refresh()
  })
  canvas.addEventListener('pointerleave', () => { hover = null; refresh() })
  canvas.addEventListener('lostpointercapture', () => { drag = null; refresh() })
  canvas.addEventListener('contextmenu', event => {
    event.preventDefault()
    drag = null
    if (start != null || end != null) {
      start = end = null
      onRange(null, null)
      refresh()
    }
  })
  canvas.addEventListener('keydown', event => {
    if (!duration() || event.metaKey || event.ctrlKey || event.altKey) return
    const step = event.shiftKey ? 0.2 : 5
    const now = audio.currentTime || 0
    const next = { ArrowLeft: now - step, ArrowRight: now + step, Home: 0, End: duration() }[event.key]
    if (typeof next !== 'number') return
    event.preventDefault()
    event.stopPropagation()
    onSeek(clamp(next, duration()))
    refresh()
  })

  audio.addEventListener('play', () => { void connect(); refresh() })
  for (const type of ['playing', 'pause', 'ended', 'seeked', 'emptied', 'error']) audio.addEventListener(type, refresh)
  audio.addEventListener('durationchange', () => { dirty = true; refresh() })
  document.addEventListener('visibilitychange', refresh)
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  observer.observe(meter)
  window.addEventListener('resize', resize)
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(frame)
    observer.disconnect()
    if (context) void context.close().catch(() => {})
  }, { once: true })
  resize()

  return {
    load(values, duration) {
      peaks = values || []
      seconds = Number.isFinite(duration) && duration > 0 ? duration : 0
      dirty = true
      refresh()
    },
    setMode(value) {
      mode = value === 'spectrum' ? value : 'waveform'
      refresh()
    },
    setRange(a, b) { start = a; end = b; refresh() },
    reset() {
      peaks = []
      seconds = 0
      drag = hover = start = end = null
      dirty = true
      refresh()
    },
  }
}
