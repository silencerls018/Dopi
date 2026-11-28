/* global byId, callMusic, currentSearchSession, currentAnalysis, approvedConcept, directSearchMode:writable, updateGenerationControls,
   searchRevision, approvalRevision:writable, candidateOperation, resetCandidateSession, renderSearchResults, renderCandidate,
   cancelCandidatePlayback, showPanel, setStatus, resultSourceNames, elements, musicPlansReady, musicQueryNote, browsedSearchSession, stopBackgroundMusicSearch */
/* exported showSearchPage, revealSearchWorkspace */
let searchHistoryEntries = [], searchHistoryPage = 0, historyListRevision = 0, historyBusy = false, pendingHistoryDelete = ''
const HISTORY_PAGE_SIZE = 10

function showSearchPage(history) {
  const page = history === true ? 'history' : history === false ? 'current' : history
  document.querySelector('.shell').dataset.libraryPage = page
  for (const [id, active] of [['currentResultsPage', page === 'current'], ['favoritesPage', page === 'favorites'], ['searchHistoryPage', page === 'history'], ['musicPlansPage', page === 'plans']]) byId(id).classList.toggle('hidden', !active)
  for (const [id, active] of [['openFavorites', page === 'favorites'], ['openSearchHistory', page === 'history'], ['openMusicPlans', page === 'plans']]) {
    if (active) byId(id).setAttribute('aria-current', 'page')
    else byId(id).removeAttribute('aria-current')
  }
  byId('libraryPageNavigation').classList.toggle('hidden', page === 'current')
}
function revealSearchWorkspace() {
  byId('emptyState').classList.add('hidden')
  byId('analysisResult').classList.remove('hidden')
  byId('searchTab').disabled = false
  if (!approvedConcept && !directSearchMode) directSearchMode = true
  showPanel('acquisitionSection')
}
function showHistorySaved(warning = '') {
  byId('historySaveStatus').textContent = warning || (browsedSearchSession ? '已自动保存' : '')
  byId('historySaveStatus').classList.toggle('error', Boolean(warning))
}
async function refreshSearchHistory() {
  if (!window.musicApp.searchHistory) return
  const revision = ++historyListRevision
  const result = await callMusic('searchHistory')
  if (revision !== historyListRevision) return
  if (!result.ok) { byId('searchHistoryStatus').textContent = result.error; return }
  searchHistoryEntries = result.entries
  byId('searchHistoryStatus').textContent = result.unreadable
    ? `${result.unreadable} 组记录暂时无法读取，原文件已保留；其他记录可正常打开。`
    : result.entries.length ? '' : '还没有搜索历史。'
  renderSearchHistory()
  return result
}
function renderSearchHistory() {
  const pages = Math.max(1, Math.ceil(searchHistoryEntries.length / HISTORY_PAGE_SIZE))
  searchHistoryPage = Math.min(searchHistoryPage, pages - 1)
  byId('searchHistoryCount').textContent = `${searchHistoryEntries.length} 组搜索`
  byId('historyPagination').classList.toggle('hidden', pages < 2)
  byId('historyPageNumber').textContent = `${searchHistoryPage + 1} / ${pages}`
  byId('historyPrevious').disabled = searchHistoryPage === 0 || historyBusy
  byId('historyNext').disabled = searchHistoryPage >= pages - 1 || historyBusy
  const list = byId('searchHistoryList')
  list.replaceChildren()
  for (const entry of searchHistoryEntries.slice(searchHistoryPage * HISTORY_PAGE_SIZE, (searchHistoryPage + 1) * HISTORY_PAGE_SIZE)) {
    const row = document.createElement('article'); row.className = 'search-history-entry'; row.dataset.historyId = entry.id
    const restore = document.createElement('button'); restore.type = 'button'; restore.className = 'history-restore'; restore.disabled = historyBusy
    const title = document.createElement('strong'); title.textContent = entry.query
    const note = document.createElement('span'); note.className = 'history-query-note'
    note.textContent = musicQueryNote(entry.query, entry.queryNote)
    note.hidden = !note.textContent
    const meta = document.createElement('small')
    const date = new Date(entry.createdAt)
    meta.textContent = `${Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { hour12: false })} · ${resultSourceNames[entry.provider] || entry.provider} · ${entry.total} 首 · 已下载 ${entry.downloaded} 首${entry.id === browsedSearchSession ? ' · 当前打开' : ''}`
    restore.append(title, note, meta)
    restore.addEventListener('click', () => { void restoreSearchHistory(entry.id) })
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ghost small history-delete'; remove.textContent = '删除'; remove.disabled = historyBusy
    remove.setAttribute('aria-label', `删除搜索：${entry.query}`)
    remove.addEventListener('click', () => {
      pendingHistoryDelete = entry.id
      byId('deleteHistoryQuery').textContent = entry.query
      byId('deleteHistoryDialog').showModal()
      byId('cancelDeleteHistory').focus()
    })
    row.append(restore, remove); list.append(row)
  }
}
async function restoreSearchHistory(id, startup = false) {
  if (historyBusy || candidateOperation || byId('searchDialog').open) return
  if (!startup) stopBackgroundMusicSearch()
  historyBusy = true
  const revision = searchRevision
  cancelCandidatePlayback()
  renderSearchHistory()
  try {
    const result = await callMusic('restoreSearch', id)
    if (revision !== searchRevision || byId('searchDialog').open || (startup && elements.script.value !== initialHistoryInput)) return
    if (!result.ok) { setStatus(result.error || '历史搜索恢复失败。', 'error'); return }
    resetCandidateSession()
    directSearchMode = true
    approvalRevision = approvalRevision + 1
    byId('directionsTab').disabled = false
    updateGenerationControls()
    byId('analysisTitle').textContent = '已恢复搜索结果'
    const query = document.createElement('button')
    query.type = 'button'; query.className = 'query-chip selected'; query.dataset.query = result.input.query
    const english = document.createElement('span'); english.className = 'query-english'; english.textContent = result.input.query
    const note = document.createElement('span'); note.className = 'query-note'; note.textContent = musicQueryNote(result.input.query, result.input.queryNote)
    note.hidden = !note.textContent
    query.append(english, note); query.setAttribute('aria-pressed', 'true')
    byId('searchQueries').replaceChildren(query)
    byId('searchPlan').classList.add('hidden')
    byId('libraryTracks').classList.add('hidden')
    revealSearchWorkspace()
    renderSearchResults(result)
    if (result.track) renderCandidate(result, result.track.provider, false)
    setStatus(result.warning || `${startup ? '已恢复上次' : '已打开历史'}搜索的 ${result.total} 首音乐；点击播放继续试听。`, result.warning ? 'ready' : 'success')
  } finally { historyBusy = false; renderSearchHistory() }
}

