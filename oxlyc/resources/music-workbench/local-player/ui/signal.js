// The audio element owns playback and seeking. Cache the whole-track envelope
// independently of the real-time meters so redraws never decode audio.
import { AUDIO_SPECTRUM, TIDE_PALETTES, stripPeaks } from './strip.mjs'
import { createTideRenderer } from './lightTide.mjs'
import { isRangeDrag, nextAudioRange, orderedAudioRange } from './audio-range.mjs'

// Use the original local path as the stable identity, never the transient
// playback URL. Keep this choice separate from the spectrum and meter colors.
function trackPalette(path) {
  let hash = 2166136261
  for (let i = 0; i < path.length; i++) hash = Math.imul(hash ^ path.charCodeAt(i), 16777619)
  hash ^= hash >>> 16
  return TIDE_PALETTES[(hash >>> 0) % TIDE_PALETTES.length]
}

export function createAudioSignal({ audio, canvas, waveBlend, meter, onRange, onSeek, dragFile, onPlayFrom }) {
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
  const font = '11px Consolas, monospace'
  const ruler = 33
  let ink
  function palette() {
    const dark = document.documentElement.dataset.theme === 'dark'
    const style = getComputedStyle(canvas)
    const color = name => style.getPropertyValue('--'+name).trim()
    const daylight = ['#008c93','#276fdb','#7956d6','#ce4890','#cf672d']
    ink = {
      dark, grid:color('grid'),tick:color('tick'),text:color('muted'),track:color('rail'),
      a:color('a'),b:color('b'),head:color('head'),bubble:color('ink'),contrast:color('surface'),
      stops:dark ? AUDIO_SPECTRUM : AUDIO_SPECTRUM.map(([offset],i) => [offset,daylight[i]]),
    }
    dirty = true
    refresh()
  }
  const ticks = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600]
  const backing = document.createElement('canvas')
  const waveform = document.createElement('canvas')
  const ribbons = document.createElement('canvas')
  const tide = createTideRenderer(ribbons)
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')
  const bands = [0, 0, 0]
  const bandEdges = [155, 3500, 16000]
  let renderedAt = -1
  let trackInk, blend = .75
  let visible = true
  let peaks = [], seconds = 0, mode = 'waveform', start = null, end = null
  let file = null, drag = null, hover = null, frame = 0, last = 0, dirty = true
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

  function idleLines(ctx) {
    const gradient = ctx.createLinearGradient(0,0,width,0)
    ink.stops.forEach(([offset,color]) => gradient.addColorStop(offset,color))
    ctx.strokeStyle = gradient
    const side = Math.max(0,width / 2 - 96)
    for (let n = 0; n < 12; n++) {
      const t = n / 11
      ctx.beginPath()
      for (const edge of [0,width]) {
        const dir = edge ? -1 : 1
        const y = height / 2
        ctx.moveTo(edge,y)
        ctx.bezierCurveTo(edge + dir*side*.38,y - dir*height*(.68 - t*.86),
          edge + dir*side*.6,y + dir*height*(.73 - t*.9),edge + dir*side,y)
      }
      ctx.globalAlpha = .16 + t*.23
      ctx.stroke()
    }
    ctx.globalAlpha = 1
  }

  // Cache the actual peaks once per resize, theme or track change. The fader
  // only composites this image with the existing ribbon frame, even on pause.
  function drawPeaks(plotHeight) {
    const ctx = size(waveform, width, plotHeight)
    const samples = stripPeaks(peaks, waveform.width)
    const gradient = ctx.createLinearGradient(0, 0, width, 0)
    const colors = ink.dark ? trackInk.dark : trackInk.light
    colors.forEach((color, i) => gradient.addColorStop(i / (colors.length - 1), color))
    const center = plotHeight / 2
    const amplitude = Math.min(width * .32, plotHeight * .433)
    ctx.fillStyle = gradient
    for (let i = 0; i < samples.length; i++) {
      const extent = samples[i] * amplitude
      if (extent) ctx.fillRect(i / ratio, center - extent, 1 / ratio, extent * 2)
    }
    // Keep transients crisp and let the quieter center show through at mid blend.
    const shading = ctx.createLinearGradient(0, center - amplitude, 0, center + amplitude)
    shading.addColorStop(0, '#fff')
    shading.addColorStop(.5, '#ffffff80')
    shading.addColorStop(1, '#fff')
    ctx.globalCompositeOperation = 'destination-in'
    ctx.fillStyle = shading
    ctx.fillRect(0, 0, width, plotHeight)
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = gradient
    ctx.fillRect(0, center - .45, width, .9)
  }

  // Keep the ruler out of the moving layer. In particular, a hovered or
  // paused timeline must not change the shape of the last rendered frame.
  function drawBacking(total) {
    const base = size(backing, width, height)
    renderedAt = -1
    const spacing = total * (total >= 3600 ? 104 : 78) / width
    const step = ticks.find(t => t >= spacing) || Math.ceil(spacing / 3600) * 3600
    if (!total) {
      if (!file) idleLines(base)
      return
    }
    if (peaks.length) {
      const plotHeight = Math.max(1, height - ruler)
      drawPeaks(plotHeight)
      tide.resize(width, plotHeight, { compact:false, palette:trackInk, light:!ink.dark, pixelRatio:ratio })
    } else {
      base.fillStyle = ink.grid
      base.fillRect(0, (height + ruler) / 2, width, 1)
    }
    for (let i = 0; i * step / 5 < total; i++) {
      const time = i * step / 5, x = Math.round(time / total * width)
      if (i % 5) {
        base.fillStyle = ink.tick
        base.fillRect(x, ruler - 4, 1, 4)
      } else {
        base.fillStyle = ink.text
        base.fillRect(x, ruler - 7, 1, 7)
        const label = clock(time).slice(0, step < 1 ? -1 : -4)
        if (width - x > base.measureText(label).width + 6) base.fillText(label, x + 4, 12)
      }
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

  // Reuse both channel analysers, including tracks panned entirely to one
  // side. Smooth in seconds rather than frames so faster displays stay calm.
  function updateBands(elapsed) {
    const [left, right] = channels
    left.node.getByteFrequencyData(left.bins)
    right.node.getByteFrequencyData(right.bins)
    const scale = left.node.fftSize / context.sampleRate
    let bin = Math.max(1, Math.floor(25 * scale))
    for (let i = 0; i < bands.length; i++) {
      const end = Math.min(left.bins.length, Math.ceil(bandEdges[i] * scale))
      let peak = 0
      for (; bin < end; bin++) peak = Math.max(peak, left.bins[bin], right.bins[bin])
      const target = peak / 255
      bands[i] += (target - bands[i]) * (1 - Math.exp(-elapsed / (target > bands[i] ? 95 : 200)))
    }
  }

  function meters(live, elapsed) {
    if (!meterWidth || !meterHeight) return
    level.clearRect(0, 0, meterWidth, meterHeight)
    const row = meterHeight / 2, left = 12, span = meterWidth - left
    const fill = level.createLinearGradient(left, 0, meterWidth, 0)
    fill.addColorStop(0,ink.a)
    fill.addColorStop(.76,ink.stops[1][1])
    fill.addColorStop(.93,ink.stops[2][1])
    fill.addColorStop(1, '#ef8585')
    for (let i = 0; i < 2; i++) {
      const mid = row * (i + 0.5), c = channels[i]
      level.fillStyle = ink.text
      level.fillText(i === 0 ? 'L' : 'R', 0, mid + 3)
      level.fillStyle = ink.track
      level.fillRect(left, mid - 2.5, span, 5)
      if (!c) continue
      let peak = 0
      if (live) {
        c.node.getFloatTimeDomainData(c.samples)
        for (let n = c.samples.length - 1536; n < c.samples.length; n++) peak = Math.max(peak, Math.abs(c.samples[n]))
      }
      // -60 dBFS to 0 dBFS, fast attack and slower decay.
      c.value = live ? Math.max(clamp(1 + Math.log10(peak) / 3), c.value - 0.062 * elapsed * .03) : 0
      c.hold = live ? Math.max(c.value, c.hold - 0.012 * elapsed * .03) : 0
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
      art.fillStyle = ink.grid
      art.fillRect(x, 0, 1, floor)
      art.fillStyle = ink.text
      art.fillText(hz >= 1000 ? hz / 1000 + 'k' : String(hz), x - 5, floor + 13)
    }
    art.fillStyle = ink.grid
    for (let i = 1; i <= 4; i++) art.fillRect(0, floor * i / 4, width, 1)
    if (!live || channels.length !== 2) return
    const [l, r] = channels
    l.node.getByteFrequencyData(l.bins)
    r.node.getByteFrequencyData(r.bins)
    const cols = Math.ceil(width / 5)
    const bin = i => Math.floor(25 * Math.pow(800, i / cols) * l.node.fftSize / context.sampleRate)
    const gradient = art.createLinearGradient(0,0,width,0)
    ink.stops.forEach(([offset,color]) => gradient.addColorStop(offset,color))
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
    const top = wave ? ruler : height - 9
    if (!wave) {
      art.fillStyle = ink.track
      art.fillRect(0, top, width, 4)
      art.fillStyle = ink.a
      art.fillRect(0, top, x, 4)
    }
    const preview = drag?.range && (!drag.right || drag.moved)
    const a = preview ? Math.min(drag.anchor, drag.time) : start
    const b = preview ? Math.max(drag.anchor, drag.time) : end
    if (a != null && b != null) {
      const left = a / total * width, right = b / total * width
      const selection = art.createLinearGradient(left,0,right,0)
      selection.addColorStop(0,ink.a + '2d')
      selection.addColorStop(1,ink.b + '2d')
      art.fillStyle = selection
      art.fillRect(left,top,right-left,height-top)
    }
    const cursor = clamp(x,width - 1.5)
    art.save()
    art.fillStyle = ink.head
    art.shadowBlur = 7
    art.shadowColor = ink.head
    // The moving light marks the playhead. Keep the ruler marker aligned
    // with it, falling back to a line while waveform analysis is pending.
    if (!wave || !peaks.length || blend < .5) {
      art.globalAlpha = wave && peaks.length ? 1 - blend * 2 : 1
      art.fillRect(cursor,top,1.5,height-top)
      art.globalAlpha = 1
    }
    if (wave) art.fillRect(clamp(x - .75, width - 1.5), top - 8, 1.5, 9)
    art.restore()
    const ax = a == null ? null : clamp(a / total) * (width - 1)
    const bx = b == null ? null : clamp(b / total) * (width - 1)
    for (const [label,edge,color] of [['A',ax,ink.a],['B',bx,ink.b]]) {
      if (edge == null) continue
      art.fillStyle = color
      art.fillRect(edge,top,1.5,height-top)
      // Offset the flags toward the outside of the range, even at the edges.
      const tag = label === 'A' ? clamp(edge-18,width-(bx == null ? 18 : 38)) : Math.max(clamp(edge+1,width-18),20)
      art.beginPath()
      const flagY = wave ? top-18 : top-36
      art.roundRect(tag,flagY,18,17,5)
      art.fill()
      art.fillStyle = ink.contrast
      art.fillText(label,tag+6,flagY+12)
    }
    if (hover != null) {
      const px = hover * width
      const text = clock(hover * total), w = Math.ceil(art.measureText(text).width) + 14
      const tag = clamp(px - w / 2,width-w)
      art.fillStyle = ink.tick
      art.fillRect(px,top,1,height-top)
      art.fillStyle = ink.bubble
      art.beginPath()
      art.roundRect(tag,height-23,w,20,5)
      art.fill()
      art.fillStyle = ink.contrast
      art.fillText(text,tag+7,height-9)
    }
  }

  function draw(elapsed) {
    const live = !audio.paused && !audio.ended && audio.readyState >= 2
    meters(live,elapsed)
    if (!width || !height) return
    const total = duration(), now = clamp(audio.currentTime || 0, total)
    const x = total ? width * now / total : 0
    art.clearRect(0, 0, width, height)
    if (mode === 'waveform') {
      if (dirty) { drawBacking(total); dirty = false }
      art.drawImage(backing, 0, 0, width, height)
      if (total && peaks.length && height > ruler) {
        if (blend > 0 && now !== renderedAt) {
          const analysed = channels.length === 2 && !reduced.matches
          const hold = drag?.action === 'seek'
          if (live && analysed && !hold) updateBands(elapsed)
          tide.draw(now, total, { still:reduced.matches, hold, bands:analysed ? bands : undefined })
          renderedAt = now
        }
        // Keep the timeline, loop points and pointer at full contrast.
        const mix = blend * blend * (3 - 2 * blend)
        if (mix < 1) {
          art.globalAlpha = 1 - mix
          art.drawImage(waveform, 0, ruler, width, height - ruler)
        }
        if (mix > 0) {
          art.globalAlpha = mix
          art.drawImage(ribbons, 0, ruler, width, height - ruler)
        }
        art.globalAlpha = 1
      }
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
    if (frame || !visible || document.hidden) return
    frame = requestAnimationFrame(time => {
      frame = 0
      if (!visible || document.hidden) return
      const elapsed = Math.min(time - last, 100)
      const interval = mode === 'waveform' && blend > 0 && height > ruler && !reduced.matches ? 15 : 30
      if (elapsed >= interval || audio.paused || (dirty && mode === 'waveform') || drag) {
        draw(elapsed)
        last = time
      }
      if (!audio.paused && !audio.ended && !audio.error) refresh()
    })
  }

  function position(event) {
    const box = canvas.getBoundingClientRect()
    return clamp((event.clientX - box.left) / box.width)
  }
  // Reserve right-click for loop points and right-drag for one-stroke loops.
  // A left press must not seek until we know it did not become a file drag.
  function gesture(event) {
    if (event.shiftKey) return 'range'
    if (duration() && start != null && end != null) {
      const x = position(event)
      const da = Math.abs(x - start / duration()) * width
      const db = Math.abs(x - end / duration()) * width
      if (Math.min(da,db) < 6) return da <= db ? 'start' : 'end'
    }
    return file && event.pointerType === 'mouse' && mode === 'waveform' && event.offsetY > ruler ? 'file' : 'seek'
  }
  function cancelDrag() {
    if (drag?.action === 'seek') renderedAt = -1
    drag = hover = null
    refresh()
  }
  canvas.addEventListener('pointerdown', event => {
    if ((event.button !== 0 && event.button !== 2) || drag || !file) return
    const right = event.button === 2
    const action = right ? 'range' : gesture(event)
    canvas.draggable = action === 'file'
    if (canvas.draggable) {
      drag = { id:event.pointerId,file }
      return
    }
    if (!duration()) return
    if (right) event.preventDefault()
    const time = position(event) * duration()
    const anchor = action === 'start' ? end : action === 'end' ? start : time
    drag = { id:event.pointerId, right, action, range:action !== 'seek', anchor, time, x:event.clientX, moved:false }
    canvas.setPointerCapture(event.pointerId)
    if (!drag.range) onSeek(time)
    refresh()
  })
  canvas.addEventListener('dragstart', event => {
    event.preventDefault()
    if (!drag?.file) return
    const source = drag.file
    cancelDrag()
    dragFile(source)
  })
  canvas.addEventListener('pointermove', event => {
    if (drag && drag.id !== event.pointerId) return
    hover = position(event)
    if (!drag) {
      const action = gesture(event)
      canvas.style.cursor = action === 'file' ? 'grab' : action === 'seek' ? 'pointer' : 'ew-resize'
    } else if (!drag.file) {
      drag.moved ||= isRangeDrag(drag.x,event.clientX)
      drag.time = hover * duration()
      if (!drag.range) onSeek(drag.time)
    }
    refresh()
  })
  canvas.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.id) return
    const { anchor,range,right,action,moved } = drag
    if (action === 'seek') renderedAt = -1
    drag = null
    if (!duration()) return
    const time = position(event) * duration()
    if (right && !moved) onRange(...nextAudioRange(start,end,time,.04))
    else if (!range || (!moved && action !== 'range')) onPlayFrom(time)
    else {
      const selection = orderedAudioRange(anchor,time,.04)
      if (selection) onRange(...selection)
    }
    refresh()
  })
  canvas.addEventListener('pointerleave', () => { hover = null; refresh() })
  window.addEventListener('pointerup', event => {
    if (drag?.file && drag.id === event.pointerId) cancelDrag()
  })
  canvas.addEventListener('pointercancel', cancelDrag)
  window.addEventListener('blur', cancelDrag)
  canvas.addEventListener('lostpointercapture', () => { if (drag) cancelDrag() })
  canvas.addEventListener('contextmenu', event => event.preventDefault())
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
  function visibilityChanged() {
    cancelAnimationFrame(frame)
    frame = last = 0
    refresh()
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  const stopVisibility = window.localPlayer.onSignalVisibility(value => {
    visible = value
    visibilityChanged()
  })
  reduced.addEventListener('change', () => { renderedAt = -1; refresh() })
  palette()
  const theme = new MutationObserver(palette)
  theme.observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] })
  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  observer.observe(meter)
  window.addEventListener('resize', resize)
  window.addEventListener('pagehide', () => {
    cancelAnimationFrame(frame)
    stopVisibility()
    tide.destroy()
    observer.disconnect()
    theme.disconnect()
    if (context) void context.close().catch(() => {})
  }, { once: true })
  resize()

  return {
    load(values, duration) {
      peaks = values || []
      tide.setData(peaks)
      seconds = Number.isFinite(duration) && duration > 0 ? duration : 0
      dirty = true
      refresh()
    },
    setMode(value) {
      mode = value === 'spectrum' ? value : 'waveform'
      refresh()
    },
    setBlend(value) {
      blend = clamp(value)
      refresh()
    },
    setRange(a, b) { start = a; end = b; refresh() },
    retarget(path) { file = path },
    reset(path) {
      file = path
      trackInk = path ? trackPalette(path) : undefined
      if (trackInk) {
        canvas.dataset.palette = trackInk.id
        waveBlend.style.setProperty('--blend-ink', 'linear-gradient(90deg,' + trackInk.dark.join(',') + ')')
        waveBlend.style.setProperty('--blend-halo', trackInk.dark[2])
      } else {
        delete canvas.dataset.palette
        waveBlend.style.removeProperty('--blend-ink')
        waveBlend.style.removeProperty('--blend-halo')
      }
      canvas.draggable = !!file
      peaks = []
      bands.fill(0)
      tide.setData(peaks)
      seconds = 0
      drag = hover = start = end = null
      dirty = true
      refresh()
    },
  }
}
