// System controls can appear on the lock screen. Never pass the file URL,
// containing folder, recursive search result or a tag containing a local path.
function publicTag(value) {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return /file:|[a-z]:[/\\]|\\|(?:^|\s|[=(])\/\S|\.\.\//i.test(text) ? '' : text
}

export function bindMediaSession(audio, controls, host = globalThis) {
  const session = host.navigator?.mediaSession
  if (!session) return () => {}

  let active = false
  let disposed = false
  const events = ['play', 'playing', 'pause', 'ended', 'emptied', 'error',
    'loadedmetadata', 'durationchange', 'ratechange', 'seeked']
  function sync() {
    const { currentTime, duration, playbackRate } = audio
    try {
      session.playbackState = !active ? 'none' : audio.paused || audio.ended || audio.error ? 'paused' : 'playing'
    } catch { /* Playback state is optional on older hosts. */ }
    try {
      // The system clock interpolates while playing. Refresh on discontinuities
      // (including A/B restarts) instead of publishing a position every frame.
      if (!active || !Number.isFinite(duration) || duration <= 0 || !Number.isFinite(currentTime)) {
        session.setPositionState?.()
      } else {
        session.setPositionState?.({
          duration, position: Math.max(0, Math.min(duration, currentTime)),
          playbackRate: Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1,
        })
      }
    } catch { /* Some hosts expose media keys but no position control. */ }
  }

  function skip(direction, offset) {
    const step = Number.isFinite(offset) && offset > 0 ? offset : 5
    controls.seek(audio.currentTime + direction * step)
  }
  const handlers = {
    play: () => { if (audio.paused) controls.play() },
    pause: controls.pause,
    stop: controls.stop,
    previoustrack: () => controls.adjacent(-1),
    nexttrack: () => controls.adjacent(1),
    seekbackward: details => skip(-1, details?.seekOffset),
    seekforward: details => skip(1, details?.seekOffset),
    seekto: details => { if (Number.isFinite(details?.seekTime)) controls.seek(details.seekTime) },
  }
  function enable(value) {
    if (active === value) return
    active = value
    for (const [action, handler] of Object.entries(handlers)) {
      try { session.setActionHandler(action, active ? handler : null) }
      catch { /* Each action has independent platform support. */ }
    }
    for (const event of events) {
      if (active) audio.addEventListener(event, sync)
      else audio.removeEventListener(event, sync)
    }
  }

  function show(item, metadata = {}) {
    if (disposed || (!item && !active)) return
    enable(Boolean(item))
    try {
      session.metadata = item && host.MediaMetadata ? new host.MediaMetadata({
        title: publicTag(metadata.title) || publicTag(item.name?.split(/[/\\]/).pop()),
        artist: publicTag(metadata.artist),
        album: publicTag(metadata.album),
      }) : null
    } catch { /* Transport remains usable without a metadata implementation. */ }
    sync()
  }
  host.addEventListener('pagehide', () => {
    show(null)
    disposed = true
  }, { once: true })
  return show
}