byId('openSearchHistory').addEventListener('click', () => {
  revealSearchWorkspace()
  showSearchPage(true)
  void refreshSearchHistory()
})
byId('backToSearchResults').addEventListener('click', () => { showSearchPage(false); byId('searchTab').focus() })
byId('historyPrevious').addEventListener('click', () => { searchHistoryPage--; renderSearchHistory() })
byId('historyNext').addEventListener('click', () => { searchHistoryPage++; renderSearchHistory() })
byId('cancelDeleteHistory').addEventListener('click', () => byId('deleteHistoryDialog').close())
byId('confirmDeleteHistory').addEventListener('click', async () => {
  if (!pendingHistoryDelete || historyBusy) return
  const id = pendingHistoryDelete
  historyBusy = true
  byId('confirmDeleteHistory').disabled = true
  try {
    const result = await callMusic('deleteSearch', id)
    if (!result.ok) { setStatus(result.error || '删除失败。', 'error'); return }
    if (currentSearchSession === id) {
      resetCandidateSession()
      byId('searchEmpty').classList.remove('hidden')
      byId('searchPlan').classList.add('hidden')
    }
    byId('deleteHistoryDialog').close()
    showSearchPage(true)
    await refreshSearchHistory()
    setStatus('这组搜索记录已删除，音乐文件已保留。', 'success')
  } finally { historyBusy = false; byId('confirmDeleteHistory').disabled = false; renderSearchHistory() }
})
document.addEventListener('music-results-cleared', () => { showSearchPage(false); showHistorySaved() })
document.addEventListener('music-search-results', event => {
  localStorage.setItem('music-maker:lastWorkspace', 'search')
  showSearchPage(false)
  showHistorySaved(event.detail.historyWarning)
  void refreshSearchHistory()
})
window.musicApp.onHistoryStatus?.(({ sessionId, warning }) => {
  if (sessionId === browsedSearchSession) showHistorySaved(warning)
})
// Startup restores only cached audio and never starts playback or a web/model request.
let initialHistoryInput = elements.script.value
void musicPlansReady.then(async () => {
  const initialHistoryRevision = searchRevision
  initialHistoryInput = elements.script.value
  const result = await refreshSearchHistory()
  if (result?.activeId && searchRevision === initialHistoryRevision && !currentSearchSession && elements.script.value === initialHistoryInput && !byId('searchDialog').open && (!currentAnalysis || localStorage.getItem('music-maker:lastWorkspace') !== 'plan')) {
    await restoreSearchHistory(result.activeId, true)
  }
})
