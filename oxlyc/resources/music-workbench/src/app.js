/* global saveMusicTrackAs, showMusicPlanSaveState, flushMusicPromptSaves, refreshMusicPromptEditor, browsedSearchSession, musicLibraryPreviews, musicGlass */
/* exported currentCandidateResult, currentPlanInput, setMusicGenerationKey, preferLocalCandidate, playMusicAudio, restoreCompositionDirection */
const byId = (id) => document.getElementById(id)

const elements = {
  script: byId('script'),
  duration: byId('duration'),
  generationDuration: byId('generationDuration'),
}

let currentAnalysis = null
let currentPlanInput = null
let approvedConcept = null
let manualComposition = true
let compositionDirectionId = null
let renderedCompositionAnalysis
function compositionConcept() {
  return manualComposition ? null : currentAnalysis?.concept_options.find(concept => concept.id === compositionDirectionId) || approvedConcept
}
function rememberCompositionDirection(value) {
  if (currentAnalysis?.workflowId) localStorage.setItem(`music-maker:composition-direction:${currentAnalysis.workflowId}`, value)
}
function selectCompositionDirection(concept) {
  if (generationPending || !currentAnalysis?.concept_options.includes(concept)) return
  compositionDirectionId = concept.id
  manualComposition = false
  byId('generationPrompt').value = concept.generation_prompt
  rememberCompositionDirection(concept.id)
  updateGenerationControls()
  setStatus(`已填入「${concept.name}」的作曲提示词，可直接修改。`, 'success')
}
function restoreCompositionDirection() {
  const saved = localStorage.getItem(`music-maker:composition-direction:${currentAnalysis?.workflowId}`)
  if (saved === 'manual') { openManualComposition(); return true }
  const concept = currentAnalysis?.concept_options.find(option => option.id === saved)
  if (concept) selectCompositionDirection(concept)
  return Boolean(concept)
}
function updateCompositionDirections() {
  const container = byId('compositionDirections')
  if (renderedCompositionAnalysis !== currentAnalysis) {
    renderedCompositionAnalysis = currentAnalysis
    container.replaceChildren()
    for (const [index, concept] of (currentAnalysis?.concept_options || []).entries()) {
      const button = document.createElement('button')
      button.type = 'button'; button.className = 'secondary composition-direction'
      button.dataset.directionId = concept.id
      button.textContent = `方向 ${index + 1} · ${concept.name}`
      button.setAttribute('aria-controls', 'generationPrompt')
      button.addEventListener('click', () => selectCompositionDirection(concept))
      container.append(button)
    }
  }
  byId('compositionDirectionPicker').classList.toggle('hidden', !container.children.length)
  for (const button of container.children) {
    button.setAttribute('aria-pressed', String(button.dataset.directionId === compositionConcept()?.id))
    button.disabled = generationPending
  }
}
function openManualComposition(prompt = localStorage.getItem('music-maker:composition-prompt') || '', duration) {
  if (generationPending) return
  manualComposition = true
  rememberCompositionDirection('manual')
  byId('generationPrompt').value = prompt
  localStorage.setItem('music-maker:composition-prompt', prompt)
  if (duration) elements.generationDuration.value = duration
  updateGenerationControls(); showPanel('aiGeneration')
}
let generatedFilePath = ''
let currentSearchSession = ''
let currentCandidate = null
let currentCandidateResult = null
let candidateIndex = -1
let candidateTotal = 0
let candidateOperation = null
let pendingAutoAdvance = false
let playbackRevision = 0
let prefetchKey = ''
let directSearchMode = false
let approvalRevision = 0
let searchRevision = 0
let activeSearchRequestId = ''
let hasMusicGenerationKey = undefined
let generationPending = false
let resolvingLocalCandidate = null
let musicAccessFailure = ''
let musicPlaybackRetry = 0
window.musicApp.onAudioAccess?.(event => {
  if (!currentCandidate || event.audioUrl !== currentCandidate.audioUrl) return
  musicAccessFailure = event.phase === 'error' ? event.message : ''
  byId('prefetchStatus').textContent = event.message
  setStatus(event.message, event.phase === 'error' ? 'error' : 'ready')
})
async function playMusicAudio(player) {
  // Chromium retains a failed media resource. A fresh load is required before
  // another play can retry the request and reopen an unfinished verification.
  if (player.error) {
    if (player.src.startsWith('music-preview:')) {
      const retryUrl = new URL(player.src)
      retryUrl.searchParams.set('retry', String(++musicPlaybackRetry))
      player.src = retryUrl.href
    }
    player.load()
  }
  try { await player.play() }
  catch (error) {
    if (error.name !== 'AbortError' && error.name !== 'NotAllowedError') setStatus(player === byId('candidatePlayer') && musicAccessFailure || '暂时无法播放，请再次点击播放重试，或打开来源页。', 'error')
    throw error
  }
}

async function preferLocalCandidate() {
  const candidate = currentCandidate, session = currentSearchSession, index = candidateIndex, revision = playbackRevision
  if (!candidate?.preview || candidateOperation || resolvingLocalCandidate === candidate || !window.musicApp.localCandidate) return
  resolvingLocalCandidate = candidate
  try {
    const result = await callMusic('localCandidate', { sessionId: session, index })
    if (!result.ok || !result.track || currentCandidate !== candidate || currentSearchSession !== session || candidateOperation || revision !== playbackRevision) return
    const player = byId('candidatePlayer'), position = player.currentTime, playing = !player.paused
    currentCandidate = { ...candidate, ...result.track }
    currentCandidateResult = { ...currentCandidateResult, track: currentCandidate }
    const localCandidate = currentCandidate
    player.addEventListener('loadedmetadata', () => {
      if (currentCandidate !== localCandidate) return
      if (Number.isFinite(player.duration)) player.currentTime = Math.min(position, Math.max(0, player.duration - 0.01))
      if (playing && revision === playbackRevision && !candidateOperation) void player.play().catch(() => {})
    }, { once: true })
    player.preload = 'metadata'
    player.src = currentCandidate.fileUrl
    player.load()
    byId('candidateMeta').textContent = [currentCandidate.artist, currentCandidate.duration ? `${currentCandidate.duration} 秒` : '', '本地音频'].filter(Boolean).join(' · ')
    prefetchKey = ''
    byId('prefetchStatus').textContent = byId('continuousPlayback').checked ? '播完自动下一首' : '已关闭连续试听 · 播完当前曲目后停止'
    document.dispatchEvent(new CustomEvent('music-candidate', { detail: currentCandidateResult }))
  } finally { if (resolvingLocalCandidate === candidate) resolvingLocalCandidate = null }
}
byId('candidatePlayer').addEventListener('play', () => { void preferLocalCandidate() })

