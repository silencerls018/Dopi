/* global byId, currentSearchSession:writable, currentCandidate, candidateIndex, candidateOperation:writable, playbackRevision,
   callMusic, renderCandidate, updateCandidateControls, setStatus, activeSearchRequestId,
   visibleFavoriteQueue, appendMusicActions, decorateListeningRow, sortMusicItems, musicSortPreference, saveMusicSortPreference, playMusicAudio */
/* exported clearSearchResults, nextVisibleResultIndex, renderSearchResults, browsedSearchSession, playbackMusicResults */
const resultSourceNames = { all: '全部', pixabay: 'Pixabay', mixkit: 'Mixkit', incompetech: 'Incompetech', chosic: 'Chosic', audionautix: 'Audionautix', freesound: 'Freesound', local: '本地曲库', generated: 'AI 生成' }
const sourceStatusNames = { queued: '等待搜索', searching: '搜索中', completed: '已完成', empty: '无匹配', failed: '暂不可用', unconfigured: '未配置密钥' }
let musicResults = [], musicSourceStates = [], musicSourceFilter = 'all'
let browsedSearchSession = ''
let searchResultsPartial = false
let retainedPlaybackResults = []
const searchSort = byId('searchSort')
searchSort.value = musicSortPreference('search', 'original')
if (!searchSort.value) searchSort.value = 'original'
searchSort.addEventListener('change', () => { saveMusicSortPreference('search', searchSort.value); renderResultRows(); updateCandidateControls() })

function clearSearchResults() {
  browsedSearchSession = ''
  retainedPlaybackResults = []
  musicResults = []; musicSourceStates = []; musicSourceFilter = 'all'
  byId('musicResults').classList.add('hidden')
  byId('musicResultList').replaceChildren()
  document.dispatchEvent(new CustomEvent('music-results-cleared'))
}

function visibleMusicResults() {
  return sortMusicItems(musicSourceFilter === 'all' ? musicResults : musicResults.filter(track => track.provider === musicSourceFilter), searchSort.value)
}
function playbackMusicResults() {
  if (currentCandidate?.favoriteId && typeof visibleFavoriteQueue === 'function') return visibleFavoriteQueue()
  return currentSearchSession && currentSearchSession !== browsedSearchSession ? retainedPlaybackResults : visibleMusicResults()
}
function nextVisibleResultIndex(offset = 1, wrap = false) {
  if (!musicResults.length && !currentCandidate?.favoriteId) return undefined // Older sessions keep their original sequence.
  const visible = playbackMusicResults()
  if (!visible.length) return -1
  const current = visible.findIndex(track => track.index === candidateIndex)
  const next = current < 0 ? (offset > 0 ? 0 : visible.length - 1) : current + offset
  if (next < 0 || next >= visible.length) return wrap ? visible[(next + visible.length) % visible.length].index : -1
  return visible[next].index
}

function renderSearchResults(result) {
  if (!Array.isArray(result.results)) return
  if (browsedSearchSession !== result.sessionId && currentSearchSession === browsedSearchSession) retainedPlaybackResults = visibleMusicResults()
  musicResults = result.results
  musicSourceStates = result.sources || []
  if (browsedSearchSession !== result.sessionId) musicSourceFilter = 'all'
  if (Object.hasOwn(resultSourceNames, result.sourceFilter)) musicSourceFilter = result.sourceFilter
  searchResultsPartial = result.partial === true
  browsedSearchSession = result.sessionId
  if (!currentCandidate) currentSearchSession = result.sessionId
  byId('musicResults').classList.remove('hidden')
  byId('searchEmpty').classList.add('hidden')
  renderResultRows()
  document.dispatchEvent(new CustomEvent('music-search-results', { detail: result }))
}

