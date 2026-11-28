/* global manualComposition, compositionConcept, restoreCompositionDirection, byId, callMusic, currentAnalysis:writable, approvedConcept:writable, approvalRevision, searchRevision,
   elements, generationPending, candidateOperation, renderAnalysis, approveConcept, showPanel, setStatus,
   revealSearchWorkspace, showSearchPage, updateGenerationControls, positionFavoritePopover */
/* exported musicPlansReady, showMusicPlanSaveState, refreshMusicPromptEditor, saveEditedMusicPrompt, flushMusicPromptSaves */
let musicPlanEntries = [], musicPlanPage = 0, musicPlanBusy = false, deletingMusicPlan = null
const musicPromptWrites = new Map(), MUSIC_PLAN_PAGE_SIZE = 10
const promptDraftKey = (id, direction) => `music-maker:prompt-draft:${id}:${direction}`

function showMusicPlanSaveState(message = '') {
  byId('musicPlanSaveWarning').classList.toggle('hidden', !message)
  byId('musicPlanSaveMessage').textContent = message
}
function refreshMusicPromptEditor() {
  const concept = compositionConcept()
  byId('favoriteMusicPrompt').disabled = generationPending || !byId('generationPrompt').value.trim()
  byId('restoreMusicPrompt').disabled = generationPending || !concept || concept.generation_prompt === (concept.original_generation_prompt || concept.generation_prompt)
  const pending = concept && musicPromptWrites.get(promptDraftKey(currentAnalysis?.workflowId, concept.id))
  byId('musicPromptSaveStatus').textContent = !concept ? '独立作曲草稿，修改自动保存在本机' : pending?.failed ? (pending.journaled ? '保存失败，修改已暂存本机' : '保存失败，请保留窗口并重试') : pending ? '正在保存…' : '修改自动保存'
  byId('retryMusicPromptSave').classList.toggle('hidden', !pending?.failed)
  document.dispatchEvent(new CustomEvent('music-prompt-state-changed'))
}
function queueMusicPromptSave(workflowId, concept) {
  if (!workflowId || !window.musicApp.saveMusicPrompt) return
  const key = promptDraftKey(workflowId, concept.id)
  const payload = { workflowId, directionId: concept.id, prompt: concept.generation_prompt }
  // The synchronous draft survives closing the renderer before IPC finishes.
  const previous = musicPromptWrites.get(key), entry = { failed: false, journaled: false }
  try { localStorage.setItem(key, JSON.stringify(payload)); entry.journaled = true } catch { /* The normal file save can still succeed. */ }
  entry.promise = Promise.resolve(previous?.promise).then(async () => {
    const result = await callMusic('saveMusicPrompt', payload)
    if (musicPromptWrites.get(key) === entry) {
      if (result.ok) { localStorage.removeItem(key); musicPromptWrites.delete(key) }
      else entry.failed = true
      if (result.warning && currentAnalysis?.workflowId === workflowId) showMusicPlanSaveState(result.warning)
      refreshMusicPromptEditor()
    }
    return result.ok
  })
  musicPromptWrites.set(key, entry)
  refreshMusicPromptEditor()
}
function saveEditedMusicPrompt() {
  if (manualComposition) {
    localStorage.setItem('music-maker:composition-prompt', byId('generationPrompt').value)
    updateGenerationControls(); refreshMusicPromptEditor(); return
  }
  const concept = compositionConcept()
  if (!concept) return
  concept.original_generation_prompt ??= concept.generation_prompt
  concept.generation_prompt = byId('generationPrompt').value
  localStorage.setItem('music-maker:lastWorkspace', 'plan')
  queueMusicPromptSave(currentAnalysis?.workflowId, concept)
  updateGenerationControls(); refreshMusicPromptEditor()
}
async function flushMusicPromptSaves() {
  if (manualComposition) return true
  await Promise.all([...musicPromptWrites.values()].map(entry => entry.promise))
  return !musicPromptWrites.get(promptDraftKey(currentAnalysis?.workflowId, compositionConcept()?.id))?.failed
}
byId('generationPrompt').addEventListener('input', saveEditedMusicPrompt)
if (manualComposition) byId('generationPrompt').value = localStorage.getItem('music-maker:composition-prompt') || ''
byId('restoreMusicPrompt').addEventListener('click', () => {
  const concept = compositionConcept()
  if (!concept || generationPending) return
  byId('generationPrompt').value = concept.original_generation_prompt ?? concept.generation_prompt
  saveEditedMusicPrompt()
})
byId('retryMusicPromptSave').addEventListener('click', saveEditedMusicPrompt)
byId('retryMusicPlanSave').addEventListener('click', async () => {
  const id = currentAnalysis?.workflowId
  if (!id) return
  const result = await callMusic('saveMusicPlan', id)
  if (currentAnalysis?.workflowId !== id) return
  showMusicPlanSaveState(result.ok ? result.warning || '' : result.error || '保存失败，请重试。')
  if (result.ok) { void refreshMusicPlans(); setStatus('配乐方案已保存。', 'success') }
})