function cancelCandidatePlayback() {
  playbackRevision++
  pendingAutoAdvance = false
  prefetchKey = ''
  byId('candidatePlayer').pause()
}

function updateCandidateControls() {
  for (const id of ['previousCandidate', 'nextCandidate', 'adoptCandidate']) byId(id).disabled = Boolean(candidateOperation) || (id !== 'adoptCandidate' && byId('playbackDock').dataset.mode === 'generated')
  document.querySelectorAll('.music-result-play').forEach(button => {
    button.disabled = Boolean(candidateOperation) || button.dataset.sourceOnly === 'true'
  })
}

function resetCandidateSession() {
  searchRevision++
  cancelCandidatePlayback()
  currentSearchSession = ''
  currentCandidate = null
  currentCandidateResult = null
  candidateIndex = -1
  candidateTotal = 0
  candidateOperation = null
  prefetchKey = ''
  byId('candidateCard').classList.add('hidden')
  byId('searchPlan').classList.add('hidden')
  byId('candidatePlayer').removeAttribute('src')
  byId('candidatePlayer').load()
  updateCandidateControls()
  if (typeof clearSearchResults === 'function') clearSearchResults()
}

function canContinueListening() {
  return currentSearchSession && byId('candidateCard').checkVisibility() && byId('continuousPlayback').checked
}

async function prefetchNextCandidate() {
  if (!canContinueListening()) return
  if (currentCandidate?.preview) { byId('prefetchStatus').textContent = '在线播放'; return }
  const nextIndex = typeof nextVisibleResultIndex === 'function' ? nextVisibleResultIndex(1) : undefined
  if (nextIndex === -1 || (nextIndex === undefined && candidateIndex + 1 >= candidateTotal)) {
    byId('prefetchStatus').textContent = '本批最后一首 · 播完后停止'
    return
  }
  const sessionId = currentSearchSession
  const index = candidateIndex
  const revision = playbackRevision
  const key = `${sessionId}:${index}`
  if (prefetchKey === key) return
  prefetchKey = key
  byId('prefetchStatus').textContent = nextIndex === undefined ? `正在预取第 ${index + 2} 首，不影响当前播放…` : '正在预取当前列表的下一首，不影响当前播放…'
  const result = await callMusic('prefetchNext', { sessionId, index, ...(nextIndex === undefined ? {} : { nextIndex }) })
  if (sessionId !== currentSearchSession || index !== candidateIndex || revision !== playbackRevision || !byId('continuousPlayback').checked) return
  byId('prefetchStatus').textContent = result.ok ? '下一首已就绪 · 播完自动接续' : '下一首尚未就绪 · 切歌时重试下载'
  if (!result.ok) prefetchKey = ''
}

function advanceAfterPlayback() {
  if (!canContinueListening()) return
  const nextIndex = typeof nextVisibleResultIndex === 'function' ? nextVisibleResultIndex(1) : undefined
  if (nextIndex === -1 || (nextIndex === undefined && candidateIndex + 1 >= candidateTotal)) {
    const total = nextIndex === undefined ? candidateTotal : playbackMusicResults().length
    byId('prefetchStatus').textContent = `当前列表 ${total} 首已试听完 · 可重新搜索或手动换歌`
    return
  }
  if (candidateOperation) { pendingAutoAdvance = true; return }
  pendingAutoAdvance = false
  void stepCandidate('nextCandidate', true)
}

byId('continuousPlayback').checked = localStorage.getItem('music-maker:continuousPlayback') !== 'false'
byId('continuousPlayback').addEventListener('change', () => {
  const enabled = byId('continuousPlayback').checked
  localStorage.setItem('music-maker:continuousPlayback', String(enabled))
  playbackRevision++
  pendingAutoAdvance = false
  prefetchKey = ''
  byId('prefetchStatus').textContent = enabled ? '播完自动下一首 · 播放时预取下一首' : '已关闭连续试听 · 播完当前曲目后停止'
  if (enabled && !byId('candidatePlayer').paused) void prefetchNextCandidate()
})
byId('candidatePlayer').addEventListener('playing', () => { void prefetchNextCandidate() })
byId('candidatePlayer').addEventListener('ended', advanceAfterPlayback)
byId('candidatePlayer').addEventListener('error', () => {
  if (currentCandidate && !candidateOperation) setStatus('这首音乐无法播放，可以点击下一首继续试听。', 'error')
})

function showPanel(panel) {
  const tabs = [...document.querySelectorAll('.workspace-tabs [role="tab"]')]
  const selected = tabs.find((tab) => tab.dataset.panel === panel)
  if (!selected || selected.disabled) return
  document.querySelector('.shell').dataset.panel = panel
  document.querySelector('.result-panel').dataset.panel = panel
  if (panel === 'acquisitionSection') byId('selectedDirectionSlot').append(byId('approvedDirection'))
  else byId('analysisResult').prepend(byId('approvedDirection'))
  const notesContainer = panel === 'acquisitionSection' ? byId('musicSidebarContent') : byId('ideaEditor')
  notesContainer.append(byId('openSkills'))
  if (innerWidth <= 760 && panel === 'acquisitionSection') window.scrollTo(0, 0)
  for (const tab of tabs) {
    const active = tab === selected
    tab.setAttribute('aria-selected', String(active))
    tab.tabIndex = active ? 0 : -1
    byId(tab.dataset.panel).classList.toggle('hidden', !active)
  }
  byId('emptyState').classList.toggle('hidden', Boolean(currentAnalysis))
  byId('directionContent').classList.toggle('hidden', !currentAnalysis)
  byId('approvedDirection').classList.toggle('hidden', !approvedConcept || panel === 'directionsPanel' || panel === 'aiGeneration' || (panel === 'acquisitionSection' && directSearchMode))
  if (panel === 'directionsPanel' || panel === 'aiGeneration') byId('analysisTitle').textContent = currentAnalysis?.title || '从需求开始'
  if (panel === 'aiGeneration') updateGenerationControls()
  document.querySelector('.result-scroll').scrollTop = 0
  document.dispatchEvent(new CustomEvent('music-panel-changed'))
}

