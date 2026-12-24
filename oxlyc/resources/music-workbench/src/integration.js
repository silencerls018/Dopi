const providerPill = document.querySelector('.provider-pill')
function renderStorage(storage) {
  const label = document.getElementById('storagePath')
  label.textContent = storage.root
  label.title = storage.root
  const mode = storage.mode === 'custom'
    ? '生成的音乐保存到自定义目录。网络音乐收藏只保存地址。'
    : '生成的音乐保存到系统“音乐”文件夹。网络音乐收藏只保存地址。'
  const migration = storage.migration?.running ? ' 正在复制已有收藏，原文件保留。'
    : storage.migration?.failed ? ' 部分旧音频未能复制，原文件和收藏路径已保留；重新打开工作台会重试。' : ''
  document.getElementById('storageMode').textContent = mode + migration
  document.getElementById('resetStorage').disabled = storage.mode !== 'custom'
}
async function refreshStorage() {
  try { renderStorage(await window.musicApp.getStorage()) }
  catch { document.getElementById('storagePath').textContent = '读取失败，请重新打开工作台' }
}
void refreshStorage()
document.getElementById('storageMenuButton').addEventListener('click', () => { void refreshStorage() })
document.getElementById('resetStorage').addEventListener('click', async () => {
  const result = await callMusic('resetStorage')
  if (result.ok) { renderStorage(result.storage); setStatus('已恢复系统音乐目录，原文件保留在原位置。', 'success') }
  else setStatus(result.error || '恢复保存位置失败。', 'error')
})
document.getElementById('chooseStorage').addEventListener('click', async () => {
  const button = document.getElementById('chooseStorage')
  button.disabled = true
  try {
    const result = await window.musicApp.chooseStorage()
    if (result.ok) {
      renderStorage(result.storage)
      setStatus('保存位置已更新。下次生成的音乐将保存到新目录。', 'success')
    } else if (!result.canceled) setStatus(result.error || '更改保存位置失败。', 'error')
  } catch { setStatus('更改保存位置失败，请重试。', 'error') }
  finally { button.disabled = false }
})
document.getElementById('openStorage').addEventListener('click', async () => {
  try {
    const result = await window.musicApp.openStorage()
    if (!result.ok) setStatus(result.error || '无法打开音乐文件夹。', 'error')
  } catch { setStatus('无法打开音乐文件夹。', 'error') }
})
const systemTheme = window.matchMedia('(prefers-color-scheme: dark)')
let canvasTheme
function applyTheme() { document.documentElement.dataset.theme = canvasTheme || (systemTheme.matches ? 'dark' : 'light') }
applyTheme()
systemTheme.addEventListener('change', applyTheme)
providerPill.textContent = '剧本分析 · 默认共享通用 API'
async function refreshAnalysisLabel() {
  try {
    const target = await window.musicApp.canvasContext?.()
    canvasTheme = target?.colorScheme
    applyTheme()
  } catch { /* Keep the current palette if the main window is unavailable. */ }
  try {
    const modelRevision = window.musicModelSettingsRevision
    const view = await window.musicApp.sharedSettings()
    if (window.renderMusicModelSettings) { window.renderMusicModelSettings(view, modelRevision); return }
    setMusicGenerationKey(view.musicConnection ? view.catalogConnected : view.hasElevenLabsApiKey, view.musicConnection, view.hasElevenLabsApiKey)
    providerPill.textContent = view.settings.analysisApiMode === 'custom'
      ? `剧本分析 · 自定义 API${view.settings.analysisModel ? ` · ${view.settings.analysisModel}` : ''}`
      : `剧本分析 · 共享通用 API${view.generalApi ? ` · ${view.generalApi.model}` : '（待配置）'}`
  } catch { /* The next request reports settings errors. */ }
}
void refreshAnalysisLabel()
window.addEventListener('focus', () => { void refreshAnalysisLabel(); void refreshStorage() })
window.musicApp.onCanvasStatus(({ message }) => setStatus(message, 'ready'))
window.musicApp.onAnalysisProgress?.(({ message }) => {
  setStatus(message, 'working')
  if (!document.getElementById('backgroundSearch').classList.contains('hidden')) document.getElementById('backgroundSearchText').textContent = message
  if (document.getElementById('searchDialog').open && document.getElementById('startAutoSearch').disabled) {
    document.getElementById('searchDialogStatus').textContent = message
    document.getElementById('searchDialogStatus').className = 'status working'
  }
})
for (const [id, track] of [
  ['candidatePlayer', () => currentCandidate],
  ['player', () => generatedFilePath ? { filePath: generatedFilePath, title: currentAnalysis?.title || '生成音乐' } : null],
]) {
  document.getElementById(id).addEventListener('contextmenu', event => {
    const item = track()
    if (!item?.filePath) return
    event.preventDefault()
    void window.musicApp.canvasMenu({ filePath: item.filePath, title: item.title, license: item.license, sourceUrl: item.sourceUrl })
  })
}
/* global setStatus, currentCandidate, generatedFilePath, currentAnalysis, setMusicGenerationKey, callMusic */