function renderResultRows() {
  if (!musicResults.length) return
  const visible = visibleMusicResults()
  const counts = Object.fromEntries(Object.keys(resultSourceNames).map(id => [id, musicResults.filter(track => track.provider === id).length]))
  counts.all = musicResults.length
  byId('musicResultCount').textContent = `${visible.length} 首${searchResultsPartial ? ' · 继续搜索与评估中，可先试听' : ''}`
  const filters = byId('musicSourceFilters')
  const focusedSource = document.activeElement?.dataset.source
  filters.replaceChildren()
  for (const [id, name] of Object.entries(resultSourceNames)) {
    if (['local', 'generated'].includes(id) && !counts[id]) continue
    const button = document.createElement('button')
    button.type = 'button'; button.dataset.source = id
    button.className = 'source-filter'
    button.setAttribute('aria-pressed', String(id === musicSourceFilter))
    const label = document.createElement('span'); label.textContent = name
    const count = document.createElement('span'); count.className = 'source-count'; count.textContent = counts[id] || 0
    button.append(label, count)
    button.setAttribute('aria-label', `${name}，${counts[id] || 0} 首`)
    const state = musicSourceStates.find(source => source.provider === id)
    if (state?.status === 'failed' || state?.status === 'unconfigured') button.title = state.message
    button.addEventListener('click', () => {
      if (id === musicSourceFilter) return
      musicSourceFilter = id
      renderResultRows()
      void window.musicApp.saveSearchFilter?.({ sessionId: browsedSearchSession, sourceFilter: id })
    })
    filters.append(button)
  }
  if (focusedSource) filters.querySelector(`[data-source="${focusedSource}"]`)?.focus({ preventScroll: true })
  const states = musicSourceFilter === 'all' ? musicSourceStates : musicSourceStates.filter(source => source.provider === musicSourceFilter)
  const issues = states.filter(source => ['failed', 'unconfigured'].includes(source.status))
  const found = states.reduce((sum, source) => sum + (source.found || 0), 0)
  const exclusions = Object.entries({ duration: '时长', bpm: 'BPM', vocals: '人声', excludedTerms: '排除词', rejected: '此前已排除' })
    .map(([key, name]) => [name, states.reduce((sum, source) => sum + (source.filtered?.[key] || 0), 0)])
    .filter(([, count]) => count).map(([name, count]) => `${name} ${count} 首`).join('、')
  byId('musicSourceStatus').textContent = issues.length
    ? issues.map(source => `${source.name}：${source.message}`).join('；')
    : !visible.length ? (found ? `网站找到 ${found} 首，筛选后没有可显示的结果${exclusions ? `（${exclusions}）` : ''}。`
      : states.length ? '网站未找到匹配的音乐。' : '本轮未搜索这个来源；可选择“全部网站一起搜”重新搜索。')
      : musicSourceFilter !== 'all' ? visible.find(track => track.searchNote)?.searchNote || '' : ''
  byId('musicSourceStatus').classList.toggle('hidden', !byId('musicSourceStatus').textContent)
  const list = byId('musicResultList')
  const scrollTop = list.scrollTop, focusedIndex = document.activeElement?.closest('.music-result-row')?.dataset.index
  list.replaceChildren()
  for (const track of visible) {
    const selected = !currentCandidate?.favoriteId && currentSearchSession === browsedSearchSession && track.index === candidateIndex
    const row = document.createElement('div')
    row.className = 'music-result-row'
    row.dataset.provider = track.provider
    row.dataset.index = String(track.index)
    row.classList.toggle('selected', selected)
    const play = document.createElement('button')
    play.type = 'button'; play.className = 'music-result-play'; play.disabled = Boolean(candidateOperation)
    play.setAttribute('aria-label', `试听 ${track.title}（${resultSourceNames[track.provider] || track.provider}）`)
    const marker = document.createElement('span'); marker.className = 'result-play-icon'; marker.textContent = selected && !byId('candidatePlayer').paused ? 'Ⅱ' : '▷'
    const info = document.createElement('span'); info.className = 'result-track-info'
    const title = document.createElement('strong'); title.textContent = track.title
    const meta = document.createElement('small'); meta.textContent = [track.artist || '未知作者', track.duration ? `${track.duration} 秒` : '', resultSourceNames[track.provider] || track.provider].filter(Boolean).join(' · ')
    info.append(title, meta)
    play.append(marker, info)
    play.addEventListener('click', () => {
      if (selected && currentCandidate) {
        const player = byId('candidatePlayer'); if (player.paused) void playMusicAudio(player).catch(() => {}); else player.pause()
      } else void selectMusicResult(track.index)
    })
    row.append(play)
    decorateListeningRow(row, track)
    if (typeof appendMusicActions === 'function') appendMusicActions(row, track, track.index, browsedSearchSession)
    list.append(row)
  }
  list.scrollTop = scrollTop
  if (focusedIndex) list.querySelector(`[data-index="${focusedIndex}"] .music-result-play`)?.focus({ preventScroll: true })
  if (currentCandidate && !currentCandidate.favoriteId && currentSearchSession === browsedSearchSession) {
    const position = visible.findIndex(track => track.index === candidateIndex)
    if (position >= 0) byId('candidatePosition').textContent = `${resultSourceNames[musicSourceFilter]} · 候选 ${position + 1} / ${visible.length}`
  }
}

async function selectMusicResult(index, autoplay = true, session = browsedSearchSession) {
  if (!session || candidateOperation) return
  const revision = playbackRevision
  const operation = Symbol('select-result')
  candidateOperation = operation
  byId('candidatePlayer').pause()
  updateCandidateControls()
  setStatus('正在载入音乐…', 'working')
  try {
    const result = await callMusic('selectCandidate', { sessionId: session, index })
    if (candidateOperation !== operation) return
    if (!result.ok) { setStatus(result.error || '下载失败，当前曲目已保留，可重试或打开来源页。', 'error'); return }
    renderCandidate(result, result.track.provider, autoplay && revision === playbackRevision)
    setStatus(`已载入 ${resultSourceNames[result.track.provider] || result.track.provider} 的「${result.track.title}」。`, 'success')
  } finally {
    if (candidateOperation === operation) { candidateOperation = null; updateCandidateControls(); renderResultRows() }
  }
}

window.musicApp.onSourceProgress?.(result => {
  const { requestId, sources } = result
  if (requestId !== activeSearchRequestId) return
  if (Array.isArray(result.results)) renderSearchResults(result)
  const container = byId('sourceSearchProgress')
  container.replaceChildren()
  for (const source of sources) {
    const badge = document.createElement('span')
    badge.textContent = `${source.name} · ${source.status === 'completed' ? `${source.found} 首` : sourceStatusNames[source.status] || source.status}`
    badge.title = source.message || ''
    badge.dataset.status = source.status
    container.append(badge)
  }
})
document.addEventListener('music-search-stopped', () => { searchResultsPartial = false; renderResultRows() })
