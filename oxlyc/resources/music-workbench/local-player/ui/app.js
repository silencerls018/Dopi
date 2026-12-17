;(() => {
  const $ = id => document.getElementById(id)
  const audio = $('audio'), canvas = $('waveform'), api = window.localPlayer
  let language = localStorage.getItem('language') === 'en' ? 'en' : 'zh'
  const t = key => window.playerLabels[key]?.[language === 'zh' ? 0 : 1] || key
  const state = { item:null, queue:[], metadata:{}, message:'', mode:'waveform', start:null, end:null }
  let revision = 0, selection = 0, wantsPlay = false, retrying = false, loopTimer
  const browser = window.createAudioBrowser({ t, clock, status, play, choose, current: () => state.item?.path })
  const signal = window.createAudioSignal({ audio, canvas, meter:$('meter'), onSeek:seek, onRange:setRange })

  function tip(id,key) {
    $(id).title = t(key)
    $(id).setAttribute('aria-label',t(key))
  }
  function status(key, error = false) {
    state.message = key
    $('status').textContent = t(key)
    $('status').classList.toggle('error',error)
  }
  function clock(seconds, fraction = false) {
    const total = Math.max(0,Number.isFinite(seconds) ? seconds : 0)
    const pair = value => String(Math.floor(value)).padStart(2,'0')
    const h = total >= 3600 ? Math.floor(total / 3600) + ':' : ''
    return h + pair(total / 60 % 60) + ':' + pair(total % 60) + (fraction ? '.' + Math.floor(total * 10) % 10 : '')
  }
  function updateClock() {
    $('currentTime').textContent = clock(audio.currentTime,true)
    $('duration').textContent = '/ ' + clock(audio.duration || state.metadata.duration,true)
    $('setA').disabled = $('setB').disabled = !Number.isFinite(audio.duration) || !audio.duration
  }
  function updateTrack() {
    const { item, metadata } = state
    $('trackTitle').textContent = item?.name || t('player')
    $('trackTitle').title = item?.path || ''
    const { artist, album, title, sampleRate, channels, bitrate } = metadata
    $('trackInfo').textContent = item ? [artist, title, album, item.ext?.toUpperCase(),
      sampleRate && (sampleRate / 1000) + ' kHz', channels && channels + ' ' + t('channels'),
      bitrate && Math.round(bitrate) + ' kbps'].filter(Boolean).join('  ·  ') : t('idle')
    $('trackInfo').title = $('trackInfo').textContent
    $('reveal').disabled = $('stop').disabled = !item
    const pending = canvas.dataset.state === 'loading'
    $('emptySignal').textContent = !item ? t('drop') : state.mode === 'spectrum' ? ''
      : pending ? t('analyzing') : canvas.dataset.state === 'failed' ? t('noWave') : ''
    updateClock()
  }
  function updatePlayback() {
    $('play').setAttribute('aria-pressed',String(!audio.paused))
    tip('play',audio.paused ? 'play' : 'pause')
    clearInterval(loopTimer)
    if (!audio.paused && state.end != null) loopTimer = setInterval(enforceLoop, 16)
  }
  function updateVolume() {
    const value = audio.muted ? 0 : Math.round(audio.volume * 100)
    $('volume').value = value
    $('level').textContent = value + '%'
    $('mute').setAttribute('aria-pressed', String(value === 0))
    tip('mute',value ? 'mute' : 'unmute')
  }
  function setLanguage(value) {
    language = value === 'en' ? 'en' : 'zh'
    $('language').value = language
    localStorage.setItem('language',language)
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN'
    document.title = t('player')
    for (const el of document.querySelectorAll('[data-label]')) el.textContent = t(el.dataset.label)
    for (const el of document.querySelectorAll('[data-tip]')) tip(el.id,el.dataset.tip)
    updateTrack()
    updatePlayback()
    updateVolume()
    status(state.message,$('status').classList.contains('error'))
    browser.translate()
  }
  function setRange(a,b) {
    if (a != null && b != null && b - a < 0.04) { status('invalidRange',true); return }
    state.start = a
    state.end = b
    signal.setRange(a,b)
    $('setA').setAttribute('aria-pressed',String(a != null))
    $('setB').setAttribute('aria-pressed',String(b != null))
    $('clearRange').disabled = a == null
    $('rangeInfo').textContent = a == null ? '' : 'A  ' + clock(a,true) + (b == null ? '' : '   –   B  ' + clock(b,true))
    if (a != null && b != null) audio.currentTime = a
    if (state.message === 'invalidRange') status('')
    updatePlayback()
  }
  function seek(seconds) {
    if (!Number.isFinite(audio.duration)) return
    if (state.end != null && (seconds < state.start || seconds >= state.end)) setRange(null,null)
    audio.currentTime = Math.max(0,Math.min(seconds,audio.duration))
    updateClock()
  }
  function enforceLoop() {
    if (state.end != null && audio.currentTime >= state.end && !audio.seeking) audio.currentTime = state.start
  }
  function pause() {
    selection++
    wantsPlay = false
    audio.pause()
  }
  function stop() {
    pause()
    setRange(null,null)
    if (audio.getAttribute('src')) audio.currentTime = 0
    updateClock()
  }
  function resume() {
    wantsPlay = true
    const token = revision
    audio.play().catch(error => {
      if (token === revision && wantsPlay && error.name !== 'AbortError' && !audio.error) status('failed',true)
    })
  }
  async function source(token, force = false) {
    retrying = force
    try {
      const media = await api.media(state.item.path,force)
      if (token !== revision) return
      audio.src = media.url
      audio.playbackRate = Number($('speed').value)
      if (wantsPlay) resume()
    } catch {
      if (token === revision) {
        wantsPlay = false
        status('failed',true)
      }
    }
  }
  function play(item, queue = browser.files()) {
    if (!item) return
    selection++
    const token = ++revision
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    wantsPlay = true
    state.item = item
    state.queue = queue
    state.metadata = {}
    signal.reset()
    setRange(null,null)
    canvas.dataset.state = 'loading'
    status('')
    updateTrack()
    browser.update(true)
    void source(token)
    api.analyze(item.path).then(result => {
      if (token !== revision) return
      state.metadata = result
      if (result.duration) item.duration = result.duration
      item.artist = result.artist
      item.title = result.title
      signal.load(result.peaks,result.duration)
      canvas.dataset.state = result.peaks?.length ? 'ready' : 'failed'
      browser.update()
      updateTrack()
    }).catch(() => {
      if (token !== revision) return
      canvas.dataset.state = 'failed'
      updateTrack()
    })
  }
  function toggle() {
    if (!state.item) {
      const files = browser.files()
      if (files.length) play(files[0])
      else void choose('file')
    } else if (!audio.paused || wantsPlay && !audio.getAttribute('src')) pause()
    else if (audio.error || !audio.getAttribute('src')) play(state.item,state.queue)
    else resume()
  }
  function adjacent(step, auto = false) {
    const files = browser.files()
    const mode = $('mode').value
    const queue = files.some(file => file.path === state.item?.path) ? files : state.queue.length ? state.queue : files
    if (!queue.length) return
    const index = queue.findIndex(file => file.path === state.item?.path)
    let next = index < 0 ? step > 0 ? 0 : queue.length - 1 : index + step
    if (mode === 'shuffle' && index >= 0 && queue.length > 1) next = index + 1 + Math.floor(Math.random() * (queue.length-1))
    if (auto && (mode === 'single' || mode === 'sequence' && next >= queue.length)) {
      wantsPlay = false
      return
    }
    play(queue[(next + queue.length) % queue.length],queue)
  }
  audio.onended = () => {
    if (state.end != null || $('mode').value === 'one') {
      audio.currentTime = state.end == null ? 0 : state.start
      resume()
    } else adjacent(1,true)
  }
  audio.onplay = audio.onpause = updatePlayback
  audio.ontimeupdate = () => { enforceLoop(); updateClock() }
  audio.ondurationchange = updateClock
  audio.onerror = () => {
    if (!audio.error || !state.item || !audio.getAttribute('src')) return
    if (!retrying) void source(revision,true)
    else { wantsPlay = false; status('failed',true) }
  }
  async function openFile(path) {
    const ticket = ++selection
    const at = Math.max(path.lastIndexOf('\\'),path.lastIndexOf('/'))
    const directory = await browser.load(path.slice(0,at + 1))
    if (!directory || ticket !== selection) return
    const file = directory.files.find(item => item.path === path) ||
      directory.files.find(item => item.name === path.slice(at + 1)) ||
      (path.includes('\\') && directory.files.find(item => item.path.toLowerCase() === path.toLowerCase()))
    if (file) play(file)
    else status('unavailable',true)
  }
  async function choose(kind) {
    try {
      const path = await api.choose(kind,language)
      if (!path) return
      if (kind === 'file') await openFile(path)
      else await browser.load(path)
    } catch { status('unavailable',true) }
  }
  $('language').onchange = () => setLanguage($('language').value)
  if (api.createShortcut) {
    const shortcut = $('createShortcut')
    shortcut.hidden = false
    shortcut.onclick = async () => {
      $('shortcuts').hidePopover()
      shortcut.disabled = true
      try {
        const result = await api.createShortcut(language)
        if (result.ok) status('shortcutReady')
        else status(result.code === 'conflict' ? 'shortcutConflict' : 'shortcutFailed', true)
      } catch { status('shortcutFailed', true) }
      finally { shortcut.disabled = false }
    }
  }
  $('openFile').onclick = () => choose('file')
  $('openFolder').onclick = () => choose('folder')
  $('play').onclick = toggle
  $('stop').onclick = stop
  $('prev').onclick = () => adjacent(-1)
  $('next').onclick = () => adjacent(1)
  $('reveal').onclick = () => api.reveal(state.item.path).catch(() => status('unavailable',true))
  $('setA').onclick = () => setRange(audio.currentTime,null)
  $('setB').onclick = () => setRange(state.start ?? 0,audio.currentTime)
  $('clearRange').onclick = () => setRange(null,null)
  for (const mode of ['waveform','spectrum']) $(mode+'Mode').onclick = () => {
    state.mode = mode
    signal.setMode(mode)
    for (const item of ['waveform','spectrum']) $(item+'Mode').setAttribute('aria-pressed', String(item === mode))
    updateTrack()
  }
  $('volume').oninput = () => {
    audio.volume = Number($('volume').value) / 100
    audio.muted = false
    localStorage.setItem('volume',audio.volume)
    updateVolume()
  }
  $('mute').onclick = () => {
    if (!audio.volume) {
      audio.volume = .8
      audio.muted = false
      localStorage.setItem('volume',audio.volume)
    }
    else audio.muted = !audio.muted
    updateVolume()
  }
  $('speed').onchange = () => { audio.playbackRate = Number($('speed').value) }
  $('mode').onchange = () => localStorage.setItem('mode',$('mode').value)
  document.addEventListener('keydown',event => {
    if (event.isComposing || event.altKey || $('shortcuts').matches(':popover-open')) return
    const key = event.key.toLowerCase()
    if (event.ctrlKey || event.metaKey) {
      if (key === 'o') void choose(event.shiftKey ? 'folder' : 'file')
      else if (key === 'f') { $('search').focus(); $('search').select() }
      else return
    } else {
      if (event.target.closest('select, input')) return
      if (event.repeat && [' ', 's', 'm', 'a', 'b'].includes(key)) { event.preventDefault(); return }
      if (key === ' ') toggle()
      else if (key === 'arrowleft' || key === 'arrowright') seek(audio.currentTime + (key === 'arrowleft' ? -5 : 5))
      else if (key === 'arrowup' || key === 'arrowdown') adjacent(key === 'arrowup' ? -1 : 1)
      else if (key === 'a') $('setA').click()
      else if (key === 'b') $('setB').click()
      else if (key === 's') stop()
      else if (key === 'm') $('mute').click()
      else if (key === 'escape') setRange(null,null)
      else return
    }
    event.preventDefault()
  })
  document.addEventListener('dragover',event => {
    event.preventDefault()
    if (event.dataTransfer.types.includes('Files')) $('dropZone').hidden = false
  })
  document.addEventListener('dragleave',event => {
    if (!event.relatedTarget) $('dropZone').hidden = true
  })
  document.addEventListener('drop',async event => {
    event.preventDefault()
    $('dropZone').hidden = true
    try {
      const target = await api.drop(event.dataTransfer.files[0])
      if (target?.kind === 'file') return await openFile(target.path)
      if (target?.kind === 'folder') return await browser.load(target.path)
    } catch { /* Report unsupported drops below. */ }
    status('unsupported',true)
  })
  $('mode').value = localStorage.getItem('mode') || 'sequence'
  if (!$('mode').value) $('mode').value = 'sequence'
  const volume = Number(localStorage.getItem('volume') ?? .8)
  audio.volume = volume >= 0 && volume <= 1 ? volume : .8
  setRange(null,null)
  setLanguage(language)
  api.onCommand(command => {
    if (command.language && command.language !== language) setLanguage(command.language)
    if (command.action === 'file') void openFile(command.path)
    if (command.action === 'folder') void browser.load(command.path)
    if (command.action === 'toggle') toggle()
    if (command.action === 'stop') stop()
    if (command.action === 'pause') pause()
  })
  void browser.init()
})()
