/* global setMusicGenerationKey */
(() => {
  const el = id => document.getElementById(id)
  let view, busy = false
  window.musicModelSettingsRevision = 0
  const sourceSelect = el('analysisSourceSelect'), modelSelect = el('analysisModelSelect')
  const status = el('analysisModelStatus'), generationStatus = el('musicModelStatus')
  function options(select, items, value) {
    select.replaceChildren(...items.map(item => new Option(item.label, item.value)))
    if (value && !items.some(item => item.value === value)) select.add(new Option(`${value}（当前不可用）`, value))
    select.value = value || ''
  }
  function render(next) {
    if (!next?.settings) return
    view = next
    const settings = view.settings, sources = view.analysisSources || []
    const execution = settings.analysisExecution || { mode: 'hermes' }
    const chosen = execution.mode === 'native' ? execution.agent : 'hermes'
    options(sourceSelect, [{ value: 'hermes', label: 'Hermes · 跟随主设置' }, ...sources.map(source => ({ value: source.id,
      label: `${source.label} · 原生直连${source.available ? '' : '（未就绪）'}` }))], chosen)
    const source = sources.find(item => item.id === chosen)
    el('analysisModelField').classList.toggle('hidden', chosen === 'hermes')
    options(modelSelect, [{ value: '', label: `跟随原生工具默认${source?.currentModel ? ` · ${source.currentModel}` : ''}` }, ...(source?.models || [])], execution.model || '')
    modelSelect.disabled = busy || !source
    sourceSelect.disabled = busy
    for (const id of ['refreshAnalysisModels', 'refreshMusicModels', 'musicGenerationModel']) el(id).disabled = busy
    status.textContent = view.analysisStatus || (chosen === 'hermes' ? '使用 Hermes 主设置中的模型；音乐工作台不单独选择。' : source?.message || '复用画布原生连接，不经过 Hermes。')
    status.classList.toggle('error', Boolean(view.analysisStatus))
    options(el('musicGenerationModel'), view.musicModels?.length ? view.musicModels : [{ value: settings.musicModel || 'music_v2', label: settings.musicModel || 'music_v2' }], settings.musicModel || 'music_v2')
    setMusicGenerationKey(view.musicConnection ? view.catalogConnected : view.hasElevenLabsApiKey, view.musicConnection, view.hasElevenLabsApiKey)
    document.querySelector('.provider-pill').textContent = `音乐分析 · ${view.analysisLabel || 'Hermes · 跟随主设置'}`
  }
  async function run(action, message, target = status) {
    if (busy) return
    window.musicModelSettingsRevision++
    busy = true; if (view) render(view)
    target.classList.remove('error'); target.textContent = message
    try { const next = await action(); busy = false; render(next); return true }
    catch (error) { busy = false; if (view) render(view); target.textContent = error.message || '操作失败，请检查主程序连接'; target.classList.add('error'); return false }
  }
  const save = input => window.musicApp.saveAnalysisSettings(input)
  sourceSelect.addEventListener('change', () => {
    const id = sourceSelect.value
    void run(() => save({ analysisExecution: id === 'hermes' ? { mode: 'hermes' } : { mode: 'native', agent: id } }), '正在检查连接并保存…')
  })
  modelSelect.addEventListener('change', () => {
    const agent = sourceSelect.value, model = modelSelect.value
    if (agent === 'hermes') return
    void run(() => save({ analysisExecution: { mode: 'native', agent, model } }), '正在保存…')
  })
  el('refreshAnalysisModels').addEventListener('click', () => {
    const source = sourceSelect.value
    void run(() => window.musicApp.analysisSettings ? window.musicApp.analysisSettings(source) : window.musicApp.sharedSettings(), '正在刷新连接与模型…')
  })
  el('musicGenerationModel').addEventListener('change', () => {
    const musicModel = el('musicGenerationModel').value
    void run(() => save({ musicModel }), '正在保存…', generationStatus).then(ok => { if (ok) generationStatus.textContent = '已保存' })
  })
  el('refreshMusicModels').addEventListener('click', () => {
    void run(() => window.musicApp.refreshMusicModels(), '正在刷新…', generationStatus)
  })
  window.renderMusicModelSettings = (next, revision) => {
    if (!busy && (revision === undefined || revision === window.musicModelSettingsRevision)) render(next)
  }
  el('analysisModelsPopover').addEventListener('toggle', event => {
    el('modelSettingsButton').setAttribute('aria-expanded', String(event.newState === 'open'))
  })
})()