for (const tab of document.querySelectorAll('.workspace-tabs [role="tab"]')) {
  tab.addEventListener('click', () => showPanel(tab.dataset.panel))
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const tabs = [...document.querySelectorAll('.workspace-tabs [role="tab"]')].filter((entry) => !entry.disabled)
    const index = tabs.indexOf(tab)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    tabs[next].focus()
    showPanel(tabs[next].dataset.panel)
  })
}
byId('changeDirection').addEventListener('click', () => showPanel('directionsPanel'))
byId('editMusicBrief').addEventListener('click', () => { showPanel('directionsPanel'); elements.script.focus() })
byId('planFromDirections').addEventListener('click', () => {
  if (!elements.script.value.trim()) { elements.script.focus(); setStatus('先写下你的配乐需求。', 'ready'); return }
  byId('analyze').click()
})
byId('openSkills').addEventListener('click', () => byId('skillsDialog').showModal())
byId('closeSkills').addEventListener('click', () => byId('skillsDialog').close())
document.addEventListener('play', (event) => {
  if (event.target.tagName === 'AUDIO') document.querySelectorAll('audio').forEach((audio) => { if (audio !== event.target) audio.pause() })
}, true)

async function callMusic(method, input) {
  try { return await window.musicApp[method](input) }
  catch (error) { return { ok: false, error: error.message || '音乐操作失败，请重试。' } }
}

function adoptionMessage(canvas) {
  return canvas?.imported ? `已加入画布「${canvas.canvasName}」的声音组 · 配乐` : '音乐已保留，打开画布后会自动加入声音组。'
}

async function adoptFile(button, track) {
  const label = button.textContent
  button.disabled = true
  button.textContent = '正在加入画布…'
  try {
    const result = await window.musicApp.adoptFile(track)
    if (!result.ok) throw new Error(result.error || '采用音乐失败。')
    button.textContent = result.canvas.imported ? '已加入声音组' : '已采用 · 待导入'
    setStatus(adoptionMessage(result.canvas), 'success')
  } catch (error) {
    button.textContent = label
    setStatus(error.message || '采用音乐失败，请重试。', 'error')
  } finally { button.disabled = false }
}

const providerLabels = {
  all: '全部网站',
  chosic: 'CHOSIC',
  audionautix: 'AUDIONAUTIX',
  pixabay: 'PIXABAY',
  freesound: 'FREESOUND',
  mixkit: 'MIXKIT',
  incompetech: 'INCOMPETECH',
}

function setStatus(message, tone = 'idle') {
  const status = byId('status')
  status.textContent = message
  status.title = message
  status.className = `status ${tone}`
}

function setLoading(button, active, busyLabel, idleLabel) {
  button.disabled = active
  if (button.id === 'analyze') document.body.classList.toggle('is-analyzing', active)
  button.classList.toggle('loading', active)
  button.querySelector('.button-label').textContent = active ? busyLabel : idleLabel
}

function readableBytes(bytes) {
  return Number.isFinite(bytes) ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : ''
}

function renderSkills(skills) {
  const container = byId('skillsList')
  container.replaceChildren()
  for (const skill of skills || []) {
    const details = document.createElement('details')
    details.className = 'skill-source'
    const summary = document.createElement('summary')
    summary.textContent = skill.name
    const pre = document.createElement('pre')
    pre.textContent = skill.content
    details.append(summary, pre)
    container.appendChild(details)
  }
}

