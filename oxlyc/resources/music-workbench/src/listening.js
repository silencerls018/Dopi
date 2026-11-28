/* global byId, currentCandidate, currentSearchSession, candidateIndex, callMusic, setStatus */
/* exported decorateListeningRow */
const listenedTracks = new Map()
const pendingListening = new Set()

function paintListeningRow(row) {
  const heard = listenedTracks.has(row.dataset.listeningId)
  row.classList.toggle('is-listened', heard)
  if (!heard || row.querySelector('.listening-badge')) return
  const badge = document.createElement('span')
  badge.className = 'listening-badge'; badge.textContent = '✓ 已听'
  badge.title = '这首音乐已经播放过'
  row.querySelector('.result-track-info small')?.append(badge)
  const play = row.querySelector('.music-result-play')
  if (play?.hasAttribute('aria-label')) play.setAttribute('aria-label', `${play.getAttribute('aria-label')}，已听`)
}
function decorateListeningRow(row, track) {
  row.dataset.listeningId = track.listeningId || track.favoriteId || ''
  paintListeningRow(row)
}
function refreshListeningRows() {
  document.querySelectorAll('.music-result-row[data-listening-id]').forEach(paintListeningRow)
}
if (window.musicApp.listeningHistory) void callMusic('listeningHistory').then(result => {
  if (!result.ok) { setStatus(result.error, 'error'); return }
  for (const [id, time] of Object.entries(result.entries)) listenedTracks.set(id, time)
  refreshListeningRows()
})

for (const playerId of ['candidatePlayer', 'player']) {
  const player = byId(playerId)
  let sample = null
  const reference = () => playerId === 'player'
    ? (byId('favoriteGenerated').dataset.favoriteId ? { favoriteId: byId('favoriteGenerated').dataset.favoriteId } : null)
    : currentCandidate?.favoriteId ? { favoriteId: currentCandidate.favoriteId }
      : currentCandidate && currentSearchSession ? { sessionId: currentSearchSession, index: candidateIndex } : null
  const begin = () => {
    const input = reference()
    sample = input && !player.paused && !player.seeking && player.readyState >= 2
      ? { input, key: JSON.stringify(input), source: player.currentSrc, position: player.currentTime } : null
  }
  const recordProgress = () => {
    if (!sample || player.seeking || sample.source !== player.currentSrc || sample.key !== JSON.stringify(reference()) || player.currentTime - sample.position < 0.05) return
    const played = sample; sample = null
    if (!window.musicApp.markListened || pendingListening.has(played.key)) return
    pendingListening.add(played.key)
    void callMusic('markListened', played.input).then(result => {
      if (!result.ok) { setStatus(result.error || '已听标记保存失败，请检查磁盘空间。', 'error'); return }
      listenedTracks.set(result.id, result.listenedAt)
      refreshListeningRows()
    }).finally(() => pendingListening.delete(played.key))
  }
  player.addEventListener('playing', begin)
  player.addEventListener('timeupdate', recordProgress)
  for (const event of ['pause', 'ended', 'waiting']) player.addEventListener(event, () => { recordProgress(); sample = null })
  for (const event of ['emptied', 'seeking', 'error']) player.addEventListener(event, () => { sample = null })
  player.addEventListener('seeked', begin)
}
