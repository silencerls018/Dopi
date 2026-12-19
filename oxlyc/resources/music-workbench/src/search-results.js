/* global byId, currentSearchSession:writable, currentCandidate, candidateIndex, candidateOperation:writable, playbackRevision, musicGlass,
   callMusic, renderCandidate, updateCandidateControls, setStatus, activeSearchRequestId,
   visibleFavoriteQueue, appendMusicActions, decorateListeningRow, sortMusicItems, musicSortPreference, saveMusicSortPreference, playMusicAudio, musicLibraryPreviews */
/* exported clearSearchResults, nextVisibleResultIndex, renderSearchResults, browsedSearchSession, playbackMusicResults, decorateMusicList, drawMusicListTide, currentListPalette */
const resultSourceNames = { all: '全部', pixabay: 'Pixabay', mixkit: 'Mixkit', incompetech: 'Incompetech', chosic: 'Chosic', audionautix: 'Audionautix', freesound: 'Freesound', local: '本地曲库', generated: 'AI 生成' }
const sourceStatusNames = { queued: '等待搜索', searching: '搜索中', completed: '已完成', empty: '无匹配', failed: '暂不可用', unconfigured: '未配置密钥' }
let musicResults = [], musicSourceStates = [], musicSourceFilter = 'all'
let browsedSearchSession = ''
let searchResultsPartial = false
let retainedPlaybackResults = []
const searchTideKeys = new Map()
const searchSort = byId('searchSort')
searchSort.value = musicSortPreference('search', 'original')
if (!searchSort.value) searchSort.value = 'original'
searchSort.addEventListener('change', () => { saveMusicSortPreference('search', searchSort.value); renderResultRows(); updateCandidateControls() })

function clearSearchResults() {
  browsedSearchSession = ''
  retainedPlaybackResults = []
  searchTideKeys.clear()
  musicResults = []; musicSourceStates = []; musicSourceFilter = 'all'
  byId('musicResults').classList.add('hidden')
  byId('musicResultList').replaceChildren()
  decorateMusicList(byId('musicResultList'))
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
  // A provider may offer several recordings under one listening ID. Assign
  // those rows distinct keys before filtering or sorting can change their order.
  searchTideKeys.clear()
  const identities = new Set()
  for (const { index, listeningId } of [...musicResults].sort((a, b) => a.index - b.index)) {
    const key = listeningId && !identities.has(listeningId) ? listeningId : result.sessionId + ':' + index
    identities.add(key)
    searchTideKeys.set(index, key)
  }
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
    const marker = musicGlass.marker()
    const info = document.createElement('span'); info.className = 'result-track-info'
    const title = document.createElement('strong'); title.textContent = title.title = track.title
    const meta = document.createElement('small'); meta.textContent = [track.artist || '未知作者', track.duration ? `${track.duration} 秒` : '', resultSourceNames[track.provider] || track.provider].filter(Boolean).join(' · ')
    meta.title = meta.textContent
    info.append(musicGlass.heading(title), meta)
    play.append(marker, info)
    play.addEventListener('click', () => {
      if (row.classList.contains('selected') && currentCandidate) {
        const player = byId('candidatePlayer'); if (player.paused) void playMusicAudio(player).catch(() => {}); else player.pause()
      } else void selectMusicResult(track.index)
    })
    row.append(play)
    decorateListeningRow(row, track)
    if (selected) musicGlass.sync(row, byId('candidatePlayer'), searchTideKeys.get(track.index))
    if (typeof appendMusicActions === 'function') appendMusicActions(row, track, track.index, browsedSearchSession)
    list.append(row)
  }
  decorateMusicList(list)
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