function renderAnalysis(analysis, skills = [], input = { script: elements.script.value.trim(), targetDurationSeconds: Number(elements.duration.value), inputMode: 'auto' }) {
  stopBackgroundMusicSearch()
  directSearchMode = false
  approvalRevision++
  byId('directionsTab').disabled = false
  currentAnalysis = analysis
  currentPlanInput = { ...input }
  renderMusicResearch(analysis)
  approvedConcept = null
  compositionDirectionId = null
  manualComposition = true
  byId('generationPrompt').value = localStorage.getItem('music-maker:composition-prompt') || ''
  resetCandidateSession()
  generatedFilePath = ''
  byId('listenGenerated').classList.add('hidden')
  document.querySelectorAll('audio').forEach((audio) => audio.pause())
  byId('emptyState').classList.add('hidden')
  byId('directionContent').classList.remove('hidden')
  byId('analysisResult').classList.remove('hidden')
  byId('analysisTitle').textContent = analysis.title
  byId('storySummary').textContent = analysis.story_summary
  byId('subtext').textContent = analysis.subtext ? `${analysis.input_kind === 'brief' ? '音乐目标' : '情绪理解'}：${analysis.subtext}` : ''

  const arc = byId('arc')
  arc.replaceChildren()
  analysis.emotional_arc.forEach((item, index) => {
    const chip = document.createElement('span')
    chip.textContent = item
    arc.appendChild(chip)
    if (index < analysis.emotional_arc.length - 1) {
      const arrow = document.createElement('i')
      arrow.textContent = '→'
      arc.appendChild(arrow)
    }
  })

  const concepts = byId('conceptOptions')
  concepts.replaceChildren()
  analysis.concept_options.forEach((concept, index) => {
    const card = document.createElement('article')
    card.className = 'concept-card'
    const number = document.createElement('span')
    number.className = 'concept-number'
    number.textContent = `方向 ${index + 1}`
    const title = document.createElement('h3')
    title.id = `music-direction-${index}`
    title.textContent = concept.name
    const hook = document.createElement('strong')
    hook.textContent = concept.emotional_hook
    const reason = document.createElement('p')
    reason.textContent = concept.fit_reason
    const details = document.createElement('small')
    const direction = concept.audio_direction
    if (direction.bpm) {
      const tempo = document.createElement('span')
      tempo.className = 'concept-tempo'
      tempo.textContent = `${direction.bpm} BPM`
      number.append(tempo)
    }
    details.textContent = [direction.genre_style, direction.mood, direction.instruments.join('、')].filter(Boolean).join(' / ')
    const approve = document.createElement('button')
    approve.type = 'button'
    approve.className = 'secondary approve-concept'
    approve.textContent = '选择这个方向'
    approve.setAttribute('aria-describedby', title.id)
    approve.addEventListener('click', () => approveConcept(concept, card))
    const favorite = document.createElement('button')
    favorite.type = 'button'; favorite.className = 'secondary small favorite-direction'
    favorite.textContent = '♡ 收藏方向'; favorite.dataset.directionId = concept.id
    favorite.addEventListener('click', () => document.dispatchEvent(new CustomEvent('music-favorite-direction', {
      detail: { workflowId: analysis.workflowId, directionId: concept.id, button: favorite },
    })))
    const actions = document.createElement('div'); actions.className = 'concept-actions'; actions.append(approve, favorite)
    const feedback = document.createElement('div'); feedback.className = 'creative-save-feedback'
    feedback.id = `favoriteFeedback-${concept.id}`
    favorite.setAttribute('aria-describedby', feedback.id)
    card.append(number, title, hook, reason, details, actions, feedback)
    concepts.appendChild(card)
  })

  const beatMap = byId('beatMap')
  beatMap.replaceChildren()
  analysis.beat_map.forEach((beat) => {
    const row = document.createElement('article')
    row.className = `beat ${beat.silence_recommended ? 'silence' : ''}`
    const time = document.createElement('time')
    time.textContent = `${beat.start_second}–${beat.end_second} 秒`
    const body = document.createElement('div')
    const truth = document.createElement('strong')
    truth.textContent = beat.plot_truth
    const action = document.createElement('small')
    action.textContent = `${beat.silence_recommended ? '建议寻找能容纳留白的音乐：' : '音乐需求：'}${beat.music_requirement}`
    body.append(truth, action)
    row.append(time, body)
    beatMap.appendChild(row)
  })

  byId('searchQueries').replaceChildren()
  byId('approvedDirection').classList.add('hidden')
  byId('acquisitionSection').classList.add('hidden')
  byId('candidateCard').classList.add('hidden')
  byId('adoptionNote').classList.add('hidden')
  byId('libraryTracks').classList.add('hidden')
  byId('musicResult').classList.add('hidden')
  byId('searchEmpty').classList.remove('hidden')
  // Searching by keyword and browsing local files do not require a chosen direction.
  updateGenerationControls()
  byId('beatMap').classList.add('hidden')
  byId('toggleBeats').textContent = '展开'
  byId('toggleBeats').setAttribute('aria-expanded', 'false')
  showPanel('directionsPanel')
  renderSkills(skills)
  document.dispatchEvent(new CustomEvent('music-directions-rendered'))
}

async function approveConcept(concept, selectedCard, restoring = false) {
  if (approvedConcept === concept && !directSearchMode) { showPanel('acquisitionSection'); return }
  stopBackgroundMusicSearch()
  const revision = ++approvalRevision
  if (currentAnalysis?.workflowId && !restoring) {
    const result = await callMusic('approveDirection', { workflowId: currentAnalysis.workflowId, directionId: concept.id })
    if (revision !== approvalRevision) return
    if (!result.ok) { setStatus(result.error || '批准方向失败。', 'error'); return }
  }
  document.querySelectorAll('audio').forEach((audio) => audio.pause())
  approvedConcept = concept
  directSearchMode = false
  byId('conceptOptions').querySelectorAll('.concept-card').forEach(card => {
    const selected = card === selectedCard
    card.classList.toggle('approved', selected)
    const action = card.querySelector('.approve-concept')
    action.setAttribute('aria-current', String(selected))
    action.textContent = selected ? '已选，继续找音乐' : '选择这个方向'
  })

  const direction = concept.audio_direction
  byId('approvedName').textContent = concept.name
  byId('musicDirection').textContent = [direction.genre_style, direction.mood].filter(Boolean).join(' · ')
  byId('tempoKey').textContent = `${direction.bpm} BPM${direction.key ? ` · ${direction.key}` : ''}`
  byId('instrumentEnergy').textContent = `${direction.instruments.join('、')}${direction.energy_arc ? `；${direction.energy_arc}` : ''}`
  byId('approvedDirection').title = byId('instrumentEnergy').textContent
  byId('approvedDirection').classList.remove('hidden')
  byId('acquisitionSection').classList.remove('hidden')

  const queries = byId('searchQueries')
  queries.replaceChildren()
  concept.search_queries.forEach((query, index) => {
    const item = document.createElement('button')
    item.type = 'button'
    item.className = `query-chip${index === 0 ? ' selected' : ''}`
    item.dataset.query = query
    item.setAttribute('aria-pressed', String(index === 0))
    const english = document.createElement('span')
    english.className = 'query-english'
    english.textContent = query
    const note = document.createElement('span')
    note.className = 'query-note'
    note.textContent = musicQueryNote(query, concept.search_query_notes?.[index])
    item.append(english, note)
    item.addEventListener('click', () => {
      queries.querySelectorAll('.query-chip').forEach((node) => { node.classList.remove('selected'); node.setAttribute('aria-pressed', 'false') })
      item.classList.add('selected')
      item.setAttribute('aria-pressed', 'true')
    })
    queries.appendChild(item)
  })
  byId('generationPrompt').value = concept.generation_prompt
  manualComposition = false
  compositionDirectionId = concept.id
  if (!restoring) rememberCompositionDirection(concept.id)
  refreshMusicPromptEditor()
  byId('searchTab').disabled = false
  updateGenerationControls()
  byId('candidateCard').classList.add('hidden')
  byId('libraryTracks').classList.add('hidden')
  byId('musicResult').classList.add('hidden')
  resetCandidateSession()
  byId('adoptionNote').classList.add('hidden')
  byId('searchEmpty').classList.remove('hidden')
  generatedFilePath = ''
  byId('listenGenerated').classList.add('hidden')
  showPanel('acquisitionSection')
  if (!restoring) localStorage.setItem('music-maker:lastWorkspace', 'plan')
  setStatus(`已选择「${concept.name}」，搜索音乐或打开本地曲库开始试听。`, 'success')
}

function selectedQuery() {
  return byId('searchQueries').querySelector('.query-chip.selected')?.dataset.query || (directSearchMode ? elements.script.value.trim() : approvedConcept?.search_queries?.[0] || '')
}