async function refreshMusicPlans() {
  if (!window.musicApp.musicPlans) return
  const result = await callMusic('musicPlans')
  if (!result.ok) { byId('musicPlansStatus').textContent = result.error; return }
  musicPlanEntries = result.entries
  byId('musicPlansStatus').textContent = result.unreadable ? `${result.unreadable} 条方案暂时无法读取，原文件保留。` : result.entries.length ? '' : '还没有配乐方案。规划完成后会自动保存。'
  renderMusicPlans()
  return result
}
function renderMusicPlans() {
  const pages = Math.max(1, Math.ceil(musicPlanEntries.length / MUSIC_PLAN_PAGE_SIZE))
  musicPlanPage = Math.min(musicPlanPage, pages - 1)
  byId('musicPlanCount').textContent = `${musicPlanEntries.length} 条方案`
  byId('musicPlansPagination').classList.toggle('hidden', pages === 1)
  byId('musicPlansPageNumber').textContent = `${musicPlanPage + 1} / ${pages}`
  byId('musicPlansPrevious').disabled = musicPlanBusy || musicPlanPage === 0
  byId('musicPlansNext').disabled = musicPlanBusy || musicPlanPage === pages - 1
  const list = byId('musicPlanList'); list.replaceChildren()
  for (const entry of musicPlanEntries.slice(musicPlanPage * MUSIC_PLAN_PAGE_SIZE, (musicPlanPage + 1) * MUSIC_PLAN_PAGE_SIZE)) {
    const row = document.createElement('article'); row.className = 'search-history-entry music-plan-entry'; row.dataset.planId = entry.id
    const open = document.createElement('button'); open.type = 'button'; open.className = 'history-restore plan-open'; open.disabled = musicPlanBusy
    const title = document.createElement('strong'); title.textContent = entry.title
    const meta = document.createElement('small'); meta.textContent = `${new Date(entry.createdAt).toLocaleString('zh-CN', { hour12: false })} · ${entry.directions.find(item => item.id === entry.approvedId)?.name || '尚未选择方向'}`
    const brief = document.createElement('span'); brief.className = 'plan-brief'; brief.textContent = entry.brief
    const directions = document.createElement('small'); directions.textContent = entry.directions.map(item => item.name).join(' · ')
    open.append(title, meta, brief, directions); open.addEventListener('click', () => { void restoreMusicPlan(entry.id) })
    const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'secondary small plan-delete'; remove.textContent = '删除'; remove.disabled = musicPlanBusy
    remove.setAttribute('aria-label', `删除方案：${entry.title}`)
    remove.addEventListener('click', () => {
      deletingMusicPlan = entry.id
      byId('deleteMusicPlanTitle').textContent = `删除「${entry.title}」？`
      byId('deleteMusicPlanStatus').textContent = ''
      const popup = byId('deleteMusicPlanPopover'); popup.showPopover(); positionFavoritePopover(popup, remove, null)
      byId('cancelMusicPlanDelete').focus()
    })
    row.append(open, remove); list.append(row)
  }
}
async function restoreMusicPlan(id, startup = false) {
  if (musicPlanBusy || candidateOperation || generationPending || byId('analyze').disabled) return
  musicPlanBusy = true; renderMusicPlans()
  const revision = approvalRevision, search = searchRevision, initialInput = elements.script.value
  try {
    await flushMusicPromptSaves()
    const result = await callMusic('restoreMusicPlan', id)
    if (revision !== approvalRevision || search !== searchRevision || (startup && initialInput !== elements.script.value)) return
    if (!result.ok) { setStatus(result.error || '方案恢复失败。', 'error'); return }
    const record = result.record
    for (const [name, value] of [['script', record.input.script], ['duration', record.input.targetDurationSeconds]]) {
      // A new, unsubmitted brief is still the user's draft; startup must not erase it.
      if (!startup || localStorage.getItem(`music-maker:${name}`) === null) {
        elements[name].value = value; localStorage.setItem(`music-maker:${name}`, value)
      }
    }
    // Replay only drafts belonging to this saved plan. This never calls a model.
    for (const concept of record.analysis.concept_options) {
      const draft = localStorage.getItem(promptDraftKey(id, concept.id))
      if (draft) try {
        const value = JSON.parse(draft)
        if (value.workflowId === id && value.directionId === concept.id && typeof value.prompt === 'string') {
          concept.generation_prompt = value.prompt; queueMusicPromptSave(id, concept)
        }
      } catch { /* An unreadable draft does not replace the saved prompt. */ }
    }
    renderAnalysis(record.analysis, result.skills, record.input)
    const selected = record.analysis.concept_options.findIndex(item => item.id === record.approvedId)
    if (selected >= 0) await approveConcept(record.analysis.concept_options[selected], byId('conceptOptions').children[selected], true)
    const restoredComposition = restoreCompositionDirection()
    showPanel(approvedConcept || restoredComposition ? 'aiGeneration' : 'directionsPanel')
    showMusicPlanSaveState()
    if (!startup) localStorage.setItem('music-maker:lastWorkspace', 'plan')
    setStatus('已恢复配乐方案，可继续修改提示词或生成音乐。', 'success')
  } finally { musicPlanBusy = false; renderMusicPlans() }
}
byId('openMusicPlans').addEventListener('click', () => { revealSearchWorkspace(); showSearchPage('plans'); void refreshMusicPlans() })
byId('musicPlansPrevious').addEventListener('click', () => { musicPlanPage--; renderMusicPlans() })
byId('musicPlansNext').addEventListener('click', () => { musicPlanPage++; renderMusicPlans() })
byId('cancelMusicPlanDelete').addEventListener('click', () => byId('deleteMusicPlanPopover').hidePopover())
byId('confirmMusicPlanDelete').addEventListener('click', async () => {
  if (!deletingMusicPlan || musicPlanBusy) return
  const id = deletingMusicPlan; musicPlanBusy = true; byId('confirmMusicPlanDelete').disabled = true
  try {
    const result = await callMusic('deleteMusicPlan', id)
    if (!result.ok) { byId('deleteMusicPlanStatus').textContent = result.error; return }
    localStorage.removeItem(`music-maker:composition-direction:${id}`)
    for (const key of Object.keys(localStorage)) if (key.startsWith(`music-maker:prompt-draft:${id}:`)) { localStorage.removeItem(key); musicPromptWrites.delete(key) }
    if (currentAnalysis?.workflowId === id) {
      currentAnalysis = null; approvedConcept = null
      byId('generationPrompt').value = ''; byId('approvedDirection').classList.add('hidden')
      byId('directionContent').classList.add('hidden'); byId('emptyState').classList.remove('hidden')
      updateGenerationControls(); refreshMusicPromptEditor(); showMusicPlanSaveState()
    }
    byId('deleteMusicPlanPopover').hidePopover(); await refreshMusicPlans()
    setStatus('方案已删除，音乐和收藏已保留。', 'success')
  } finally { musicPlanBusy = false; byId('confirmMusicPlanDelete').disabled = false; renderMusicPlans() }
})
const closePlanDelete = () => { if (byId('deleteMusicPlanPopover').matches(':popover-open')) byId('deleteMusicPlanPopover').hidePopover() }
document.addEventListener('music-panel-changed', closePlanDelete)
window.addEventListener('resize', closePlanDelete)
document.addEventListener('scroll', event => { if (!byId('deleteMusicPlanPopover').contains(event.target)) closePlanDelete() }, true)
document.addEventListener('music-plan-saved', () => { void refreshMusicPlans() })
const initialPlanRevision = searchRevision, initialPlanInput = elements.script.value
const musicPlansReady = refreshMusicPlans().then(async result => {
  if (result?.activeId && !currentAnalysis && searchRevision === initialPlanRevision && elements.script.value === initialPlanInput) await restoreMusicPlan(result.activeId, true)
})
