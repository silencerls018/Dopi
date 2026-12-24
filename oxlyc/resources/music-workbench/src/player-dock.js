/* global byId, generatedFilePath, updateCandidateControls, playMusicAudio */
/* exported bindPlaybackOptions */
const playbackDock = byId('playbackDock')
const transportPlayers = [byId('candidatePlayer'), byId('player')]
function activeMusicPlayer() { return transportPlayers[playbackDock.dataset.mode === 'generated' ? 1 : 0] }
// The dock shares volume and speed across both sources, but local rows are independent.
function bindPlaybackOptions(speaker, popup, targets, active) {
  const mute = popup.querySelector('.volume-setting button')
  const volume = popup.querySelector('input[type=range]'), output = popup.querySelector('output')
  const speed = popup.querySelector('select')
  const refresh = () => {
    const player = active()
    speaker.dataset.muted = String(player.muted || !player.volume)
    volume.value = String(player.muted ? 0 : player.volume)
    output.value = Math.round(Number(volume.value) * 100) + '%'
    mute.textContent = player.muted ? '取消静音' : '静音'
    mute.setAttribute('aria-label', mute.textContent)
    mute.setAttribute('aria-pressed', String(player.muted))
    speed.value = String(player.playbackRate)
  }
  mute.addEventListener('click', () => {
    const muted = !active().muted
    for (const player of targets) player.muted = muted
  })
  volume.addEventListener('input', () => {
    for (const player of targets) { player.volume = Number(volume.value); player.muted = false }
  })
  speed.addEventListener('change', () => {
    for (const player of targets) player.playbackRate = Number(speed.value)
  })
  for (const player of targets) {
    player.addEventListener('volumechange', refresh)
    player.addEventListener('ratechange', refresh)
  }
  function position() {
    const anchor = speaker.getBoundingClientRect(), box = popup.getBoundingClientRect()
    const top = anchor.top > box.height + 18 ? anchor.top - box.height - 10 : anchor.bottom + 8
    popup.style.left = Math.max(8, Math.min(innerWidth - box.width - 8, anchor.right - box.width)) + 'px'
    popup.style.top = Math.max(8, Math.min(innerHeight - box.height - 8, top)) + 'px'
  }
  popup.addEventListener('toggle', () => {
    if (popup.matches(':popover-open')) { position(); window.addEventListener('resize', position) }
    else window.removeEventListener('resize', position)
  })
  refresh()
  return refresh
}
const syncPlaybackOptions = bindPlaybackOptions(byId('musicVolumeButton'), byId('musicPlaybackOptions'), transportPlayers, activeMusicPlayer)
function refreshTransport() {
  const player = activeMusicPlayer(), playing = !player.paused && !player.ended
  byId('musicPlayToggle').disabled = !player.getAttribute('src')
  byId('musicPlayToggle').dataset.playing = String(playing)
  byId('musicPlayToggle').setAttribute('aria-label', playing ? '暂停' : '播放')
  syncPlaybackOptions()
  byId('continuousPlayback').disabled = playbackDock.dataset.mode === 'generated'
  updateCandidateControls()
}
async function toggleMusicPlayback() {
  const player = activeMusicPlayer()
  if (!player.getAttribute('src')) return
  if (!player.paused) player.pause()
  else await playMusicAudio(player).catch(() => {})
}
byId('musicPlayToggle').addEventListener('click', () => { void toggleMusicPlayback() })
for (const player of transportPlayers) {
  for (const event of ['play', 'pause', 'ended', 'emptied', 'loadedmetadata', 'error']) player.addEventListener(event, refreshTransport)
  player.addEventListener('play', () => {
    playbackDock.dataset.mode = player === byId('player') ? 'generated' : 'candidate'
    for (const other of transportPlayers) if (other !== player) other.pause()
    refreshPlaybackDock()
  })
}
function refreshPlaybackDock() {
  const hasGenerated = generatedFilePath && !byId('musicResult').classList.contains('hidden')
  const hasCandidate = !byId('candidateCard').classList.contains('hidden')
  const generated = hasGenerated && (playbackDock.dataset.mode === 'generated' || !hasCandidate)
  playbackDock.dataset.mode = generated ? 'generated' : 'candidate'
  playbackDock.classList.toggle('hidden', !generated && byId('candidateCard').classList.contains('hidden'))
  refreshTransport()
}
const dockObserver = new MutationObserver(refreshPlaybackDock)
for (const id of ['candidateCard', 'musicResult']) dockObserver.observe(byId(id), { attributes: true, attributeFilter: ['class'] })
new ResizeObserver(() => {
  document.documentElement.style.setProperty('--music-player-height', `${playbackDock.getBoundingClientRect().height}px`)
}).observe(playbackDock)
document.addEventListener('music-panel-changed', () => {
  byId('candidateDetails').open = false
  byId('searchPlan').open = false
  document.querySelector('.music-playback-options:popover-open')?.hidePopover()
  refreshPlaybackDock()
})
document.addEventListener('music-candidate', () => {
  byId('candidateDetails').open = false
  if (byId('player').paused) playbackDock.dataset.mode = 'candidate'
  refreshPlaybackDock()
})
document.addEventListener('music-generated', () => {
  if (byId('candidatePlayer').paused) playbackDock.dataset.mode = 'generated'
  refreshPlaybackDock()
})
document.addEventListener('keydown', event => { if (event.key === 'Escape') { byId('candidateDetails').open = false; byId('searchPlan').open = false } })
document.addEventListener('pointerdown', event => {
  if (!byId('candidateDetails').contains(event.target)) byId('candidateDetails').open = false
  if (!byId('searchPlan').contains(event.target)) byId('searchPlan').open = false
})
let playbackSpaceHeld = false
function isPlaybackSpace(event) { return event.code === 'Space' || event.key === ' ' }
window.addEventListener('keydown', event => {
  if (!isPlaybackSpace(event) || !document.hasFocus() || event.isComposing || event.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  const target = event.target
  if (target instanceof Element && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], [role="slider"], .library-transport, .list-display'))) return
  if (document.querySelector('dialog[open], #trackFileMenu:popover-open') || target instanceof Element && target.closest('#favoriteDialog, #deleteFavoriteCollectionPopover, #deleteMusicPlanPopover, #musicPlaybackOptions, #analysisModelsPopover, #modelSettingsButton, #openLocalPlayer') || !playbackDock.checkVisibility()) return
  const player = byId(playbackDock.dataset.mode === 'generated' ? 'player' : 'candidatePlayer')
  if (!player.getAttribute('src')) return
  // Capture both key phases so focused buttons and native audio controls cannot also activate.
  event.preventDefault()
  event.stopImmediatePropagation()
  if (event.repeat || playbackSpaceHeld) return
  playbackSpaceHeld = true
  if (player.paused) {
    void playMusicAudio(player).catch(() => {})
  } else player.pause()
}, true)
window.addEventListener('keyup', event => {
  if (!isPlaybackSpace(event) || !playbackSpaceHeld) return
  playbackSpaceHeld = false
  event.preventDefault()
  event.stopImmediatePropagation()
}, true)
window.addEventListener('blur', () => { playbackSpaceHeld = false })
byId('player').setAttribute('aria-keyshortcuts', 'Space')
byId('player').title = '空格：播放 / 暂停'
refreshPlaybackDock()
