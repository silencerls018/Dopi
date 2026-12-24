/* global byId, callMusic, setStatus, resultSourceNames, currentSearchSession, currentCandidate, browsedSearchSession,
   candidateIndex, candidateOperation:writable, decorateMusicList, musicGlass, searchTideKeys,
   renderCandidate, renderResultRows, cancelCandidatePlayback, updateCandidateControls, decorateListeningRow, revealSearchWorkspace, showSearchPage, preferLocalCandidate, sortMusicItems, musicSortPreference, saveMusicSortPreference, playMusicAudio */
/* exported appendMusicActions, renderFavorites, refreshFavorites, saveMusicTrackAs, visibleFavoriteQueue */
let favoriteData = { items: [], collections: [{ id: 'default', name: '默认收藏' }], downloading: [] }
let favoriteFilter = 'all', favoriteQueue = [], favoriteTarget = null, favoriteRevision = 0
let favoritePopoverAnchor = null
let deletingFavoriteCollection = null, collectionDeleteAnchor = null
let collectionDeletePending = false
const favoriteRetries = new Set()
const favoriteSort = byId('favoriteSort')
favoriteSort.value = musicSortPreference('favorites', 'time-desc')
if (!favoriteSort.value) favoriteSort.value = 'time-desc'
favoriteSort.addEventListener('change', () => { saveMusicSortPreference('favorites', favoriteSort.value); renderFavorites(); updateCandidateControls() })
function sortedFavorites() {
  return sortMusicItems(favoriteData.items.filter(item => favoriteFilter === 'all' || item.collectionId === favoriteFilter), favoriteSort.value)
}
async function repairFavorite(target) {
  const item = target.favorite
  if (!item || favoriteRetries.has(item.id) || favoriteData.downloading.includes(item.id)) return
  favoriteRetries.add(item.id); renderFavorites(); renderResultRows()
  try { await addMusicFavorite(target, item.collectionId) }
  finally { favoriteRetries.delete(item.id); renderFavorites(); renderResultRows() }
}

