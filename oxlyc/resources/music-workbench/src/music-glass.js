/* exported musicGlass */
// Session-only: a track keeps its finish across replay, sorting and rebuilding
// the list. Only a playing track draws from the shuffled set, never a repaint.
const musicGlass = (() => {
  const assigned = new Map()
  const remaining = []
  let last
  function finishFor(key) {
    if (!assigned.has(key)) {
      if (!remaining.length) remaining.push('frost', 'silver', 'crystal')
      const choices = remaining.length > 1 ? remaining.filter(name => name !== last) : remaining
      const next = choices[Math.floor(Math.random() * choices.length)]
      remaining.splice(remaining.indexOf(next), 1)
      assigned.set(key, next)
    }
    last = assigned.get(key)
    return last
  }

  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  function reflect(event) {
    if (motion.matches) return
    const pane = event.currentTarget.querySelector('.music-glass')
    const box = pane.getBoundingClientRect()
    if (box.width) pane.style.setProperty('--glint', (28 + (event.clientX - box.x) * 36 / box.width) + '%')
  }
  function span(name) {
    const el = document.createElement('span')
    el.className = name
    return el
  }
  function mount(row) {
    const pane = span('music-glass')
    pane.setAttribute('aria-hidden', 'true')
    const sheet = span('glass-sheet')
    sheet.append(span('glass-etch'))
    pane.append(span('glass-haze'), sheet)
    row.append(pane)
    const label = span('song-playback')
    row.querySelector('.song-heading').append(label)
    row.addEventListener('pointermove', reflect)
  }
  function clear(row) {
    if (!row.dataset.playback) return
    row.removeEventListener('pointermove', reflect)
    row.querySelector('.music-glass')?.remove()
    row.querySelector('.song-playback')?.remove()
    delete row.dataset.playback
    delete row.dataset.glass
  }
  function sync(row, audio, key) {
    const playing = !!key && !audio.paused && !audio.ended && !audio.error
    const marker = row.querySelector('.result-play-icon')
    if (marker && !marker.parentElement.dataset.sourceOnly) {
      const button = marker.parentElement
      if (playing !== !!marker.firstElementChild) {
        if (playing) marker.replaceChildren(document.getElementById('songPauseIcon').content.cloneNode(true))
        else marker.textContent = '▷'
      }
      button.setAttribute('aria-pressed', String(playing))
    }
    if (!key || audio.error || audio.ended) { clear(row); return }
    // A selected but unplayed search result is not a paused recording.
    const ready = playing && audio.readyState >= 2
    const glass = ready ? finishFor(key) : assigned.get(key)
    if (!glass) { clear(row); return }
    const state = ready ? 'playing' : playing ? 'loading' : 'paused'
    if (row.dataset.playback === state && row.dataset.glass === glass) return
    if (!row.dataset.playback) mount(row)
    row.dataset.glass = glass
    row.dataset.playback = state
    row.querySelector('.song-playback').textContent = ready ? '播放中' : playing ? '加载中' : '已暂停'
  }
  function heading(title) {
    const el = span('song-heading')
    el.append(title)
    return el
  }
  function marker(sourceOnly = false) {
    const el = span('result-play-icon')
    el.setAttribute('aria-hidden', 'true')
    el.textContent = sourceOnly ? '↗' : '▷'
    return el
  }

  // All local rows have their own audio element, including the native view.
  // Only the last transport can keep its paused selection.
  function watchLocal(row, audio, key) {
    function update() {
      if (!row.isConnected) return
      if (!audio.paused) {
        for (const other of row.parentElement.querySelectorAll('.library-track[data-playback]')) {
          if (other !== row) clear(other)
        }
      } else if (!row.dataset.playback) return
      sync(row, audio, 'local:' + key)
    }
    for (const type of events) audio.addEventListener(type, update)
  }
  const events = ['play', 'playing', 'pause', 'waiting', 'ended', 'emptied', 'error']
  return { heading, marker, sync, watchLocal, events }
})()