function currentSearchProvider() {
  return document.querySelector('input[name="searchProvider"]:checked')?.value || 'pixabay'
}

function updateSearchProviderFields() {
  byId('freesoundKeyBlock').classList.toggle('hidden', currentSearchProvider() !== 'freesound')
  byId('providerHelp').classList.toggle('hidden', currentSearchProvider() === 'freesound')
  byId('providerHelp').textContent = currentSearchProvider() === 'pixabay'
    ? '如需网站验证，会打开窗口；通过后自动继续。'
    : currentSearchProvider() === 'all' ? '汇总各站结果；未配置 Freesound 密钥时跳过该站。'
      : '采用音乐时保留来源与授权说明。'
}

function renderCandidate(result, provider, autoplay = true) {
  currentCandidateResult = result
  currentSearchSession = result.sessionId
  currentCandidate = { ...result.track, provider: result.track.provider || provider }
  candidateIndex = result.index
  candidateTotal = result.total
  pendingAutoAdvance = false
  prefetchKey = ''
  byId('prefetchStatus').textContent = byId('continuousPlayback').checked ? '播完自动下一首 · 播放时预取下一首' : '已关闭连续试听 · 播完当前曲目后停止'
  const card = byId('candidateCard')
  card.classList.remove('hidden', 'adopted')
  byId('searchEmpty').classList.add('hidden')
  byId('libraryTracks').classList.add('hidden')
  byId('adoptionNote').classList.add('hidden')
  byId('candidateProvider').textContent = currentCandidate.provider === 'local' ? '本地曲库' : providerLabels[currentCandidate.provider] || currentCandidate.provider.toUpperCase()
  byId('candidateTitle').textContent = result.track.title
  byId('candidateTitle').title = result.track.title
  byId('candidateMeta').textContent = [result.track.artist, result.track.duration ? `${result.track.duration} 秒` : '', result.track.preview ? '在线播放' : '本地音频'].filter(Boolean).join(' · ')
  byId('candidatePosition').textContent = `候选 ${result.index + 1} / ${result.total}`
  byId('candidateLicense').textContent = result.track.license
  byId('openCandidateSource').hidden = !result.track.sourceUrl
  const player = byId('candidatePlayer')
  player.preload = result.track.preview ? 'none' : 'metadata'
  player.src = result.track.fileUrl
  musicAccessFailure = ''
  player.load()
  if (autoplay) {
    const session = currentSearchSession, index = candidateIndex
    playMusicAudio(player).catch((error) => {
      if (session === currentSearchSession && index === candidateIndex && error.name === 'NotAllowedError') {
        byId('prefetchStatus').textContent = '点击播放开始试听，之后会按连续试听设置接续'
      }
    })
  }
  byId('adoptCandidate').textContent = '采用音乐 · 加入画布'
  document.dispatchEvent(new CustomEvent('music-candidate', { detail: result }))
  if (typeof renderResultRows === 'function') renderResultRows()
  // Returning from favorites can restore a renderer snapshot taken before the download.
  if (result.track.preview) queueMicrotask(() => { void preferLocalCandidate() })
}

function setMusicGenerationKey(configured, mode, musicKey) {
  const channel = document.getElementById('musicGenerationChannel')
  if (channel) channel.textContent = mode === 'cli' ? 'CLI 账号'
    : musicKey ? '音乐设置中的 API Key' : mode === 'api' ? '模型接入中的 API Key' : 'API Key'
  hasMusicGenerationKey = typeof configured === 'boolean' ? configured : undefined
  updateGenerationControls()
}
function updateGenerationControls() {
  const messages = []
  if (hasMusicGenerationKey === false) messages.push('尚未连接 ElevenLabs，请在主软件“设置 → 音乐”登录账号或填写密钥。')
  if (hasMusicGenerationKey === undefined) messages.push('暂未读取到作曲配置，请返回主软件检查“设置 → 音乐”。')
  const durationValid = validGenerationDuration()
  elements.generationDuration.disabled = generationPending
  elements.generationDuration.setAttribute('aria-invalid', String(!durationValid))
  byId('generationDurationError').classList.toggle('hidden', durationValid)
  byId('generateTab').disabled = false
  byId('generate').disabled = generationPending || !durationValid || !byId('generationPrompt').value.trim() || hasMusicGenerationKey !== true
  byId('generationPrompt').disabled = generationPending
  byId('generationGuide').classList.toggle('hidden', !messages.length)
  byId('generationPrerequisites').textContent = messages.join(' ')
  updateCompositionDirections()
  byId('generationDescription').classList.remove('hidden')
  byId('compositionSource').textContent = manualComposition ? '当前：独立草稿，可直接填写提示词' : `当前：${compositionConcept()?.name || '所选方向'}的提示词，可直接修改`
  byId('newMusicComposition').disabled = generationPending
  byId('newMusicComposition').classList.toggle('hidden', manualComposition)
  if (typeof refreshMusicPromptEditor === 'function') refreshMusicPromptEditor()
}
byId('newMusicComposition').addEventListener('click', () => openManualComposition())

function validGenerationDuration() {
  const duration = Number(elements.generationDuration.value)
  return Number.isInteger(duration) && duration >= 3 && duration <= 600
}

byId('cancelAnalysis').addEventListener('click', async () => {
  byId('cancelAnalysis').disabled = true
  setStatus('正在取消分析…', 'working')
  await callMusic('cancelAnalysis')
})
byId('analyze').addEventListener('click', async () => {
  const script = elements.script.value.trim()
  const targetDurationSeconds = Number(elements.duration.value)
  if (!script) {
    setStatus('请输入剧本或配乐需求，例如“英雄登场”。', 'error')
    elements.script.focus()
    return
  }
  if (!Number.isInteger(targetDurationSeconds) || targetDurationSeconds < 3 || targetDurationSeconds > 600) {
    setStatus('目标时长必须是 3–600 秒之间的整数。', 'error')
    elements.duration.focus()
    return
  }

  const button = byId('analyze')
  byId('cancelAnalysis').classList.remove('hidden')
  byId('cancelAnalysis').disabled = false
  setLoading(button, true, '正在规划配乐', '规划配乐')
  setStatus('正在理解需求、规划音乐方向…', 'working')
  const result = await callMusic('analyzeScript', { script, targetDurationSeconds, inputMode: 'auto', submittedAt: Date.now() })
  byId('cancelAnalysis').classList.add('hidden')
  setLoading(button, false, '', '规划配乐')
  if (!result.ok) {
    setStatus(result.error || '剧本分析失败。', result.canceled ? 'ready' : 'error')
    return
  }
  renderAnalysis(result.analysis, result.skills, { script, targetDurationSeconds, inputMode: 'auto' })
  localStorage.setItem('music-maker:lastWorkspace', 'plan')
  showMusicPlanSaveState(result.planSaveWarning)
  document.dispatchEvent(new CustomEvent('music-plan-saved'))
  setStatus(result.planSaveWarning || '分析完成，方案已保存，选择一个音乐方向开始试听。', result.planSaveWarning ? 'error' : 'success')
})