function favoriteFor(track) {
  const identity = value => String(value.id || value.audioUrl || value.sourceUrl || value.filePath || '')
  return favoriteData.items.find(item => item.id === track.favoriteId || (item.track.provider === track.provider && identity(track) && identity(item.track) === identity(track)))
}
function trackTarget(track, index, sessionId = currentSearchSession) {
  const favorite = favoriteFor(track)
  return { track, index, favorite, reference: favorite ? { favoriteId: favorite.id } : { sessionId, index } }
}
async function refreshFavorites() {
  if (!window.musicApp.favorites) return
  const revision = ++favoriteRevision
  const result = await callMusic('favorites')
  if (revision !== favoriteRevision) return
  if (!result.ok) { byId('favoritesStatus').textContent = result.error; return }
  favoriteData = result
  renderFavorites()
  renderResultRows()
  if (currentCandidate && favoriteFor(currentCandidate)?.status === 'ready') void preferLocalCandidate()
}
function visibleFavoriteQueue() {
  return favoriteQueue
}
async function playFavorite(item) {
  if (candidateOperation) return
  if (currentCandidate?.favoriteId === item.id) {
    const player = byId('candidatePlayer')
    if (player.paused) void playMusicAudio(player).catch(() => {}); else player.pause()
    return
  }
  cancelCandidatePlayback()
  const operation = Symbol('favorite-play'); candidateOperation = operation; updateCandidateControls()
  try {
    const result = await callMusic('playFavorite', { id: item.id, collectionId: favoriteFilter })
    if (candidateOperation !== operation) return
    if (!result.ok) { setStatus(result.error, 'error'); return }
    const tracksById = new Map(result.results.map(track => [track.favoriteId, track]))
    favoriteQueue = sortedFavorites().map(item => tracksById.get(item.id)).filter(track => track && (track.audioUrl || track.filePath))
    renderCandidate(result, result.track.provider)
  } finally { if (candidateOperation === operation) { candidateOperation = null; updateCandidateControls(); renderFavorites() } }
}
async function addMusicFavorite(target, collectionId = 'default') {
  const result = await callMusic('addFavorite', { ...target.reference, collectionId })
  await refreshFavorites()
  if (result.ok) setStatus(`已收藏到「${favoriteData.collections.find(item => item.id === collectionId)?.name || '默认收藏'}」。`, 'success')
  else if (!result.removed) setStatus(result.error || '收藏失败，请重试。', 'error')
  return result
}
async function saveMusicTrackAs(track, index, sessionId = currentSearchSession) {
  if (!track) return
  await saveReferenceAs(trackTarget(track, index, sessionId).reference)
}
async function saveReferenceAs(reference, reveal = false) {
  const result = await callMusic('saveTrackAs', reveal ? { ...reference, reveal: true } : reference)
  if (result.warning) setStatus(`${result.warning} ${result.filePath}`, 'error')
  else if (result.ok) setStatus(`已另存为：${result.filePath}`, 'success')
  else if (!result.canceled) setStatus(result.error || '另存为失败。', 'error')
}
async function openTrackSource(url) {
  const result = await callMusic('openSource', url)
  if (!result.ok) setStatus(result.error || '无法打开来源页。', 'error')
}
function appendMusicActions(row, track, index, sessionId = currentSearchSession, favorite = favoriteFor(track)) {
  const downloading = favorite && (favoriteData.downloading.includes(favorite.id) || favoriteRetries.has(favorite.id))
  const actions = document.createElement('div'); actions.className = 'music-row-actions'
  const group = document.createElement('div'); group.className = 'favorite-button-group'
  const star = document.createElement('button'); star.type = 'button'; star.className = 'row-favorite'
  renderFavoriteButton(star, favorite, downloading)
  star.disabled = Boolean(downloading)
  star.addEventListener('click', () => {
    const target = trackTarget(track, index, sessionId)
    if (target.favorite) openFavoriteDialog(target, star)
    else { star.disabled = true; star.setAttribute('aria-busy', 'true'); void addMusicFavorite(target, target.favorite?.collectionId || 'default') }
  })
  const menu = document.createElement('button'); menu.type = 'button'; menu.className = 'row-favorite-menu'; menu.textContent = '⌄'; menu.setAttribute('aria-label', `选择「${track.title}」的收藏分类`)
  menu.setAttribute('aria-haspopup', 'dialog')
  menu.addEventListener('click', () => openFavoriteDialog(trackTarget(track, index, sessionId), menu))
  const save = document.createElement('button'); save.type = 'button'; save.className = 'row-save-as'; save.textContent = '↓ 另存为'
  if (favorite?.status === 'linked' && !track.audioUrl && !track.filePath) { save.disabled = true; save.title = '请打开来源页获取音频。' }
  save.addEventListener('click', async () => { save.disabled = true; try { await saveMusicTrackAs(track, index, sessionId) } finally { save.disabled = false } })
  const source = document.createElement('button'); source.type = 'button'; source.className = 'result-source-link'; source.textContent = '来源 ↗'; source.title = '来源与授权'; source.hidden = !track.sourceUrl; source.setAttribute('aria-label', `查看「${track.title}」的来源与授权`)
  source.addEventListener('click', () => { void openTrackSource(track.sourceUrl) })
  group.append(star, menu); actions.append(group, save, source); row.append(actions)
  if (favorite && !['ready', 'linked'].includes(favorite.status)) {
    const retry = document.createElement('button'); retry.type = 'button'; retry.className = 'row-retry-download'
    const hasLink = Boolean(track.audioUrl || track.sourceUrl)
    const recoverable = hasLink || favorite.status !== 'missing'
    retry.textContent = downloading ? '处理中…' : hasLink ? '保存音乐地址' : recoverable ? '重新检查文件' : '文件缺失'
    retry.disabled = Boolean(downloading) || !recoverable
    retry.setAttribute('aria-busy', String(Boolean(downloading)))
    retry.title = hasLink ? '将已有收藏改为地址收藏' : '检查收藏引用的本地音频文件'
    retry.addEventListener('click', () => { void repairFavorite(trackTarget(track, index, sessionId)) })
    actions.prepend(retry)
  }
  row.addEventListener('contextmenu', event => {
    event.preventDefault()
    const point = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : null
    void openTrackFileMenu(trackTarget(track, index, sessionId), event.target.closest('button') || row, point)
  })
}
function renderFavoriteButton(button, favorite, downloading = false) {
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  icon.classList.add('favorite-heart'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true')
  const heart = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  heart.setAttribute('d', 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z')
  icon.append(heart)
  const label = document.createElement('span'); label.className = 'favorite-label'
  label.textContent = '收藏'
  button.replaceChildren(icon, label)
  button.classList.toggle('is-favorite', Boolean(favorite))
  button.setAttribute('aria-pressed', String(Boolean(favorite)))
  button.setAttribute('aria-busy', String(Boolean(downloading)))
  button.title = downloading ? '正在保存收藏' : favorite ? '管理收藏分类' : '收藏'
}
function renderFavorites() {
  renderFavoriteButton(byId('favoriteCandidate'), currentCandidate && favoriteFor(currentCandidate))
  if (favoriteFilter !== 'all' && !favoriteData.collections.some(group => group.id === favoriteFilter)) favoriteFilter = 'default'
  const items = sortedFavorites()
  byId('favoriteCount').textContent = favoriteData.items.length || ''
  byId('favoriteHeaderCount').textContent = favoriteData.items.length || ''
  byId('openFavorites').setAttribute('aria-label', `我的收藏，${favoriteData.items.length} 首`)
  document.dispatchEvent(new CustomEvent('music-favorites-count', { detail: favoriteData.items.length }))
  const groups = byId('favoriteCollections'); groups.replaceChildren()
  for (const group of [{ id: 'all', name: '全部收藏' }, ...favoriteData.collections]) {
    const count = group.id === 'all' ? favoriteData.items.length : favoriteData.items.filter(item => item.collectionId === group.id).length
    const button = document.createElement('button'); button.type = 'button'; button.className = 'source-filter'; button.dataset.collection = group.id
    button.textContent = `${group.name} ${count}`; button.setAttribute('aria-pressed', String(favoriteFilter === group.id))
    button.addEventListener('click', () => { if (favoriteFilter !== group.id) { favoriteFilter = group.id; renderFavorites() } })
    const row = document.createElement('div'); row.className = 'favorite-collection-row'
    row.append(button)
    if (!['all', 'default', 'generated'].includes(group.id)) {
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'delete-favorite-collection'; remove.dataset.deleteCollection = group.id
      remove.title = '删除分类'; remove.setAttribute('aria-label', `删除分类「${group.name}」`); remove.setAttribute('aria-haspopup', 'dialog')
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); icon.setAttribute('viewBox', '0 0 24 24'); icon.setAttribute('aria-hidden', 'true')
      const line = document.createElementNS('http://www.w3.org/2000/svg', 'path'); line.setAttribute('d', 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 10v7M14 10v7')
      icon.append(line); remove.append(icon)
      remove.addEventListener('click', () => openCollectionDelete(group, remove))
      row.append(remove)
    }
    groups.append(row)
  }
  byId('favoritesStatus').textContent = items.length ? '' : '还没有音乐。点击曲目旁的爱心收藏。'
  const list = byId('favoriteList'); list.replaceChildren()
  for (const item of items) {
    const track = { ...item.track, favoriteId: item.id }
    const row = document.createElement('div'); row.className = 'music-result-row'; row.dataset.favoriteId = item.id
    row.classList.toggle('selected', currentCandidate?.favoriteId === item.id)
    const play = document.createElement('button'); play.type = 'button'; play.className = 'music-result-play'; play.disabled = Boolean(candidateOperation)
    const sourceOnly = item.status === 'linked' && !track.audioUrl && !track.filePath
    if (sourceOnly) { play.dataset.sourceOnly = 'true'; play.disabled = true; play.title = '点击「来源」前往原网站试听。' }
    const marker = musicGlass.marker(sourceOnly)
    const info = document.createElement('span'); info.className = 'result-track-info'
    const title = document.createElement('strong'); title.textContent = title.title = track.title
    const meta = document.createElement('small'); meta.textContent = [...new Set([track.artist, track.duration ? `${track.duration} 秒` : '', resultSourceNames[track.provider], favoriteData.collections.find(group => group.id === item.collectionId)?.name, item.status === 'linked' ? (sourceOnly ? '来源页收藏' : '地址收藏') : ''].filter(Boolean))].join(' · ')
    meta.title = meta.textContent
    info.append(musicGlass.heading(title), meta)
    if (!['ready', 'linked'].includes(item.status)) { const note = document.createElement('small'); note.className = 'favorite-download-note'; note.textContent = favoriteData.downloading.includes(item.id) || favoriteRetries.has(item.id) ? '正在更新收藏…' : item.status === 'missing' && !track.audioUrl && !track.sourceUrl ? '本地文件缺失，请恢复原文件' : '原收藏文件不可用'; note.title = item.error || ''; info.append(note) }
    play.append(marker, info); play.addEventListener('click', () => { void playFavorite(item) }); row.append(play)
    decorateListeningRow(row, track)
    if (!sourceOnly && currentCandidate?.favoriteId === item.id) musicGlass.sync(row, byId('candidatePlayer'), item.id)
    appendMusicActions(row, track, 0, currentSearchSession, item); list.append(row)
  }
  decorateMusicList(list)
  if (currentCandidate?.favoriteId) {
    const position = items.findIndex(item => item.id === currentCandidate.favoriteId)
    if (position >= 0) byId('candidatePosition').textContent = `候选 ${position + 1} / ${items.length}`
  }
}
function positionFavoritePopover(popup = byId('favoriteDialog'), anchorElement = favoritePopoverAnchor, pointer = null) {
  if (!popup.matches(':popover-open')) return
  const anchor = anchorElement?.getBoundingClientRect()
  const point = pointer || { x: anchor?.left || 8, y: (anchor?.bottom || 8) + 5 }
  const box = popup.getBoundingClientRect()
  const x = Math.max(8, Math.min(point.x, innerWidth - box.width - 8))
  const preferredY = point.y + box.height <= innerHeight - 8 ? point.y : (pointer?.y ?? anchor?.top ?? point.y) - box.height - 5
  const y = Math.max(8, Math.min(preferredY, innerHeight - box.height - 8))
  popup.style.left = `${x}px`; popup.style.top = `${y}px`
}
const fileMenu = byId('trackFileMenu')
let fileTarget = null
fileMenu.addEventListener('beforetoggle', event => {
  if (event.newState === 'closed') fileTarget = null
})
async function openTrackFileMenu(target, anchor, point) {
  const hint = byId('trackFileHint')
  fileTarget = target
  for (const button of fileMenu.querySelectorAll('button')) button.hidden = true
  hint.textContent = '正在检查文件…'
  if (!fileMenu.matches(':popover-open')) fileMenu.showPopover()
  positionFavoritePopover(fileMenu, anchor, point)
  const result = await callMusic('localTrackFile', target.reference)
  // A slow disk may finish after the menu was dismissed or another row was chosen.
  if (fileTarget !== target || !fileMenu.matches(':popover-open')) return
  let action
  if (!result.ok) hint.textContent = result.error || '无法检查文件位置。'
  else if (result.available) {
    hint.textContent = ''
    action = byId('browseFavoriteFile')
  } else if (target.track.audioUrl) {
    hint.textContent = '在线音频，暂无本地文件'
    action = byId('saveAndRevealTrack')
  } else if (target.track.sourceUrl) {
    hint.textContent = '仅有来源页，暂无本地文件'
    action = byId('visitTrackSource')
  } else hint.textContent = '本地文件已移走或删除'
  if (action) action.hidden = false
  positionFavoritePopover(fileMenu, anchor, point)
  action?.focus({ preventScroll: true })
}
fileMenu.addEventListener('click', async event => {
  const button = event.target.closest('button')
  const target = fileTarget
  if (!target || !button || button.hidden) return
  fileMenu.hidePopover()
  if (button.id === 'saveAndRevealTrack') return saveReferenceAs(target.reference, true)
  if (button.id === 'visitTrackSource') return openTrackSource(target.track.sourceUrl)
  const result = await callMusic('revealTrackFile', target.reference)
  if (!result.ok) setStatus(result.error || '无法打开文件位置，请重试。', 'error')
})
function closeFavoritePopover() {
  if (byId('favoriteDialog').matches(':popover-open')) byId('favoriteDialog').hidePopover()
}
function closeCollectionDeletePopover() {
  const popup = byId('deleteFavoriteCollectionPopover')
  if (popup.matches(':popover-open')) popup.hidePopover()
}
function openCollectionDelete(group, anchor) {
  if (collectionDeletePending) return
  deletingFavoriteCollection = group; collectionDeleteAnchor = anchor
  byId('deleteFavoriteCollectionTitle').textContent = `删除「${group.name}」？`
  byId('deleteFavoriteCollectionStatus').textContent = ''
  const popup = byId('deleteFavoriteCollectionPopover')
  popup.showPopover()
  positionFavoritePopover(popup, anchor, null)
  byId('cancelFavoriteCollectionDelete').focus({ preventScroll: true })
}
byId('cancelFavoriteCollectionDelete').addEventListener('click', closeCollectionDeletePopover)
byId('deleteFavoriteCollectionPopover').addEventListener('toggle', event => {
  if (event.newState !== 'closed') return
  deletingFavoriteCollection = null
  if (document.activeElement === document.body || byId('deleteFavoriteCollectionPopover').contains(document.activeElement)) {
    const focus = collectionDeleteAnchor?.isConnected ? collectionDeleteAnchor : byId('favoriteCollections').querySelector('[aria-pressed="true"]')
    focus?.focus({ preventScroll: true })
  }
})
byId('confirmFavoriteCollectionDelete').addEventListener('click', async () => {
  const target = deletingFavoriteCollection
  if (!target || collectionDeletePending) return
  collectionDeletePending = true
  byId('confirmFavoriteCollectionDelete').disabled = true
  try {
    const result = await callMusic('deleteFavoriteCollection', { id: target.id })
    if (!result.ok) {
      const message = result.error || '删除分类失败，请重试。'
      if (deletingFavoriteCollection === target && byId('deleteFavoriteCollectionPopover').matches(':popover-open')) {
        byId('deleteFavoriteCollectionStatus').textContent = message
        positionFavoritePopover(byId('deleteFavoriteCollectionPopover'), collectionDeleteAnchor, null)
      } else setStatus(message, 'error')
      return
    }
    await refreshFavorites()
    if (deletingFavoriteCollection === target) closeCollectionDeletePopover()
    setStatus(result.moved ? `分类已删除，${result.moved} 首音乐已移回默认收藏，本地文件保留。` : '分类已删除。', 'success')
  } finally { collectionDeletePending = false; byId('confirmFavoriteCollectionDelete').disabled = false }
})
function showLocalTrackActions(available) {
  byId('playFavoriteLocally').classList.toggle('hidden', !available)
}
function showFavoriteCreation() {
  showLocalTrackActions(false)
  byId('favoriteCollectionChoices').classList.add('hidden')
  byId('showFavoriteNewCollection').classList.add('hidden')
  byId('removeFavorite').classList.add('hidden')
  byId('favoriteForm').classList.remove('hidden')
  byId('favoriteDialogTitle').textContent = '新建分类'
  byId('confirmFavorite').textContent = favoriteTarget ? '创建并收藏' : '创建分类'
  positionFavoritePopover()
  byId('favoriteNewName').focus()
}
async function collectFavoriteInto(target, collectionId) {
  if (target.favorite) {
    const result = await callMusic('moveFavorite', { id: target.favorite.id, collectionId })
    if (!result.ok) throw new Error(result.error)
    await refreshFavorites(); setStatus('收藏分类已更新。', 'success')
  } else void addMusicFavorite(target, collectionId)
}
function openFavoriteDialog(target, anchor) {
  favoriteTarget = target
  favoritePopoverAnchor?.removeAttribute('aria-expanded')
  favoritePopoverAnchor = anchor
  anchor?.setAttribute('aria-expanded', 'true')
  byId('favoriteDialogTitle').textContent = '音乐操作'
  byId('favoriteDialogTrack').textContent = target?.track.title || ''
  byId('favoriteDialogStatus').textContent = ''
  const choices = byId('favoriteCollectionChoices'); choices.replaceChildren(); choices.classList.remove('hidden')
  for (const group of favoriteData.collections) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'favorite-collection-choice'; button.dataset.collection = group.id
    const selected = target?.favorite?.collectionId === group.id
    button.setAttribute('aria-pressed', String(selected))
    const name = document.createElement('span'); name.textContent = group.name
    const check = document.createElement('span'); check.textContent = selected ? '✓' : ''; check.setAttribute('aria-hidden', 'true')
    button.append(name, check)
    button.addEventListener('click', () => {
      closeFavoritePopover()
      void collectFavoriteInto(target, group.id).catch(error => setStatus(error.message || '收藏失败，请重试。', 'error'))
    })
    choices.append(button)
  }
  byId('favoriteNewName').value = ''
  byId('favoriteForm').classList.add('hidden')
  byId('showFavoriteNewCollection').classList.remove('hidden')
  byId('removeFavorite').classList.toggle('hidden', !target?.favorite)
  showLocalTrackActions(false)
  byId('favoriteDialog').showPopover()
  positionFavoritePopover()
  if (!target) showFavoriteCreation()
  else (choices.querySelector('[aria-pressed="true"]') || choices.querySelector('button'))?.focus({ preventScroll: true })
  if (target && window.musicApp.localTrackFile) void callMusic('localTrackFile', target.reference).then(result => {
    if (favoriteTarget !== target || !byId('favoriteDialog').matches(':popover-open') || !byId('favoriteForm').classList.contains('hidden')) return
    showLocalTrackActions(result.ok && result.available)
    positionFavoritePopover()
  })
}
byId('favoriteDialog').addEventListener('toggle', event => {
  if (event.newState !== 'closed') return
  favoritePopoverAnchor?.removeAttribute('aria-expanded')
  if (favoritePopoverAnchor?.isConnected && (document.activeElement === document.body || byId('favoriteDialog').contains(document.activeElement))) favoritePopoverAnchor.focus({ preventScroll: true })
})
byId('showFavoriteNewCollection').addEventListener('click', showFavoriteCreation)
byId('closeFavoriteDialog').addEventListener('click', closeFavoritePopover)
byId('newFavoriteCollection').addEventListener('click', event => openFavoriteDialog(null, event.currentTarget))
byId('favoriteCandidate').addEventListener('click', () => {
  if (!currentCandidate) return
  const target = trackTarget(currentCandidate, candidateIndex)
  if (target.favorite) openFavoriteDialog(target, byId('favoriteCandidate')); else void addMusicFavorite(target)
})
byId('favoriteGenerated').addEventListener('click', async () => {
  await refreshFavorites()
  const item = favoriteData.items.find(item => item.id === byId('favoriteGenerated').dataset.favoriteId)
  if (item) openFavoriteDialog(trackTarget({ ...item.track, favoriteId: item.id }, 0), byId('favoriteGenerated'))
  else setStatus('这首生成音乐尚未写入收藏记录，请先另存为保留文件。', 'error')
})
byId('favoriteForm').addEventListener('submit', async event => {
  event.preventDefault()
  const button = byId('confirmFavorite'); if (button.disabled) return
  const target = favoriteTarget
  button.disabled = true
  try {
    const created = await callMusic('createFavoriteCollection', { name: byId('favoriteNewName').value })
    if (!created.ok) throw new Error(created.error)
    const collectionId = created.collection.id
    await refreshFavorites()
    if (!target) { favoriteFilter = collectionId; renderFavorites() }
    else await collectFavoriteInto(target, collectionId)
    closeFavoritePopover()
  } catch (error) { byId('favoriteDialogStatus').textContent = error.message; positionFavoritePopover() }
  finally { button.disabled = false }
})
byId('removeFavorite').addEventListener('click', async () => {
  const id = favoriteTarget?.favorite?.id; if (!id) return
  const result = await callMusic('removeFavorite', { id })
  if (!result.ok) { byId('favoriteDialogStatus').textContent = result.error; return }
  if (currentCandidate?.favoriteId === id) cancelCandidatePlayback()
  closeFavoritePopover(); await refreshFavorites()
  setStatus('已取消收藏。', 'success')
})
function closeMusicPopovers() {
  if (fileMenu.matches(':popover-open')) fileMenu.hidePopover()
  closeFavoritePopover()
  closeCollectionDeletePopover()
}
document.addEventListener('scroll', event => { if (!byId('favoriteDialog').contains(event.target) && !byId('deleteFavoriteCollectionPopover').contains(event.target)) closeMusicPopovers() }, true)
window.addEventListener('resize', closeMusicPopovers)
document.addEventListener('music-panel-changed', closeMusicPopovers)
byId('openFavorites').addEventListener('click', () => {
  revealSearchWorkspace()
  showSearchPage('favorites')
  favoriteFilter = 'all'
  renderFavorites()
  void refreshFavorites()
})
function syncMusicSelection() {
  const player = byId('candidatePlayer')
  document.querySelectorAll('.music-result-row').forEach(row => {
    const selected = currentCandidate?.favoriteId ? row.dataset.favoriteId === currentCandidate.favoriteId : currentSearchSession === browsedSearchSession && !row.dataset.favoriteId && Number(row.dataset.index) === candidateIndex
    if (!selected && !row.classList.contains('selected')) return
    row.classList.toggle('selected', selected)
    const key = selected && (row.dataset.favoriteId || searchTideKeys.get(candidateIndex))
    musicGlass.sync(row, player, key)
  })
}
document.addEventListener('music-candidate', () => {
  renderFavoriteButton(byId('favoriteCandidate'), currentCandidate && favoriteFor(currentCandidate))
  syncMusicSelection()
})
document.addEventListener('music-results-cleared', () => {
  if (!currentCandidate?.favoriteId) favoriteQueue = []
  syncMusicSelection()
})
for (const name of musicGlass.events) byId('candidatePlayer').addEventListener(name, syncMusicSelection)
window.musicApp.onFavoritesChanged?.(() => { void refreshFavorites() })
void refreshFavorites()