// Search results and favorites can be links with no audio at all. Keep their
// ornaments entirely local, then reuse measured data supplied by the dock.
// No media elements, network requests, decoding or frame loop belong here.
const { decorateMusicList, drawMusicListTide, currentListPalette } = (() => {
  const lists = [byId('musicResultList'), byId('favoriteList')]
  const rows = new Map(), surfaces = new Map(), cache = new Map()
  let candidate, activeKey, currentTime, duration, reduced, holding
  let lastCandidate, lastPalette
  function candidateKey() {
    return currentCandidate?.favoriteId ||
      (currentSearchSession === browsedSearchSession && searchTideKeys.get(candidateIndex)) ||
      currentSearchSession + ':' + candidateIndex
  }
  function currentListPalette() {
    if (!currentCandidate) return undefined
    const list = currentCandidate.favoriteId ? lists[1] : lists[0]
    const row = rows.get(list)?.get(candidateKey())
    // Filtering a playing song out of view shouldn't make it change color.
    if (row || lastCandidate !== currentCandidate) lastPalette = row?.palette
    lastCandidate = currentCandidate
    return lastPalette
  }
  function paint(row) {
    if (!row?.visible || !row.width || !row.height) return
    const live = row.key === activeKey
    row.renderer.draw(live ? currentTime : 0, live ? duration : row.envelope.duration, {
      still: !live || reduced, cursor: live, hold: live && holding,
    })
  }
  function resize(row) {
    row.renderer.resize(row.width, row.height, {
      compact: true, light: document.documentElement.dataset.theme !== 'dark',
      pixelRatio: Math.min(3, Math.max(1.5, window.devicePixelRatio)), palette: row.palette,
    })
    paint(row)
  }
  const viewport = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const row = surfaces.get(entry.target)
      if (!row) continue
      row.visible = entry.isIntersecting
      paint(row)
    }
  })
  const size = new ResizeObserver(entries => {
    for (const { target, contentRect } of entries) {
      const row = surfaces.get(target)
      if (!row) continue
      row.width = contentRect.width
      row.height = contentRect.height
      resize(row)
    }
  })
  const theme = new MutationObserver(() => surfaces.forEach(resize))
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })

  function detach(row) {
    if (!row?.canvas) return
    viewport.unobserve(row.canvas)
    size.unobserve(row.canvas)
    surfaces.delete(row.canvas)
    row.renderer.destroy()
    row.canvas.remove()
    row.canvas = row.renderer = row.envelope = null
    row.visible = false
  }
  function measure(row, envelope) {
    if (!row || !envelope || envelope === row.envelope) return
    if (!row.canvas) {
      row.canvas = document.createElement('canvas')
      row.mark.append(row.canvas)
      surfaces.set(row.canvas, row)
      row.renderer = musicLibraryPreviews.getTide().createTideRenderer(row.canvas)
      viewport.observe(row.canvas)
      size.observe(row.canvas)
    }
    row.envelope = envelope
    row.renderer.setData(envelope.peaks, envelope.profile)
  }
  function decorateMusicList(list) {
    const previous = rows.get(list)
    if (previous) {
      for (const row of previous.values()) {
        detach(row)
        row.mark.remove()
        musicLibraryPreviews.applyColors(row.element, undefined)
      }
      rows.delete(list)
    }
    // Favorites can resolve before the final script has initialized.
    if (typeof musicLibraryPreviews === 'undefined' || !musicLibraryPreviews.isTide()) return
    const group = new Map()
    rows.set(list, group)
    for (const [index, element] of Array.from(list.children).entries()) {
      const key = element.dataset.favoriteId || searchTideKeys.get(Number(element.dataset.index))
      const palette = musicLibraryPreviews.palette(index)
      musicLibraryPreviews.applyColors(element, palette)
      const mark = document.createElement('span')
      mark.className = 'result-tide'
      mark.setAttribute('aria-hidden', 'true')
      mark.dataset.palette = palette?.id || 'default'
      if (palette) {
        mark.style.setProperty('--result-dark', palette.dark.join(','))
        mark.style.setProperty('--result-light', palette.light.join(','))
      }
      element.querySelector('.music-result-play').append(mark)
      const row = { mark, key, palette, element }
      group.set(key, row)
      measure(row, cache.get(key))
    }
    if (currentCandidate) musicLibraryPreviews.syncDock()
  }
  // The immutable listening ID follows a track across sorts and sources. Only
  // the palette follows visible order, so neighboring colors stay different.
  function drawMusicListTide(envelope, now, total, still, hold) {
    if (!currentCandidate) return
    currentTime = now; duration = total; reduced = still; holding = hold
    if (candidate !== currentCandidate || cache.get(activeKey) !== envelope) {
      const previous = activeKey
      candidate = currentCandidate
      activeKey = candidateKey()
      cache.delete(activeKey)
      cache.set(activeKey, envelope)
      if (cache.size > 12) {
        const oldest = cache.keys().next().value
        cache.delete(oldest)
        for (const group of rows.values()) detach(group.get(oldest))
      }
      for (const group of rows.values()) {
        if (previous !== activeKey) paint(group.get(previous))
        measure(group.get(activeKey), envelope)
      }
    }
    for (const group of rows.values()) paint(group.get(activeKey))
  }
  const refresh = () => lists.forEach(decorateMusicList)
  function clearCursor() {
    if (!activeKey || candidate === currentCandidate) return
    const previous = activeKey
    activeKey = candidate = null
    for (const group of rows.values()) paint(group.get(previous))
  }
  document.addEventListener('music-candidate', clearCursor)
  document.addEventListener('music-results-cleared', clearCursor)
  document.addEventListener('music-list-display', refresh)
  document.addEventListener('DOMContentLoaded', refresh, { once: true })
  return { decorateMusicList, drawMusicListTide, currentListPalette }
})()