byId('toggleBeats').addEventListener('click', () => {
  const map = byId('beatMap')
  const hidden = map.classList.toggle('hidden')
  byId('toggleBeats').textContent = hidden ? '展开' : '收起'
  byId('toggleBeats').setAttribute('aria-expanded', String(!hidden))
})

byId('chooseLibrary').addEventListener('click', async () => {
  const concept = approvedConcept
  const result = await callMusic('chooseLibrary')
  if (concept !== approvedConcept) return
  if (!result.ok) {
    if (!result.canceled) setStatus(result.error || '读取音乐库失败。', 'error')
    return
  }
  const container = byId('libraryTracks')
  musicLibraryPreviews.clear()
  container.replaceChildren()
  byId('localListCount').textContent = Math.min(20, result.tracks.length) + ' 首'
  if (result.tracks.length === 0) {
    container.textContent = '这个文件夹里没有可试听的音频文件。'
  } else {
    result.tracks.slice(0, 20).forEach((track, index) => {
      const row = document.createElement('div')
      row.className = 'library-track'
      const name = document.createElement('span')
      name.textContent = track.name
      name.title = track.name
      const adopt = document.createElement('button')
      adopt.className = 'secondary'
      adopt.textContent = '采用音乐'
      adopt.type = 'button'
      adopt.addEventListener('click', () => { void adoptFile(adopt, { filePath: track.filePath, title: track.name }) })
      row.append(musicGlass.heading(name), musicLibraryPreviews.create(track, index, row), adopt)
      row.addEventListener('contextmenu', (event) => {
        event.preventDefault()
        void window.musicApp.canvasMenu({ filePath: track.filePath, title: track.name })
      })
      container.appendChild(row)
    })
  }
  container.classList.remove('hidden')
  resetCandidateSession()
  byId('candidateCard').classList.add('hidden')
  byId('searchEmpty').classList.add('hidden')
  setStatus(`已读取本地音乐库：${result.tracks.length} 首。请人工试听确认是否符合剧情。`, 'success')
})

for (const [id, provider] of [
  ['searchPixabay', 'pixabay'],
  ['searchMixkit', 'mixkit'],
  ['searchIncompetech', 'incompetech'],
  ['searchFreesound', 'freesound'],
  ['searchChosic', 'chosic'],
  ['searchAudionautix', 'audionautix'],
  ['searchHaifan', 'haifan'],
]) {
  byId(id).addEventListener('click', async () => {
    byId('websiteSourcesPopover').hidePopover()
    await window.musicApp.openSearch({ provider, query: selectedQuery() })
  })
}

function updateSearchOptionsSummary() {
  const parts = [byId('smartSearchEnabled').checked ? '智能匹配' : '关键词直搜']
  if (byId('searchInstrumental').checked) parts.push('纯音乐')
  const min = byId('searchMinDuration').value, max = byId('searchMaxDuration').value
  if (min && max) parts.push(`${min}–${max} 秒`)
  const bpmMin = byId('searchBpmMin').value, bpmMax = byId('searchBpmMax').value
  if (bpmMin || bpmMax) parts.push(bpmMin && bpmMax ? `${bpmMin}–${bpmMax} BPM` : `${bpmMin ? '≥' : '≤'}${bpmMin || bpmMax} BPM`)
  byId('searchOptionsSummary').textContent = parts.join(' · ')
}

function clearSearchValidity() {
  for (const input of byId('searchForm').querySelectorAll('input')) input.setCustomValidity('')
}

byId('searchForm').addEventListener('input', () => {
  clearSearchValidity()
  updateSearchOptionsSummary()
})
// Native validation runs before submit; reveal a folded invalid field before it is focused.
byId('searchForm').addEventListener('invalid', event => {
  if (byId('searchAdvancedOptions').contains(event.target)) byId('searchAdvancedOptions').open = true
}, true)

function openSearchDialog(query) {
  if (byId('startAutoSearch').disabled) { byId('searchDialog').showModal(); return }
  const duration = Number(elements.duration.value) || currentAnalysis?.target_duration_seconds || 60
  byId('autoSearchQuery').value = query
  byId('searchMinDuration').value = Math.max(1, duration - 15)
  byId('searchMaxDuration').value = Math.min(600, duration + 60)
  byId('searchDialogStatus').textContent = ''
  byId('sourceSearchProgress').replaceChildren()
  byId('searchRouteNote').textContent = directSearchMode ? '' : `配乐方向：${approvedConcept?.name || ''}`
  byId('searchInstrumental').checked = !directSearchMode && approvedConcept?.force_instrumental === true
  clearSearchValidity()
  updateSearchOptionsSummary()
  byId('searchDialog').showModal()
}
byId('openAutoSearch').addEventListener('click', () => {
  if (!byId('searchEmpty').classList.contains('hidden')) { byId('searchStarterForm').requestSubmit(); return }
  if (!approvedConcept && !directSearchMode) return
  openSearchDialog(directSearchMode ? (selectedQuery() || elements.script.value.trim()) : selectedQuery())
})
byId('directSearch').addEventListener('click', () => {
  const query = elements.script.value.trim()
  if (!query || query.length > 1000) { setStatus('直接搜索请输入 1–1000 字的关键词或音乐需求；完整剧本请点击“规划配乐”。', 'error'); return }
  directSearchMode = true
  approvalRevision++
  resetCandidateSession()
  byId('emptyState').classList.add('hidden')
  byId('analysisResult').classList.remove('hidden')
  byId('analysisTitle').textContent = '关键词找音乐'
  byId('directionsTab').disabled = false
  byId('searchTab').disabled = false
  updateGenerationControls()
  byId('searchQueries').replaceChildren(document.createTextNode(query))
  byId('candidateCard').classList.add('hidden')
  byId('searchEmpty').classList.remove('hidden')
  showPanel('acquisitionSection')
  openSearchDialog(query)
})

