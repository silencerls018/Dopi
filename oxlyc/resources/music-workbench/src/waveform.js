/* global byId, playMusicAudio, bindPlaybackOptions, drawMusicListTide, currentListPalette, musicGlass */
import { TIDE_PALETTES as palettes } from '../local-player/ui/strip.mjs'
// One waveform implementation for the shared dock and the local library rows.
// The existing media elements are still the sole playback clock and seek targets.
window.musicLibraryPreviews = (() => {
  const dock = byId('playbackDock')
  const players = [byId('candidatePlayer'), byId('player')]
  const library = new Map(), cache = new Map()
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const clock = seconds => Math.floor(seconds / 60) + ':' + Math.floor(seconds % 60).toString().padStart(2, '0')
  const clamp = (n, max) => Math.max(0, Math.min(max, n))
  let tide, decodeQueue = Promise.resolve(), libraryQueue = Promise.resolve()

  const preferenceKey = 'music-maker:listDisplay'
  let flow = true, multi = true
  try {
    const saved = JSON.parse(localStorage.getItem(preferenceKey))
    flow = saved?.display !== 'original'
    multi = saved?.colors !== 'default'
  } catch { /* Keep the defaults if the saved view is unreadable. */ }
  const isTide = () => flow
  // Let a recurring family flow back in the opposite direction while keeping
  // the four curated ranges unchanged. Never reroll hues on playback or resize.
  const sequence = palettes.concat(palettes.map(ink => ({
    ...ink, dark: ink.dark.slice().reverse(), light: ink.light.slice().reverse(),
  })))
  const palette = index => flow && multi ? sequence[index % sequence.length] : undefined
  function applyColors(element, colors) {
    element.dataset.palette = colors?.id || 'default'
    if (colors) {
      element.style.setProperty('--song-hue', 'linear-gradient(125deg,' + colors.dark.join(',') + ')')
      element.style.setProperty('--song-light', colors.light[2])
      element.style.setProperty('--song-dark', colors.dark[2])
      element.style.setProperty('--song-start', colors.dark[0])
      element.style.setProperty('--song-end', colors.dark[4])
    } else {
      for (const key of ['--song-hue', '--song-light', '--song-dark', '--song-start', '--song-end']) element.style.removeProperty(key)
    }
  }
  const controls = []
  function syncDisplay() {
    for (const group of controls) {
      group.querySelector('[data-colors]').parentElement.hidden = !flow
      for (const button of group.querySelectorAll('button')) {
        const active = button.dataset.display ? button.dataset.display === (flow ? 'tide' : 'original')
          : button.dataset.colors === (multi ? 'multi' : 'default')
        button.setAttribute('aria-pressed', String(active))
      }
    }
    for (const entry of library.values()) entry.updateView()
  }
  for (const heading of document.querySelectorAll('#musicResults > .results-heading, #favoritesPage > .results-heading, #libraryHeading')) {
    const group = byId('musicListDisplay').content.firstElementChild.cloneNode(true)
    heading.insertBefore(group, heading.querySelector('.music-sort'))
    controls.push(group)
    group.addEventListener('click', event => {
      const button = event.target.closest('button')
      if (!button || button.getAttribute('aria-pressed') === 'true') return
      if (button.dataset.display) flow = button.dataset.display === 'tide'
      else multi = button.dataset.colors === 'multi'
      try {
        localStorage.setItem(preferenceKey, JSON.stringify({ display: flow ? 'tide' : 'original', colors: multi ? 'multi' : 'default' }))
      } catch { /* The choice still applies to this window. */ }
      syncDisplay()
      document.dispatchEvent(new Event('music-list-display'))
    })
  }
  syncDisplay()

  async function readWaveform(source, signal) {
    if (cache.has(source)) return cache.get(source)
    const fetchUrl = new URL(source)
    if (fetchUrl.protocol === 'music-preview:') fetchUrl.searchParams.set('waveform', '1')
    const response = await fetch(fetchUrl.href, { signal })
    if (!response.ok) throw new Error('unavailable')
    const limit = 32 * 1024 * 1024
    const reader = response.body.getReader(), chunks = []
    let length = 0
    try {
      if (Number(response.headers.get('content-length')) > limit) throw new Error('large')
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        length += value.byteLength
        if (length > limit) throw new Error('large')
        chunks.push(value)
      }
    } finally { await reader.cancel().catch(() => {}) }

    // Serialize decoding and release the PCM immediately. Light Tide reuses those
    // same decoded samples for the three frequency bands, including on cache hits.
    const job = decodeQueue.then(async () => {
      signal.throwIfAborted()
      if (cache.has(source)) return cache.get(source)
      tide ??= await import('../local-player/ui/lightTide.mjs')
      const bytes = new Uint8Array(length)
      let offset = 0
      for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length }
      const audio = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(bytes.buffer)
      signal.throwIfAborted()
      const peaks = new Float32Array(1024)
      for (let channel = 0; channel < Math.min(2, audio.numberOfChannels); channel++) {
        const samples = audio.getChannelData(channel)
        for (let i = 0; i < samples.length; i++) {
          const slot = Math.floor(i * peaks.length / samples.length)
          peaks[slot] = Math.max(peaks[slot], Math.abs(samples[i]))
        }
      }
      const value = { peaks, duration: audio.duration, profile: tide.analyzeTide(audio) }
      cache.set(source, value)
      while (cache.size > 12) cache.delete(cache.keys().next().value)
      return value
    })
    decodeQueue = job.catch(() => {})
    return job
  }

  function createStrip(host, local, index) {
    const root = host.querySelector('.music-waveform'), canvas = root.querySelector('canvas')
    const status = root.querySelector('.waveform-status'), time = host.querySelector('.waveform-time')
    const paint = canvas.getContext('2d')
    const label = document.createElement('span')
    label.className = 'music-seek-time'
    label.setAttribute('aria-hidden', 'true')
    label.hidden = true
    root.append(label)
    const lifetime = new AbortController(), options = { signal: lifetime.signal }
    let media, url = '', envelope, controller, renderer, pointer, frame = 0, last = 0
    let width = 0, height = 0, visible = false, light, ratio, played, unplayed, colors
    const ink = () => local ? palette(index) : flow && multi && media === players[0] ? currentListPalette() : undefined
    const duration = () => Number.isFinite(media?.duration) && media.duration > 0 ? media.duration : envelope?.duration || 0
    function draw() {
      if (!visible || !width || !height || document.hidden || (local && !flow)) return
      const total = duration(), now = clamp(media?.currentTime || 0, total)
      const value = String(Math.min(total, Math.floor(now * 10) / 10))
      if (root.getAttribute('aria-valuemax') !== String(total) || root.getAttribute('aria-valuenow') !== value) {
        const text = clock(now) + ' / ' + clock(total)
        root.setAttribute('aria-valuemax', String(total))
        root.setAttribute('aria-valuenow', value)
        root.setAttribute('aria-valuetext', text)
        root.setAttribute('aria-disabled', String(!total))
        if (time.textContent !== text) time.textContent = text
      }
      if (renderer && envelope) {
        renderer.draw(now, total, { still: motion.matches, hold: pointer != null, cursor: !local || now > 0 || !media.paused })
        if (!local && media === players[0] && typeof drawMusicListTide === 'function') {
          drawMusicListTide(envelope, now, total, motion.matches, pointer != null)
        }
      } else {
        // Seeking stays available while decoding or if a file is too large.
        paint.setTransform(ratio, 0, 0, ratio, 0, 0)
        paint.globalCompositeOperation = 'source-over'
        paint.globalAlpha = 1
        paint.clearRect(0, 0, width, height)
        paint.fillStyle = unplayed; paint.fillRect(0, height / 2 - 1, width, 2)
        if (total) { paint.fillStyle = played; paint.fillRect(0, height / 2 - 1, width * now / total, 2) }
      }
    }
    function isLive() {
      return (!local || flow) && visible && envelope && media && !media.paused && !media.ended && !media.error && media.readyState >= 2 && !motion.matches && !document.hidden
    }
    function tick(timestamp) {
      frame = 0
      if (!isLive()) return
      if (timestamp - last > 15) { draw(); last = timestamp }
      frame = requestAnimationFrame(tick)
    }
    function refresh() {
      cancelAnimationFrame(frame)
      frame = 0
      draw()
      if (isLive()) frame = requestAnimationFrame(tick)
    }
    function resize() {
      const box = root.getBoundingClientRect()
      width = box.width; height = box.height
      ratio = Math.min(3, Math.max(1.5, window.devicePixelRatio || 1))
      light = document.documentElement.dataset.theme !== 'dark'
      colors = ink()
      if (!local) applyColors(dock, colors)
      const style = getComputedStyle(root)
      played = (light ? colors?.light : colors?.dark)?.[2] || style.getPropertyValue('--accent')
      unplayed = style.getPropertyValue('--wave-rest')
      if (envelope) renderer.resize(width, height, { compact: true, light, pixelRatio: ratio, palette: colors })
      else { canvas.width = Math.round(width * ratio); canvas.height = Math.round(height * ratio) }
      refresh()
    }
    async function load(source, signal) {
      if (signal.aborted) return
      try {
        const value = await readWaveform(source, AbortSignal.any([signal, AbortSignal.timeout(30000)]))
        if (signal.aborted) return
        renderer ??= tide.createTideRenderer(canvas)
        renderer.setData(value.peaks, value.profile)
        envelope = value
        root.dataset.state = 'ready'
        status.textContent = ''
        resize()
      } catch {
        if (signal.aborted) return
        envelope = null
        root.dataset.state = 'unavailable'
        status.textContent = '波形暂不可用，可继续拖动进度'
        root.title = status.textContent
        refresh()
      }
    }
    function sync() {
      const next = local || players[dock.dataset.mode === 'generated' ? 1 : 0]
      const source = next.getAttribute('src') && (local || !dock.classList.contains('hidden')) ? next.src : ''
      if (next === media && source === url) {
        if (ink() !== colors) resize()
        else refresh()
        return
      }
      media = next; url = source
      controller?.abort()
      controller = new AbortController()
      const { signal } = controller
      pointer = null; label.hidden = true
      envelope = null
      root.dataset.state = source ? 'loading' : 'idle'
      status.textContent = source ? '正在读取波形…' : '选择音乐后显示波形'
      root.removeAttribute('title')
      root.setAttribute('aria-description', '点击或拖动声纹定位 · 方向键微调 · 空格播放/暂停')
      if (source) {
        if (local && !cache.has(source)) {
          // Browsing a folder must not fetch twenty large audio files at once.
          libraryQueue = libraryQueue.then(() => load(source, signal))
        } else void load(source, signal)
      }
      resize()
    }
    function seek(seconds) {
      if (!media || !duration()) return
      media.currentTime = clamp(seconds, duration())
      draw()
    }
    function showPosition(event) {
      const box = root.getBoundingClientRect()
      if (!duration() || !box.width) return
      const x = clamp(event.clientX - box.left, box.width)
      const seconds = x / box.width * duration()
      label.textContent = clock(seconds)
      label.style.left = x + 'px'
      label.hidden = false
      if (pointer === event.pointerId) seek(seconds)
    }
    root.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !event.isPrimary || !duration()) return
      pointer = event.pointerId
      root.setPointerCapture(pointer)
      showPosition(event)
    })
    root.addEventListener('pointermove', showPosition)
    root.addEventListener('pointerup', event => {
      if (event.pointerId === pointer) { showPosition(event); root.releasePointerCapture(pointer) }
    })
    root.addEventListener('pointerleave', () => { if (pointer == null) label.hidden = true })
    root.addEventListener('lostpointercapture', () => { pointer = null; label.hidden = true; refresh() })
    root.addEventListener('keydown', event => {
      const now = media?.currentTime || 0
      const target = event.key === 'Home' ? 0 : event.key === 'End' ? duration() : ['ArrowRight', 'ArrowUp'].includes(event.key) ? now + 5 : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? now - 5 : null
      if (target !== null) { event.preventDefault(); seek(target) }
      if (event.code === 'Space' && media?.getAttribute('src')) {
        event.preventDefault()
        if (!event.repeat) toggle(media)
      }
    })
    const sources = new MutationObserver(sync)
    for (const player of local ? [local] : players) {
      sources.observe(player, { attributes: true, attributeFilter: ['src'] })
      for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'playing', 'waiting', 'pause', 'seeked', 'ended', 'emptied', 'error']) {
        player.addEventListener(event, () => { if (player === media) refresh() }, options)
      }
    }
    if (!local) sources.observe(dock, { attributes: true, attributeFilter: ['class', 'data-mode'] })
    const theme = new MutationObserver(resize)
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    const size = new ResizeObserver(resize)
    size.observe(root)
    const viewport = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      if (visible && local && flow && !media) { local.preload = 'metadata'; sync() }
      else refresh()
    })
    viewport.observe(root)
    document.addEventListener('visibilitychange', refresh, options)
    motion.addEventListener('change', refresh, options)
    if (!local) sync()
    function destroy() {
      controller?.abort(); lifetime.abort(); cancelAnimationFrame(frame)
      viewport.disconnect(); sources.disconnect(); theme.disconnect(); size.disconnect()
      renderer?.destroy()
    }
    function updateView() {
      if (flow) {
        resize()
        if (visible && !media) sync()
      } else {
        cancelAnimationFrame(frame)
        frame = 0
        if (!envelope) {
          controller?.abort()
          media = null
        }
      }
    }
    return { destroy, updateView, sync }
  }
  function toggle(audio) {
    if (audio.paused) void playMusicAudio(audio).catch(() => {})
    else audio.pause()
  }
  function clone(id) {
    const element = byId(id).cloneNode(true)
    element.removeAttribute('id')
    for (const child of element.querySelectorAll('[id]')) child.removeAttribute('id')
    return element
  }
  const nativeRows = new IntersectionObserver(entries => {
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting || !library.has(target)) continue
      target.preload = 'metadata'
      nativeRows.unobserve(target)
    }
  })
  function create(track, index, row) {
    const audio = document.createElement('audio')
    audio.preload = 'none'; audio.src = track.fileUrl
    audio.setAttribute('aria-label', track.name)
    const host = document.createElement('div')
    host.className = 'unified-transport library-transport'
    host.append(audio)
    musicGlass.watchLocal(row, audio, track.filePath || track.fileUrl)
    let strip
    function updateView() {
      const colors = palette(index)
      host.dataset.mode = flow ? 'tide' : 'original'
      applyColors(host, colors)
      applyColors(row, colors)
      // Keep the same element and playback clock. Native mode never needs the
      // extra waveform request or decoder, even on first opening a large folder.
      audio.controls = !flow
      audio.hidden = flow
      if (flow && !strip) strip = mountTransport(host, audio, track, index)
      else strip?.updateView()
      if (!flow) host.querySelector('.library-options:popover-open')?.hidePopover()
    }
    library.set(audio, { updateView, destroy: () => strip?.destroy() })
    nativeRows.observe(audio)
    updateView()
    return host
  }
  function mountTransport(host, audio, track, index) {
    const play = clone('musicPlayToggle'), root = clone('musicWaveform')
    const time = clone('musicWaveformTime'), speaker = clone('musicVolumeButton')
    root.querySelector('.music-seek-time')?.remove()
    root.dataset.state = 'idle'
    root.setAttribute('aria-label', track.name + ' · 音乐波形与播放进度')
    root.setAttribute('aria-valuemax', '0')
    root.setAttribute('aria-valuenow', '0')
    root.removeAttribute('aria-valuetext')
    root.setAttribute('aria-disabled', 'true')
    time.textContent = '0:00 / 0:00'
    play.disabled = false
    play.removeAttribute('aria-keyshortcuts')
    play.addEventListener('click', () => toggle(audio))
    const update = () => {
      play.dataset.playing = String(!audio.paused)
      play.title = (audio.paused ? '播放' : '暂停') + ' · ' + track.name
      play.setAttribute('aria-label', play.title)
    }
    audio.addEventListener('play', update)
    audio.addEventListener('pause', update)
    update()
    const popup = clone('musicPlaybackOptions')
    popup.classList.add('library-options')
    const speed = popup.querySelector('select')
    speed.prepend(new Option('0.25×', '0.25'))
    speed.insertBefore(new Option('1.75×', '1.75'), speed.lastElementChild)
    popup.querySelector('input[type=checkbox]').closest('label').remove()
    speaker.removeAttribute('popovertarget')
    speaker.classList.add('library-speaker')
    speaker.popoverTargetElement = popup
    bindPlaybackOptions(speaker, popup, [audio], () => audio)
    host.append(play, root, time, speaker, popup)
    return createStrip(host, audio, index)
  }
  function clear() {
    nativeRows.disconnect()
    document.querySelector('.library-options:popover-open')?.hidePopover()
    for (const [audio, entry] of library) {
      entry.destroy(); audio.pause(); audio.removeAttribute('src'); audio.load()
    }
    library.clear()
  }
  document.addEventListener('play', event => {
    if (!library.has(event.target) && !players.includes(event.target)) return
    for (const player of library.keys()) if (player !== event.target && !player.paused) player.pause()
    if (library.has(event.target)) for (const player of players) player.pause()
  }, true)
  const dockStrip = createStrip(dock.querySelector('.unified-transport'))
  const tracks = byId('libraryTracks')
  // A new search can replace the entire local list while it is playing.
  const observer = new MutationObserver(() => {
    if (tracks.classList.contains('hidden') && library.size) { clear(); tracks.replaceChildren() }
  })
  observer.observe(tracks, { attributes: true, attributeFilter: ['class'] })
  window.addEventListener('pagehide', () => { observer.disconnect(); dockStrip.destroy(); clear() }, { once: true })
  // Coalesce sorting, selection and collection updates. A paused player still
  // needs one repaint, without reloading the source or advancing its clock.
  let pending = false
  function syncDock() {
    if (pending) return
    pending = true
    queueMicrotask(() => { pending = false; dockStrip.sync() })
  }
  document.addEventListener('music-list-display', syncDock)
  document.addEventListener('music-candidate', syncDock)
  return { clear, create, isTide, palette, applyColors, syncDock, getTide: () => tide }
})()
