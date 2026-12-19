/* global byId, callMusic, setStatus, currentSearchSession, currentCandidate, resetCandidateSession, renderCandidate, renderSearchResults, candidateOperation:writable, updateCandidateControls, directSearchMode:writable, selectedQuery, approvedConcept, openSearchDialog */
const workflowStatusNames = { completed: '完成', failed: '失败', retry: '同一模型重试', 'rules-loaded': '已加载规则正文', planned: '计划已生成', checked: '已检查', ranked: '已排序', approved: '已批准', 'awaiting-user': '等待选择方向', measured: '已实测', unavailable: '未能检测', skipped: '已跳过', reused: '已复用' }

function appendWorkflowText(container, text, tag = 'p') {
  const node = document.createElement(tag)
  node.textContent = text
  container.append(node)
}
function renderWorkflowTrace(trace, container = byId('workflowTrace')) {
  container.replaceChildren()
  if (!trace?.length) { container.textContent = '尚无执行记录。规则正文可在下方查看。'; return }
  for (const step of trace.slice(-60)) {
    const row = document.createElement('div')
    row.className = 'workflow-step'
    appendWorkflowText(row, `${step.stage} · ${workflowStatusNames[step.status] || step.status}`, 'strong')
    if (step.skills) for (const skill of step.skills) appendWorkflowText(row, `${skill.name} · ${skill.origin === 'upstream-excerpt' ? '官方本地章节' : skill.origin === 'upstream-adaptation' ? 'OpenMontage 音乐逻辑改编' : '桌面适配规则'} · ${skill.sha256.slice(0, 12)}`, 'small')
    if (step.execution) appendWorkflowText(row, `${step.source} · ${step.model || ''} · ${step.execution === 'native' ? '原生直连' : 'Hermes'}${Number.isFinite(step.elapsedMs) ? ` · ${(step.elapsedMs / 1000).toFixed(1)} 秒` : ''}`, 'small')
    if (step.query) appendWorkflowText(row, `${step.provider} / ${step.query} · 返回 ${step.found ?? 0} 首`)
    if (step.available !== undefined) appendWorkflowText(row, `本地 ${step.available} 首，关键词初筛 ${step.matches} 首`)
    if (step.filtered) appendWorkflowText(row, `候选 ${step.before} → ${step.remaining}；去重 ${step.filtered.duplicates}，拒绝曲目 ${step.filtered.rejected}，时长 ${step.filtered.duration}，速度 ${step.filtered.bpm}，排除词 ${step.filtered.excludedTerms}，人声 ${step.filtered.vocals}`)
    if (step.message) appendWorkflowText(row, step.message)
    if (step.finishReason) appendWorkflowText(row, `回答状态：${step.finishReason}；正文 ${step.textCharacters} 字符；第 ${step.attempt} 次请求`, 'small')
    container.append(row)
  }
}
byId('openSkills').addEventListener('click', async () => {
  if (!window.musicApp.workflowTrace) return
  const result = await callMusic('workflowTrace')
  if (result.ok) renderWorkflowTrace(result.trace)
})
document.addEventListener('music-workflow', event => renderWorkflowTrace(event.detail.trace))

document.addEventListener('music-candidate', event => {
  const { track, plan, trace, rounds } = event.detail
  const fit = byId('candidateFit')
  fit.replaceChildren()
  fit.classList.toggle('hidden', !track.fit && !track.audioEvidence && !track.warnings?.length)
  if (!track.fit && track.warnings?.length) appendWorkflowText(fit, track.warnings.join('；'))
  if (track.fit) {
    appendWorkflowText(fit, `匹配依据 · ${track.fit.score}/100 元数据排序分（不是准确概率）`, 'strong')
    appendWorkflowText(fit, track.fit.reason)
    appendWorkflowText(fit, [...(track.warnings || []), ...(track.fit.cautions || [])].join('；') || '请试听确认音乐与剧情节拍是否一致。')
  }
  if (track.audioEvidence) {
    const evidence = track.audioEvidence
    appendWorkflowText(fit, evidence.status === 'measured'
      ? `实测 ${evidence.duration} 秒 · 六段平均响度 ${evidence.sections.map(item => `${item.db}`).join(' → ')} dBFS · 削波采样 ${evidence.clippedPercent}%`
      : evidence.basis, 'small')
    if (evidence.status === 'measured') appendWorkflowText(fit, '响度检测仅用于核对结构与音频质量；情绪、乐器和人声仍需试听。', 'small')
  }
  byId('feedbackBlock').classList.toggle('hidden', !plan)
  byId('searchPlan').classList.toggle('hidden', !plan)
  if (plan) {
    if (directSearchMode) {
      const queries = byId('searchQueries')
      queries.replaceChildren()
      plan.queries.forEach((query, index) => {
        const button = document.createElement('button')
        button.type = 'button'
        button.className = `query-chip${index === 0 ? ' selected' : ''}`
        button.dataset.query = query
        button.setAttribute('aria-pressed', String(index === 0))
        appendWorkflowText(button, query, 'span')
        if (plan.queryNotes?.[index]) appendWorkflowText(button, plan.queryNotes[index], 'small')
        button.addEventListener('click', () => {
          queries.querySelectorAll('button').forEach(item => { item.classList.toggle('selected', item === button); item.setAttribute('aria-pressed', String(item === button)) })
        })
        queries.append(button)
      })
    }
    const container = byId('searchPlanBody')
    container.replaceChildren()
    appendWorkflowText(container, `第 ${rounds || 1} 轮 · ${plan.intent}`, 'strong')
    plan.queries.forEach((query, index) => appendWorkflowText(container, `${query}${plan.queryNotes?.[index] ? ` — ${plan.queryNotes[index]}` : ''}`))
    appendWorkflowText(container, `${plan.minDuration}–${plan.maxDuration} 秒；${plan.bpmMin || plan.bpmMax ? `BPM ${plan.bpmMin || '不限'}–${plan.bpmMax || '不限'}；` : ''}${plan.instrumental ? '纯音乐；' : ''}排除：${plan.exclude.join('、') || '未指定'}`)
    const steps = document.createElement('div')
    renderWorkflowTrace(trace, steps)
    container.append(steps)
  }
  renderWorkflowTrace(trace)
})