for (const radio of document.querySelectorAll('input[name="searchProvider"]')) {
  radio.addEventListener('change', updateSearchProviderFields)
}

byId('closeSearchDialog').addEventListener('click', () => byId('searchDialog').close())
function stopBackgroundMusicSearch() {
  if (byId('startAutoSearch').disabled) {
    searchRevision++
    activeSearchRequestId = ''
    void callMusic('cancelSearch')
    setLoading(byId('startAutoSearch'), false, '', '开始搜索')
    byId('backgroundSearch').classList.add('hidden')
    document.dispatchEvent(new CustomEvent('music-search-stopped'))
    setStatus('已取消搜索。', 'ready')
  }
}
for (const id of ['cancelSearch', 'cancelBackgroundSearch']) byId(id).addEventListener('click', () => {
  stopBackgroundMusicSearch()
  byId('searchDialog').close()
})

byId('getFreesoundKey').addEventListener('click', async () => {
  await window.musicApp.openSource('https://freesound.org/apiv2/apply/')
})

byId('searchForm').addEventListener('submit', async (event) => {
  event.preventDefault()
  const button = byId('startAutoSearch')
  if (button.disabled) return
  clearSearchValidity()
  const query = byId('autoSearchQuery').value.trim()
  if (!query || query.length > 1000) byId('autoSearchQuery').setCustomValidity('请输入 1–1000 字的搜索词。')
  if (Number(byId('searchMinDuration').value) > Number(byId('searchMaxDuration').value)) {
    byId('searchMaxDuration').setCustomValidity('最长时长不能小于最短时长。')
  }
  if (byId('searchBpmMin').value && byId('searchBpmMax').value && Number(byId('searchBpmMin').value) > Number(byId('searchBpmMax').value)) {
    byId('searchBpmMax').setCustomValidity('最高 BPM 不能小于最低 BPM。')
  }
  if (!byId('searchForm').reportValidity()) return
  const provider = currentSearchProvider()
  const concept = approvedConcept
  const revision = ++searchRevision
  const requestId = `${Date.now()}-${revision}`
  const input = {
    provider,
    browse: true,
    previewOnly: true,
    requestId,
    smart: byId('smartSearchEnabled').checked,
    workflowId: directSearchMode ? undefined : currentAnalysis?.workflowId,
    directionId: directSearchMode ? undefined : approvedConcept?.id,
    bpmMin: Number(byId('searchBpmMin').value) || null,
    bpmMax: Number(byId('searchBpmMax').value) || null,
    instrumental: byId('searchInstrumental').checked,
    query,
    minDuration: Number(byId('searchMinDuration').value),
    maxDuration: Number(byId('searchMaxDuration').value),
  }
  activeSearchRequestId = requestId
  setLoading(button, true, '正在搜索', '开始搜索')
  byId('sourceSearchProgress').replaceChildren()
  byId('searchDialogStatus').textContent = ''
  byId('backgroundSearch').classList.remove('hidden')
  byId('backgroundSearchText').textContent = `正在从 ${providerLabels[provider] || provider} 搜索音乐…`
  byId('searchDialog').close()
  showPanel('acquisitionSection')
  setStatus('正在搜索音乐…', 'working')
  const result = await callMusic('autoSearch', input)
  // A cancelled request may finish after its replacement. It must not clear the new progress.
  if (activeSearchRequestId !== requestId) return
  activeSearchRequestId = ''
  setLoading(button, false, '', '开始搜索')
  byId('backgroundSearch').classList.add('hidden')
  if (concept !== approvedConcept || revision !== searchRevision) return
  if (!result.ok) {
    document.dispatchEvent(new CustomEvent('music-workflow', { detail: result }))
    byId('searchDialogStatus').textContent = result.error || '自动搜索失败。'
    byId('searchDialogStatus').className = 'status error'
    if (!byId('searchDialog').open) setStatus(result.error || '搜索失败，请重试。', 'error')
    return
  }
  if (browsedSearchSession !== result.sessionId) resetCandidateSession()
  renderSearchResults(result)
  if (result.track) renderCandidate(result, provider, false)
  else if (!currentCandidate) byId('candidateCard').classList.add('hidden')
  setStatus(result.warning || `已找到 ${result.total} 首候选。${result.plan ? '已完成元数据匹配评估；请试听确认。' : '按来源返回顺序试听。'}`, result.warning ? 'ready' : 'success')
})

async function stepCandidate(method, automatic = false) {
  if (!currentSearchSession || candidateOperation) return
  const selectedIndex = typeof nextVisibleResultIndex === 'function' ? nextVisibleResultIndex(method === 'previousCandidate' ? -1 : 1, !automatic) : undefined
  if (selectedIndex !== undefined) {
    if (selectedIndex >= 0) await selectMusicResult(selectedIndex, true, currentSearchSession)
    return
  }
  const session = currentSearchSession
  const concept = approvedConcept
  const provider = currentCandidate?.provider || 'pixabay'
  const operation = Symbol('switch')
  candidateOperation = operation
  const revision = playbackRevision
  pendingAutoAdvance = false
  byId('candidatePlayer').pause()
  updateCandidateControls()
  setStatus(automatic ? '本首已播完，正在接续下一首…' : '正在读取候选音乐…', 'working')
  try {
    const result = await callMusic(method, session)
    if (session !== currentSearchSession || concept !== approvedConcept || candidateOperation !== operation) return
    if (!result.ok) {
      byId('prefetchStatus').textContent = '切歌失败 · 点击下一首可重试'
      setStatus(result.error || '读取候选失败。', 'error'); return
    }
    renderCandidate(result, provider, revision === playbackRevision && (!automatic || byId('continuousPlayback').checked))
    setStatus(`正在试听第 ${result.index + 1} 首，请试听后采用。`, 'success')
  } finally {
    if (candidateOperation === operation) { candidateOperation = null; updateCandidateControls() }
  }
}

