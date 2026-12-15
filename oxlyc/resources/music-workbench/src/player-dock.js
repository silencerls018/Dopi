/* global byId, generatedFilePath, updateCandidateControls, playMusicAudio */
const playbackDock = byId('playbackDock')
const transportPlayers = [byId('candidatePlayer'), byId('player')]
function activeMusicPlayer() { return transportPlayers[playbackDock.dataset.mode === 'generated' ? 1 : 0] }
function refreshTransport() {
  const player = activeMusicPlayer(), playing = !player.paused && !player.ended
  byId('musicPlayToggle').disabled = !player.getAttribute('src')
  byId('musicPlayToggle').dataset.playing = String(playing)
  byId('musicPlayToggle').setAttribute('aria-label', playing ? '暂停' : '播放')
  byId('musicVolumeButton').dataset.muted = String(player.muted || player.volume === 0)
  byId('musicVolume').value = String(player.muted ? 0 : player.volume)
  byId('musicVolumeValue').value = `${Math.round((player.muted ? 0 : player.volume) * 100)}%`
  byId('musicMute').textContent = player.muted ? '取消静音' : '静音'
  byId('musicMute').setAttribute('aria-label', player.muted ? '取消静音' : '静音')
  byId('musicMute').setAttribute('aria-pressed', String(player.muted))
  byId('musicPlaybackRate').value = String(player.playbackRate)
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
byId('musicMute').addEventListener('click', () => {
  const muted = !activeMusicPlayer().muted
  for (const player of transportPlayers) player.muted = muted
})
byId('musicVolume').addEventListener('input', event => {
  for (const player of transportPlayers) { player.volume = Number(event.target.value); player.muted = false }
})
byId('musicPlaybackRate').addEventListener('change', event => {
  for (const player of transportPlayers) player.playbackRate = Number(event.target.value)
})
for (const player of transportPlayers) {
  for (const event of ['play', 'pause', 'ended', 'emptied', 'loadedmetadata', 'volumechange', 'ratechange', 'error']) player.addEventListener(event, refreshTransport)
  player.addEventListener('play', () => {
    playbackDock.dataset.mode = player === byId('player') ? 'generated' : 'candidate'
    for (const other of transportPlayers) if (other !== player) other.pause()
    refreshPlaybackDock()
  })
}
function positionPlaybackOptions() {
  const popup = byId('musicPlaybackOptions')
  if (!popup.matches(':popover-open')) return
  const anchor = byId('musicVolumeButton').getBoundingClientRect(), box = popup.getBoundingClientRect()
  popup.style.left = `${Math.max(8, Math.min(innerWidth - box.width - 8, anchor.right - box.width))}px`
  popup.style.top = `${Math.max(8, anchor.top - box.height - 10)}px`
}
byId('musicPlaybackOptions').addEventListener('toggle', positionPlaybackOptions)
window.addEventListener('resize', positionPlaybackOptions)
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
  if (byId('musicPlaybackOptions').matches(':popover-open')) byId('musicPlaybackOptions').hidePopover()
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
  if (target instanceof Element && (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"], [role="slider"]'))) return
  if (document.querySelector('dialog[open], #localPlayerPanel:popover-open') || target instanceof Element && target.closest('#favoriteDialog, #deleteFavoriteCollectionPopover, #deleteMusicPlanPopover, #musicPlaybackOptions, #analysisModelsPopover, #modelSettingsButton, #openLocalPlayer') || !playbackDock.checkVisibility()) return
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
