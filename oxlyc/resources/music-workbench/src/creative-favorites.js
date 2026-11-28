/* global manualComposition, compositionConcept, openManualComposition, byId, callMusic, currentAnalysis, currentPlanInput, approvedConcept, elements, generationPending,
   candidateOperation, musicPlanBusy, restoreMusicPlan, flushMusicPromptSaves, showPanel,
   showSearchPage, setStatus, updateGenerationControls, renderFavoriteButton, revealSearchWorkspace */
let creativeFavoriteItems = [], favoriteKind = 'music', audioFavoriteCount = 0, creativeFavoriteBusy = false
let creativeFavoritesRevision = 0
const creativeFavoritePending = new Set(), creativeFavoriteErrors = new Map(), creativeFeedbackStates = new WeakMap()
function updateFavoriteCounts() {
  const directions = creativeFavoriteItems.filter(item => item.kind === 'direction').length
  const prompts = creativeFavoriteItems.filter(item => item.kind === 'prompt').length
  byId('musicFavoritesCount').textContent = audioFavoriteCount
  byId('directionFavoritesCount').textContent = directions
  byId('promptFavoritesCount').textContent = prompts
  byId('favoriteCount').textContent = byId('favoriteHeaderCount').textContent = audioFavoriteCount + directions + prompts || ''
  byId('openFavorites').setAttribute('aria-label', `我的收藏，${audioFavoriteCount} 首音乐，${directions} 个方向，${prompts} 条提示词`)
}
function creativeIdentity(concept, input) {
  return JSON.stringify({ direction: concept, input: { script: input?.script, targetDurationSeconds: input?.targetDurationSeconds,
    inputMode: input?.inputMode }, forceInstrumental: concept?.force_instrumental !== false })
}
function creativeSaveState(kind, directionId = kind === 'prompt' ? compositionConcept()?.id : approvedConcept?.id) {
  let concept = currentAnalysis?.concept_options.find(item => item.id === directionId)
  let input = currentPlanInput
  if (kind === 'prompt' && concept) {
    concept = { ...concept, generation_prompt: byId('generationPrompt').value, force_instrumental: concept.force_instrumental !== false }
    input = { ...input, targetDurationSeconds: Number(elements.generationDuration.value) }
  }
  if (kind === 'prompt' && manualComposition) {
    concept = { id: 'composition', name: '独立作曲提示词', generation_prompt: byId('generationPrompt').value, force_instrumental: true }
    input = { script: '', inputMode: 'composition', targetDurationSeconds: Number(elements.generationDuration.value) }
  }
  const identity = creativeIdentity(concept, input), key = `${currentAnalysis?.workflowId}:${kind}:${identity}`
  const saved = creativeFavoriteItems.find(item => item.kind === kind && creativeIdentity(
    item.snapshot.analysis.concept_options.find(option => option.id === item.directionId), item.snapshot.input) === identity)
  return { key, saved, busy: creativeFavoritePending.has(key), error: creativeFavoriteErrors.get(key) }
}
function openCreativeFavorites(kind) {
  revealSearchWorkspace(); showSearchPage('favorites')
  document.querySelector(`[data-favorite-kind="${kind}"]`).click()
}
function renderCreativeSaveButton(button, kind, state) {
  const name = kind === 'direction' ? '方向' : '提示词'
  renderFavoriteButton(button, state.saved, state.busy)
  button.querySelector('.favorite-label').textContent = state.busy ? '收藏中…' : state.saved ? `已收藏${name}` : `收藏${name}`
  button.title = state.busy ? '正在保存收藏' : state.saved ? `查看已收藏的${name}` : `收藏当前${name}的独立副本`
  button.disabled = state.busy || (kind === 'prompt' && (generationPending || !byId('generationPrompt').value.trim()))
  const feedback = kind === 'direction' ? button.closest('.concept-card').querySelector('.creative-save-feedback') : byId('promptFavoriteFeedback')
  const feedbackState = state.busy ? 'pending' : state.error ? 'error' : state.saved ? 'saved' : 'idle'
  const feedbackKey = `${state.key}:${feedbackState}:${state.error || ''}`
  if (creativeFeedbackStates.get(feedback) === feedbackKey) return
  creativeFeedbackStates.set(feedback, feedbackKey)
  feedback.dataset.state = feedbackState
  const message = document.createElement('span'); message.setAttribute('role', 'status'); message.setAttribute('aria-live', 'polite')
  message.textContent = state.busy ? '正在保存，请稍候…' : state.error ? `收藏失败：${state.error} 可再次点击重试。`
    : state.saved ? kind === 'direction' ? '已保存到「配乐方向」' : `已保存到「AI 作曲提示词」· ${state.saved.snapshot.input.targetDurationSeconds} 秒`
      : kind === 'prompt' && compositionConcept() ? '收藏当前提示词和时长，后续修改不影响已收藏版本。' : ''
  feedback.replaceChildren(message)
  if (state.saved && !state.busy && !state.error) {
    const view = document.createElement('button'); view.type = 'button'; view.textContent = '查看收藏'
    view.addEventListener('click', () => openCreativeFavorites(kind)); feedback.append(view)
  }
}
function refreshDirectionFavoriteButtons() {
  for (const button of document.querySelectorAll('.favorite-direction')) {
    renderCreativeSaveButton(button, 'direction', creativeSaveState('direction', button.dataset.directionId))
  }
  renderCreativeSaveButton(byId('favoriteMusicPrompt'), 'prompt', creativeSaveState('prompt'))
}
async function refreshCreativeFavorites() {
  if (!window.musicApp.creativeFavorites) return
  const revision = ++creativeFavoritesRevision
  const result = await callMusic('creativeFavorites')
  if (revision !== creativeFavoritesRevision) return
  if (!result.ok) { byId('creativeFavoritesStatus').textContent = result.error; return }
  creativeFavoriteItems = result.items
  updateFavoriteCounts(); refreshDirectionFavoriteButtons(); renderCreativeFavorites()
}
function renderCreativeFavorites() {
  const items = creativeFavoriteItems.filter(item => item.kind === favoriteKind)
  byId('creativeFavoritesStatus').textContent = items.length
    ? '收藏保存独立副本，删除原方案不影响使用。使用收藏不会自动生成或扣费。'
    : favoriteKind === 'direction' ? '还没有收藏配乐方向。三个方向卡片都可以收藏。' : '还没有收藏提示词。在 AI 作曲中编辑好提示词后，点击“收藏提示词”。'
  const list = byId('creativeFavoriteList'); list.replaceChildren()
  for (const item of items) {
    const concept = item.snapshot.analysis.concept_options.find(option => option.id === item.directionId)
    const row = document.createElement('article'); row.className = 'creative-favorite-entry'; row.dataset.favoriteId = item.id
    const title = document.createElement('strong'); title.textContent = item.title
    const meta = document.createElement('small'); meta.textContent = `${new Date(item.createdAt).toLocaleString('zh-CN', { hour12: false })} · ${item.snapshot.input.targetDurationSeconds} 秒`
    const description = document.createElement('p')
    description.textContent = item.kind === 'prompt' ? concept.generation_prompt : [concept.emotional_hook, concept.fit_reason,
      concept.audio_direction?.genre_style, concept.audio_direction?.mood, concept.audio_direction?.instruments?.join('、')].filter(Boolean).join(' · ')
    const details = document.createElement('details'), summary = document.createElement('summary'), original = document.createElement('p')
    summary.textContent = '查看原始需求'; original.textContent = item.snapshot.input.script; details.append(summary, original)
    const actions = document.createElement('div'); actions.className = 'creative-favorite-actions'
    const use = document.createElement('button'); use.type = 'button'; use.className = 'secondary use-creative-favorite'
    use.textContent = item.kind === 'direction' ? '使用这个方向 ↗' : '使用提示词 ↗'; use.disabled = creativeFavoriteBusy
    use.addEventListener('click', () => { void useCreativeFavorite(item) })
    const copy = document.createElement('button'); copy.type = 'button'; copy.className = 'ghost small'
    copy.textContent = item.kind === 'prompt' ? '复制提示词' : '复制方向'
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(item.kind === 'prompt' ? concept.generation_prompt : `${item.title}\n${description.textContent}`); setStatus('已复制。', 'success') }
      catch { setStatus('复制失败，可以选中文字手动复制。', 'error') }
    })
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'ghost small remove-creative-favorite'
    remove.textContent = '取消收藏'; remove.disabled = creativeFavoriteBusy
    remove.addEventListener('click', async () => {
      remove.disabled = true
      const result = await callMusic('removeCreativeFavorite', { id: item.id })
      if (result.ok) { await refreshCreativeFavorites(); setStatus('已取消收藏，原方案和音乐文件保留。', 'success') }
      else { remove.disabled = false; setStatus(result.error, 'error') }
    })
    actions.append(use, copy, remove); row.append(title, meta, description, details, actions); list.append(row)
  }
}
async function useCreativeFavorite(item) {
  if (creativeFavoriteBusy || musicPlanBusy || generationPending || candidateOperation || byId('analyze').disabled) {
    setStatus('请等待当前操作完成后再使用收藏。', 'ready'); return
  }
  creativeFavoriteBusy = true; renderCreativeFavorites()
  try {
    if (!await flushMusicPromptSaves()) { setStatus('当前提示词还未保存，请先重试保存。', 'error'); return }
    const result = await callMusic('useCreativeFavorite', { id: item.id })
    if (result.ok && result.composition) { openManualComposition(result.composition.prompt, result.composition.duration); return }
    if (!result.ok) { setStatus(result.error, 'error'); return }
    await restoreMusicPlan(result.planId)
    if (currentAnalysis?.workflowId !== result.planId) return
    if (item.kind === 'prompt') {
      elements.generationDuration.value = item.snapshot.input.targetDurationSeconds
      localStorage.setItem('music-maker:generationDuration', elements.generationDuration.value)
      approvedConcept.force_instrumental = result.forceInstrumental
      updateGenerationControls(); showPanel('aiGeneration')
    } else { showSearchPage('current'); showPanel('acquisitionSection') }
    setStatus(result.warning || `已载入收藏${item.kind === 'prompt' ? '提示词' : '方向'}，可继续修改或查找音乐。`, result.warning ? 'ready' : 'success')
  } finally { creativeFavoriteBusy = false; renderCreativeFavorites() }
}
document.querySelectorAll('[data-favorite-kind]').forEach(button => button.addEventListener('click', () => {
  favoriteKind = button.dataset.favoriteKind
  document.querySelectorAll('[data-favorite-kind]').forEach(tab => tab.setAttribute('aria-pressed', String(tab === button)))
  byId('audioFavoritesPanel').classList.toggle('hidden', favoriteKind !== 'music')
  byId('creativeFavoritesPanel').classList.toggle('hidden', favoriteKind === 'music')
  byId('favoriteSort').closest('label').classList.toggle('hidden', favoriteKind !== 'music')
  renderCreativeFavorites(); void refreshCreativeFavorites()
}))
document.addEventListener('music-favorites-count', event => { audioFavoriteCount = event.detail; updateFavoriteCounts() })
document.addEventListener('music-directions-rendered', refreshDirectionFavoriteButtons)
document.addEventListener('music-prompt-state-changed', refreshDirectionFavoriteButtons)
async function saveCreativeFavorite(input) {
  const state = creativeSaveState(input.kind, input.directionId)
  if (state.busy) return
  if (state.saved) { openCreativeFavorites(input.kind); return }
  creativeFavoritePending.add(state.key); creativeFavoriteErrors.delete(state.key); refreshDirectionFavoriteButtons()
  try {
    if (!await flushMusicPromptSaves()) throw new Error('提示词修改尚未保存，请先重试保存。')
    const result = await callMusic('addCreativeFavorite', input)
    if (!result.ok) throw new Error(result.error || '保存失败')
    // Show success from the write receipt, without waiting for a second list request.
    creativeFavoritesRevision++
    creativeFavoriteItems = [result.item, ...creativeFavoriteItems.filter(item => item.id !== result.item.id)]
    updateFavoriteCounts(); renderCreativeFavorites()
    setStatus(input.kind === 'direction' ? '配乐方向已收藏。' : '当前提示词和作曲时长已收藏。', 'success')
  } catch (error) {
    creativeFavoriteErrors.set(state.key, error.message || '保存失败')
    setStatus(`收藏失败：${error.message || '请重试'}`, 'error')
  } finally { creativeFavoritePending.delete(state.key); refreshDirectionFavoriteButtons() }
}
document.addEventListener('music-favorite-direction', event => {
  const { workflowId, directionId } = event.detail
  void saveCreativeFavorite({ kind: 'direction', workflowId, directionId })
})
byId('favoriteMusicPrompt').addEventListener('click', () => {
  if (!byId('generationPrompt').value.trim() || generationPending) return
  const input = { kind: 'prompt', standalone: manualComposition, workflowId: currentAnalysis?.workflowId, directionId: compositionConcept()?.id,
    prompt: byId('generationPrompt').value, durationSeconds: Number(elements.generationDuration.value), forceInstrumental: compositionConcept()?.force_instrumental !== false }
  void saveCreativeFavorite(input)
})
byId('openFavorites').addEventListener('click', () => { void refreshCreativeFavorites() })
window.musicApp.onFavoritesChanged?.(() => { void refreshCreativeFavorites() })
void refreshCreativeFavorites()