byId('previousCandidate').addEventListener('click', () => { void stepCandidate('previousCandidate') })
byId('nextCandidate').addEventListener('click', () => { void stepCandidate('nextCandidate') })

byId('adoptCandidate').addEventListener('click', async () => {
  if (!currentCandidate || candidateOperation) return
  const candidate = currentCandidate
  const session = currentSearchSession
  const button = byId('adoptCandidate')
  const operation = Symbol('adopt')
  candidateOperation = operation
  updateCandidateControls()
  button.textContent = '正在加入画布…'
  try {
    const result = await window.musicApp.adoptCandidate(session)
    if (!result.ok) throw new Error(result.error || '采用失败。')
    if (currentCandidate !== candidate || candidateOperation !== operation) return
    currentCandidate = { ...candidate, ...result.track }
    byId('candidateCard').classList.add('adopted')
    button.textContent = result.canvas?.imported ? '已加入声音组' : '已采用 · 待导入'
    byId('adoptionNote').textContent = adoptionMessage(result.canvas)
    byId('adoptionNote').classList.remove('hidden')
    setStatus(adoptionMessage(result.canvas), 'success')
  } catch (error) {
    if (currentCandidate === candidate) button.textContent = '采用音乐 · 加入画布'
    setStatus(error.message || '采用失败，请重试。', 'error')
  } finally {
    if (candidateOperation === operation) {
      candidateOperation = null
      updateCandidateControls()
      if (pendingAutoAdvance && byId('candidatePlayer').ended) advanceAfterPlayback()
    }
  }
})

byId('adoptGenerated').addEventListener('click', () => {
  if (generatedFilePath) void adoptFile(byId('adoptGenerated'), { filePath: generatedFilePath, title: currentAnalysis?.title || '生成音乐' })
})

byId('saveCandidate').addEventListener('click', async () => {
  if (typeof saveMusicTrackAs === 'function' && currentSearchSession) { void saveMusicTrackAs(currentCandidate, candidateIndex); return }
  if (!currentCandidate?.filePath) return
  const result = await window.musicApp.saveAs({ sourcePath: currentCandidate.filePath, title: currentCandidate.title })
  if (result.ok) setStatus(`已保存：${result.filePath}`, 'success')
  else if (!result.canceled) setStatus(result.error || '保存失败。', 'error')
})

byId('openCandidateSource').addEventListener('click', async () => {
  if (currentCandidate?.sourceUrl) await window.musicApp.openSource(currentCandidate.sourceUrl)
})

byId('generate').addEventListener('click', async () => {
  if (!byId('generationPrompt').value.trim() || generationPending || hasMusicGenerationKey !== true) return
  if (!validGenerationDuration()) { updateGenerationControls(); elements.generationDuration.focus(); return }
  const durationSeconds = Number(elements.generationDuration.value)
  const title = manualComposition ? 'AI 作曲' : currentAnalysis?.title || 'AI 作曲'
  const concept = compositionConcept()
  const prompt = byId('generationPrompt').value
  generationPending = true
  updateGenerationControls()
  const saved = await flushMusicPromptSaves()
  if (!saved || compositionConcept() !== concept) {
    generationPending = false; updateGenerationControls()
    if (!saved) setStatus('提示词尚未保存成功，请重试保存后再生成。', 'error')
    return
  }
  const button = byId('generate')
  setLoading(button, true, '正在生成，请稍候', '生成 AI 音乐')
  setStatus('正在根据作曲提示词生成音乐，较长音乐可能需要几分钟……', 'working')
  const result = await callMusic('generate', {
    title,
    prompt,
    durationSeconds,
    forceInstrumental: concept?.force_instrumental !== false,
  })
  setLoading(button, false, '', '生成 AI 音乐')
  generationPending = false
  updateGenerationControls()
  if (!result.ok) {
    setStatus(result.error || '生成失败，请重试。', 'error')
    return
  }
  if (compositionConcept() !== concept) return
  generatedFilePath = result.filePath
  byId('favoriteGenerated').dataset.favoriteId = result.favoriteId || ''
  byId('adoptGenerated').textContent = '采用音乐 · 加入画布'
  const player = byId('player')
  player.src = result.fileUrl
  player.load()
  byId('resultName').textContent = title
  byId('resultName').title = title
  byId('resultMeta').textContent = `${durationSeconds} 秒 · ${readableBytes(result.bytes)}`
  byId('musicResult').classList.remove('hidden')
  byId('listenGenerated').classList.remove('hidden')
  document.dispatchEvent(new CustomEvent('music-generated'))
  setStatus(result.historyWarning || '生成完成，已保存到「我的收藏 → AI 生成」。', result.historyWarning ? 'error' : 'success')
})

byId('listenGenerated').addEventListener('click', () => { if (generatedFilePath) void playMusicAudio(byId('player')).catch(() => {}) })
byId('saveAs').addEventListener('click', async () => {
  if (!generatedFilePath) return
  const result = await window.musicApp.saveAs({ sourcePath: generatedFilePath, title: currentAnalysis?.title })
  if (result.ok) setStatus(`已保存：${result.filePath}`, 'success')
  else if (!result.canceled) setStatus(result.error || '保存失败。', 'error')
})

byId('showFile').addEventListener('click', async () => {
  if (generatedFilePath) await window.musicApp.showFile(generatedFilePath)
})

for (const id of ['script', 'duration', 'generationDuration']) {
  const element = elements[id]
  const stored = localStorage.getItem(`music-maker:${id}`)
  if (stored !== null) {
    if (element.type === 'checkbox') element.checked = stored === 'true'
    else element.value = stored
  }
  element.addEventListener('input', () => {
    localStorage.setItem(`music-maker:${id}`, element.type === 'checkbox' ? String(element.checked) : element.value)
    if (id === 'generationDuration') updateGenerationControls()
  })
}

if (!validGenerationDuration()) elements.generationDuration.value = '60'
updateGenerationControls()
updateSearchProviderFields()

window.musicApp.listSkills().then((result) => {
  if (result.ok) renderSkills(result.skills)
})

/* global renderMusicResearch, musicQueryNote, clearSearchResults, nextVisibleResultIndex, playbackMusicResults, renderResultRows, renderSearchResults, selectMusicResult */