byId('refineSearch').addEventListener('click', async () => {
  if (!currentSearchSession || candidateOperation) return
  const feedback = byId('musicFeedback').value.trim()
  if (!feedback) { byId('musicFeedback').focus(); setStatus('请说明这首音乐哪里不合适。', 'error'); return }
  const session = currentSearchSession, provider = currentCandidate?.provider
  candidateOperation = 'refine'
  updateCandidateControls()
  for (const id of ['refineSearch', 'analyze', 'directSearch']) byId(id).disabled = true
  byId('candidatePlayer').pause()
  setStatus('正在根据反馈修改计划、排除当前曲目并重新检索…', 'working')
  try {
    const result = await callMusic('refineSearch', { sessionId: session, feedback })
    if (session !== currentSearchSession) return
    if (!result.ok) { renderWorkflowTrace(result.trace); setStatus(result.error || '改搜失败，当前候选已保留。', 'error'); return }
    resetCandidateSession()
    renderSearchResults(result)
    if (result.track) renderCandidate(result, result.plan?.provider || provider)
    byId('musicFeedback').value = ''
    setStatus(result.warning || `已根据反馈重新查找，得到 ${result.total} 首新候选。请继续试听。`, result.warning ? 'ready' : 'success')
  } finally {
    candidateOperation = null
    updateCandidateControls()
    for (const id of ['refineSearch', 'analyze', 'directSearch']) byId(id).disabled = false
  }
})
// One set of query buttons moves into the empty workspace and back beside results.
// Keep their existing selection handlers, Chinese annotations and search state.
let starterQuery = ''
const inspiration = byId('musicInspiration')
const keywordInput = byId('searchStarterInput')
// These tags edit the visible query only. Keep typed text and approved search
// directions intact and let the user open the usual search confirmation dialog.
const keywordFamilies = [
  ['情绪', [['温柔', 'gentle'], ['松弛', 'relaxing'], ['忧郁', 'melancholic'], ['紧张', 'tense'], ['壮阔', 'epic']]],
  ['乐器', [['钢琴', 'piano'], ['弦乐', 'strings'], ['吉他', 'guitar'], ['合成器', 'synth'], ['打击乐', 'percussion']]],
  ['场景', [['雨夜', 'rainy night'], ['公路', 'road trip'], ['重逢', 'reunion'], ['追逐', 'chase'], ['片尾', 'end credits']]],
]
function keywordIndex(text, word) {
  return (' ' + text.toLowerCase() + ' ').indexOf(' ' + word + ' ')
}
function syncKeywords() {
  for (const button of inspiration.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(keywordIndex(keywordInput.value, button.dataset.keyword) >= 0))
  }
}
for (const [label, words] of keywordFamilies) {
  const row = document.createElement('div')
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', label)
  const heading = document.createElement('strong')
  heading.textContent = label
  row.append(heading)
  for (const [name, word] of words) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = name
    button.dataset.keyword = word
    button.title = word
    button.addEventListener('click', () => {
      const text = keywordInput.value
      const start = keywordIndex(text, word)
      const query = start < 0 ? [text.trim(), word].filter(Boolean).join(' ')
        : [text.slice(0, start).trimEnd(), text.slice(start + word.length).trimStart()].filter(Boolean).join(' ')
      if (query.length > keywordInput.maxLength) {
        setStatus('关键词已达长度上限，请先缩短搜索内容。', 'error')
        return
      }
      keywordInput.value = query
      syncKeywords()
    })
    row.append(button)
  }
  inspiration.append(row)
}
keywordInput.addEventListener('input', syncKeywords)
function syncSearchStarter() {
  const empty = !byId('searchEmpty').classList.contains('hidden')
  document.querySelector('.shell').dataset.searchEmpty = String(empty)
  const slot = byId(empty ? 'searchStarterQueries' : 'sidebarQuerySlot')
  if (byId('searchQueries').parentElement !== slot) slot.append(byId('searchQueries'))
  const query = selectedQuery()
  if (query !== starterQuery) { byId('searchStarterInput').value = query; starterQuery = query }
  inspiration.hidden = !empty || !!approvedConcept || !!query
  if (!inspiration.hidden) syncKeywords()
  const title = approvedConcept?.name || '从一段声音开始'
  if (byId('searchStarterTitle').textContent !== title) byId('searchStarterTitle').textContent = title
}
new MutationObserver(syncSearchStarter).observe(byId('searchEmpty'), { attributes: true, attributeFilter: ['class'] })
new MutationObserver(syncSearchStarter).observe(byId('searchQueries'), { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] })
document.addEventListener('music-panel-changed', syncSearchStarter)
byId('searchStarterForm').addEventListener('submit', event => {
  event.preventDefault()
  const query = byId('searchStarterInput').value.trim()
  if (!query) { byId('searchStarterInput').focus(); setStatus('输入关键词，或选择一个搜索方向。', 'ready'); return }
  if (!approvedConcept) directSearchMode = true
  openSearchDialog(query)
})
byId('browseLocalFromEmpty').addEventListener('click', () => byId('chooseLibrary').click())
syncSearchStarter()
