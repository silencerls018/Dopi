import { analyzeTide, createTideRenderer } from '../../resources/music-workbench/local-player/ui/lightTide.mjs'
import type { TidePalette } from '../../resources/music-workbench/local-player/ui/strip.mjs'
import { AUDIO_WAVEFORM_POINT_LIMIT, cacheAudioWaveform, cachedAudioWaveform, type AudioWaveformPeaks } from './audioWaveformCache'
import { queueAudioWaveform } from './audioWaveformQueue'

// Match the 8 kHz decode, bin boundaries and precision used by the trim editor.
// Both views can consume a cached clip, without retaining the full PCM or decoding twice.
export function playbackPeaks(buffer: AudioBuffer): number[][] {
  const bins = AUDIO_WAVEFORM_POINT_LIMIT
  const stride = buffer.length / bins
  return Array.from({ length: Math.min(buffer.numberOfChannels, 2) }, (_, channel) => {
    const samples = buffer.getChannelData(channel)
    return Array.from({ length: bins }, (_, i) => {
      let peak = 0
      const last = Math.min(samples.length, Math.ceil((i + 1) * stride))
      for (let j = Math.floor(i * stride); j < last; j++) {
        if (Math.abs(samples[j]) > Math.abs(peak)) peak = samples[j]
      }
      return Math.round(peak * 1e8) / 1e8
    })
  })
}

export function loadPlaybackWaveform(url: string, duration: number, signal: AbortSignal) {
  const cached = cachedAudioWaveform(url)
  if (cached) return Promise.resolve(cached)
  return queueAudioWaveform(async () => {
    signal.throwIfAborted()
    const value = cachedAudioWaveform(url)
    if (value) return value
    // A stalled remote preview must not hold up other clips in the shared queue.
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]) })
    if (!response.ok) throw new Error('Waveform unavailable')
    const bytes = await response.arrayBuffer()
    signal.throwIfAborted()
    const decoded = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes)
    signal.throwIfAborted()
    const seconds = Number.isFinite(duration) && duration > 0 ? duration : decoded.duration
    const padding = decoded.numberOfChannels <= 2 ? Math.abs(decoded.duration - seconds) : Infinity
    return cacheAudioWaveform(url, playbackPeaks(decoded), seconds, padding, analyzeTide(decoded))
  })
}

// Animation is independent of React renders. Never attach a MediaElementSource to playback:
// remote audio, decoder failures and performance mode must all keep native audio available.
export function attachPlaybackTide(canvas: HTMLCanvasElement, media: HTMLAudioElement, data: AudioWaveformPeaks, immersive: boolean, palette?: TidePalette) {
  const renderer = createTideRenderer(canvas)
  renderer.setData(data.peaks[0], data.tide)
  const root = document.documentElement
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const track = canvas.closest('.audio-waveform-track')
  let inView = false, frame = 0, still = false, lastTime = -1
  let width = 0, height = 0
  const cancel = () => { if (frame) cancelAnimationFrame(frame); frame = 0 }
  const draw = () => {
    if (!width || !height || !inView || document.hidden) return
    const seconds = media.currentTime
    renderer.draw(seconds, data.duration, { still, hold: !!track?.hasAttribute('data-seeking') })
    lastTime = seconds
  }
  const tick = () => {
    frame = 0
    if (!inView || document.hidden || !width || !height) return
    if (lastTime !== media.currentTime) draw()
    if (!still && !media.paused && !media.ended && !media.error) frame = requestAnimationFrame(tick)
  }
  const refresh = () => { cancel(); lastTime = -1; tick() }
  const update = () => {
    if (media.paused || still || !frame) refresh()
  }
  const resize = () => {
    width = canvas.clientWidth
    height = canvas.clientHeight
    const performance = root.dataset.canvasPerformance === 'true'
    still = motion.matches || performance
    const light = !immersive && root.dataset.mantineColorScheme !== 'dark'
    const pixelRatio = performance ? 1 : immersive ? window.devicePixelRatio : Math.max(2, window.devicePixelRatio)
    renderer.resize(width, height, { compact: !immersive, pixelRatio, light, palette })
    refresh()
  }
  const visible = new IntersectionObserver(entries => {
    inView = !!entries.at(-1)?.isIntersecting
    refresh()
  })
  visible.observe(canvas)
  const size = new ResizeObserver(resize)
  size.observe(canvas)
  const theme = new MutationObserver(resize)
  theme.observe(root, { attributes: true, attributeFilter: ['data-mantine-color-scheme', 'data-canvas-performance'] })
  const events = ['playing', 'pause', 'ended', 'seeked', 'seeking', 'timeupdate', 'error']
  for (const name of events) media.addEventListener(name, update)
  document.addEventListener('visibilitychange', refresh)
  motion.addEventListener('change', resize)
  window.addEventListener('resize', resize)
  resize()
  return () => {
    cancel()
    for (const name of events) media.removeEventListener(name, update)
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('resize', resize)
    motion.removeEventListener('change', resize)
    visible.disconnect()
    size.disconnect()
    theme.disconnect()
    renderer.destroy()
  }
}
