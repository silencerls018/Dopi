const { app, BrowserWindow, dialog, ipcMain, shell, screen, session, protocol } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
const { pathToFileURL } = require('node:url')
const { randomUUID, createHash } = require('node:crypto')
const { requestMusicJson } = require('./analysis-client')
const { loadStageSkills, skillEvidence } = require('./skill-runtime')
const { findMusic, trackKey, filterCandidates } = require('./music-finder')
const { inspectAudio } = require('./audio-evidence')
const { createMusicStorage } = require('./music-storage')
const { migrateMusicStorage } = require('./music-storage-migration')
const { createSearchHistory } = require('./search-history')
const { createMusicFavorites } = require('./music-favorites')
const { createMusicPlans } = require('./music-plans')
const { registerMusicPlanActions } = require('./music-plan-actions')
const { createLocalMusicResolver } = require('./music-local')
const { registerFavoriteActions } = require('./favorite-actions')
const { createPlayerCommand } = require('./local-player/commands')
const { registerFavoriteLinkSync } = require('./favorite-link-sync')
const { createCreativeFavorites, registerCreativeFavoriteActions } = require('./creative-favorites')
const { createMusicListening, registerListeningActions } = require('./music-listening')
const { registerMusicPreview } = require('./music-preview')
const { createMusicAccess } = require('./music-access')
const { researchMusicIntent, referenceUrl } = require('./music-references')
const { createPixabayBrowser } = require('./pixabay-browser')
const { SOURCES, createSourceSearch, interleaveSources, emptySearchMessage } = require('./music-sources')
const { createSearchStream, searchResultRows } = require('./search-stream')
const { createFreeMusicBrowsers } = require('./free-music-browsers')
const {
  buildScriptAnalysisPrompt,
  normalizeAnalysis,
} = require('./analysis')
const {
  buildProviderSearchUrl,
  parseFreesoundTracks,
  parseMixkitTracks,
  parseIncompetechTracks,
} = require('./music-search')

const shared = globalThis.oxlycMusicIntegration
const pixabay = createPixabayBrowser({ BrowserWindow, session })
const freeMusicBrowsers = createFreeMusicBrowsers({ BrowserWindow, session })
const musicStorage = createMusicStorage(app.getPath('userData'), { musicRoot: app.getPath('music') })
let storageMigration = { running: true }
const musicPlans = createMusicPlans(app.getPath('userData'))
const searchHistory = createSearchHistory(app.getPath('userData'), { plans: musicPlans })
ipcMain.handle('music:storage-get', async () => ({ ...await musicStorage.capture(), migration: storageMigration }))
ipcMain.handle('music:storage-reset', async () => {
  try { return { ok: true, storage: await musicStorage.reset() } }
  catch (error) { return { ok: false, error: error.message || '恢复系统音乐目录失败。' } }
})
ipcMain.handle('music:storage-choose', async (event) => {
  try {
    const owner = BrowserWindow.fromWebContents(event.sender)
    const options = { title: '选择音乐保存文件夹', defaultPath: (await musicStorage.capture()).root, properties: ['openDirectory', 'createDirectory'] }
    const selected = owner ? await dialog.showOpenDialog(owner, options) : await dialog.showOpenDialog(options)
    if (selected.canceled || !selected.filePaths[0]) return { ok: false, canceled: true }
    return { ok: true, storage: musicStorage.save(selected.filePaths[0]) }
  } catch (error) { return { ok: false, error: error.message || '保存路径设置失败。' } }
})
ipcMain.handle('music:storage-open', async () => {
  try {
    const root = (await musicStorage.capture()).root
    await fs.mkdir(root, { recursive: true })
    const error = await shell.openPath(root)
    return error ? { ok: false, error } : { ok: true }
  } catch (error) { return { ok: false, error: error.message || '无法打开音乐文件夹。' } }
})
const activeAnalyses = new Map()
const MAX_PROMPT_CHARS = 4100
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000
const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.opus', '.aiff', '.aif'])
const workflows = new Map()
const { resolveWorkflow, persist: persistMusicPlan } = registerMusicPlanActions({ ipcMain, store: musicPlans, workflows, loadSkills: () => loadStageSkills('proposal') })
let latestTrace = []
const searchSessions = new Map()
const activeSearches = new Map()
const favorites = createMusicFavorites(app.getPath('userData'))
const resolveLocalMusic = createLocalMusicResolver(favorites, fs)
registerListeningActions({ ipcMain, store: createMusicListening(app.getPath('userData')), sessions: searchSessions, favorites })
function reportMusicAccess(detail) {
  for (const window of BrowserWindow?.getAllWindows?.() || []) {
    if (!window.webContents.isDestroyed() && window.webContents.getURL().startsWith('file:')) window.webContents.send('music:audio-access', detail)
  }
}
const fetchWithVerification = createMusicAccess({ BrowserWindow, session, fetchAudio: fetchSourceAudio,
  getOwner: () => BrowserWindow?.getAllWindows?.().find(window => !window.isDestroyed() && window.webContents.getURL().startsWith('file:')),
  onStatus: reportMusicAccess })
const installPreview = registerMusicPreview(protocol, (id, index) => searchSessions.get(id)?.tracks[index], fetchCandidateAudio,
  (track, message) => reportMusicAccess({ audioUrl: track.audioUrl, phase: 'error', message }))
function emitFavoritesChanged() {
  for (const window of BrowserWindow?.getAllWindows?.() || []) if (!window.webContents.isDestroyed()) window.webContents.send('music:favorites-changed')
}
const { lookupTrack } = registerFavoriteActions({ ipcMain, dialog, shell, store: favorites, storage: musicStorage, sessions: searchSessions, fetchAudio: fetchCandidateAudio, safeName: safeFileStem,
  emit: emitFavoritesChanged })
const localPlayerCommand = createPlayerCommand({ lookupTrack, send: shared?.sendPlayerCommand })
const workbenchUrl = pathToFileURL(path.join(__dirname, 'src', 'index.html')).href
ipcMain.handle('music:local-player', (event, input) => {
  const owner = BrowserWindow.fromWebContents(event.sender)
  if (!owner || event.senderFrame !== event.sender.mainFrame || event.senderFrame?.url !== workbenchUrl) {
    return { ok: false, code: 'failed' }
  }
  return localPlayerCommand(owner, input)
})
registerFavoriteLinkSync({ ipcMain, shell, store: favorites, shared, emit: emitFavoritesChanged })
registerCreativeFavoriteActions({ ipcMain, store: createCreativeFavorites(app.getPath('userData')), resolveWorkflow,
  persist: persistMusicPlan, emit: emitFavoritesChanged })
const SEARCH_PROVIDERS = new Set(['all', ...SOURCES.map(source => source.id)])
const SEARCH_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36',
  'Accept-Language': 'en-US,en;q=0.9',
}

function persistSearch(session, activate = false) {
  if (!session.historyReady || session.deleted) return ''
  try {
    searchHistory.save(session.id, session)
    if (activate) searchHistory.activate(session.id)
    session.historyWarning = ''
  } catch {
    session.historyWarning = '搜索历史保存失败，请检查磁盘空间和目录权限；本次结果仍可试听。'
  }
  for (const window of BrowserWindow?.getAllWindows?.() || []) {
    if (!window.webContents.isDestroyed()) window.webContents.send('music:history-status', { sessionId: session.id, warning: session.historyWarning })
  }
  return session.historyWarning
}

ipcMain.handle('music:history-list', () => {
  try { return { ok: true, ...searchHistory.list() } }
  catch { return { ok: false, error: '搜索历史读取失败，请检查目录权限。' } }
})
ipcMain.handle('music:history-restore', async (_event, id) => {
  try {
    let restored = searchSessions.get(id)
    if (!restored) {
      const saved = searchHistory.read(id)
      const downloads = new Map()
      await Promise.all(saved.downloads.map(async ([index, track]) => {
        if (!Number.isInteger(index) || !saved.tracks[index] || typeof track?.filePath !== 'string' || !path.isAbsolute(track.filePath)) return
        try {
          const stat = await fs.stat(track.filePath)
          if (stat.isFile() && stat.size > 0) downloads.set(index, { ...track, fileUrl: pathToFileURL(track.filePath).href, bytes: stat.size })
        } catch { /* Keep the result; an explicit play retries a missing file. */ }
      }))
      restored = { ...saved, previewOnly: Boolean(saved.input.previewOnly), input: { ...saved.input, browse: true }, downloads, pendingDownloads: new Map(), unavailable: new Map(), moving: false, historyReady: true }
    }
    if (restored.deleted || !searchHistory.activate(id)) throw new Error('这组搜索记录已删除。')
    restored.input.queryNote = searchHistory.queryNote(restored)
    searchSessions.set(id, restored)
    const track = await resolveLocalMusic(restored.tracks[restored.index], restored.downloads.get(restored.index)) || undefined
    return { ok: true, sessionId: id, index: restored.index, total: restored.tracks.length, track,
      results: searchResultRows(restored), sources: restored.sources,
      sourceFilter: restored.sourceFilter, input: restored.input, plan: restored.plan, trace: restored.trace, rounds: restored.rounds,
      warning: !track && restored.index >= 0 && !restored.previewOnly ? '之前试听的本地文件已不在原位置，点击曲目可重新下载。' : '' }
  } catch (error) { return { ok: false, error: error.code === 'ENOENT' ? '这组搜索记录已不存在。' : error.message || '无法恢复搜索历史。' } }
})
ipcMain.handle('music:history-filter', (_event, input) => {
  const selected = searchSessions.get(input?.sessionId)
  if (!selected || selected.deleted) return { ok: false }
  if (![...SEARCH_PROVIDERS, 'local'].includes(input.sourceFilter)) return { ok: false }
  selected.sourceFilter = input.sourceFilter
  const warning = persistSearch(selected)
  return { ok: !warning, warning }
})
ipcMain.handle('music:history-delete', (_event, id) => {
  try {
    searchHistory.remove(id)
    const selected = searchSessions.get(id)
    if (selected) selected.deleted = true
    searchSessions.delete(id)
    return { ok: true }
  } catch { return { ok: false, error: '删除失败，搜索记录已保留。请检查目录权限。' } }
})

async function loadSkills() {
  return (await Promise.all(['proposal', 'search'].map(loadStageSkills))).flat()
}

async function saveTrace(trace) {
  latestTrace = trace
  try { await fs.writeFile(path.join(app.getPath('userData'), 'latest-music-workflow.json'), JSON.stringify(trace, null, 2), 'utf8') }
  catch { /* Diagnostics must not break music work. No keys, script or raw model text are logged. */ }
}
ipcMain.handle('music:workflow-trace', async () => {
  if (latestTrace.length) return { ok: true, trace: latestTrace }
  try { return { ok: true, trace: JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'latest-music-workflow.json'), 'utf8')) } }
  catch { return { ok: true, trace: [] } }
})

function createWindow() {
  let icon = path.join(__dirname, 'src', process.platform === 'win32' ? 'music-icon.ico' : 'music-icon.png')
  if (process.platform === 'win32') {
    const syncFs = require('node:fs')
    const target = path.join(app.getPath('appData'), 'OXLYC', 'icons', 'music.ico')
    try {
      syncFs.mkdirSync(path.dirname(target), { recursive: true })
      const bytes = syncFs.readFileSync(icon)
      if (!syncFs.existsSync(target) || !syncFs.readFileSync(target).equals(bytes)) {
        syncFs.writeFileSync(`${target}.tmp-${process.pid}`, bytes)
        syncFs.renameSync(`${target}.tmp-${process.pid}`, target)
      }
      icon = target
    } catch (error) { console.warn('[music:icon]', error.message) }
  }
  const available = screen.getPrimaryDisplay().workAreaSize
  const window = new BrowserWindow({
    width: Math.min(1280, available.width),
    height: Math.min(820, available.height),
    minWidth: 480,
    minHeight: 440,
    backgroundColor: '#f8f8f6',
    title: '电影音乐生成器',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  if (process.platform === 'win32') window.setAppDetails({
    appId: 'com.oxlyc.music', appIconPath: icon, appIconIndex: 0,
    relaunchDisplayName: 'Dopi 音乐工作台',
  })
  window.loadFile(path.join(__dirname, 'src', 'index.html'))
}

function safeFileStem(value) {
  const cleaned = String(value || '电影配乐')
    // eslint-disable-next-line no-control-regex -- Strip control characters from filenames.
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
  return (cleaned || '电影配乐').slice(0, 60)
}

ipcMain.handle('script:cancel', event => {
  activeAnalyses.get(event.sender)?.abort(new Error('用户取消分析'))
  return { ok: true }
})
ipcMain.handle('script:analyze', async (event, rawInput) => {
  const started = Date.now()
  const trace = [{ stage: '分析', status: 'started', startedAt: new Date(started).toISOString(), requestId: randomUUID() }]
  if (Number.isFinite(rawInput?.submittedAt) && rawInput.submittedAt > 0 && rawInput.submittedAt <= started) {
    trace[0].submittedAt = new Date(rawInput.submittedAt).toISOString()
    trace[0].ipcDelayMs = started - rawInput.submittedAt
  }
  activeAnalyses.get(event.sender)?.abort(new Error('新的分析已开始'))
  const controller = new AbortController()
  activeAnalyses.set(event.sender, controller)
  const cancel = () => controller.abort(new Error('音乐窗口已关闭'))
  event.sender?.once('destroyed', cancel)
  let lastSaved = 0
  const onProgress = value => {
    if (controller.signal.aborted || event.sender?.isDestroyed()) return
    event.sender?.send('music:analysis-progress', value)
    if (Date.now() - lastSaved >= 5000) { lastSaved = Date.now(); void saveTrace(trace) }
  }
  try {
    onProgress({ message: '正在连接分析来源…' })
    const credentials = { ...await shared.credentials('analysis'), onProgress }
    controller.signal.throwIfAborted()
    trace.push({ stage: '连接准备', status: 'completed', elapsedMs: Date.now() - started,
      source: credentials.selection?.source || credentials.nativeVendor || 'api', model: credentials.nativeModel || credentials.model,
      execution: credentials.execution?.mode, reasoningEffort: credentials.execution?.reasoningEffort || credentials.nativeReasoningEffort })
    const script = typeof rawInput?.script === 'string' ? rawInput.script.trim() : ''
    const targetDurationSeconds = Number(rawInput?.targetDurationSeconds)
    if (!script) throw new Error('请输入剧本或配乐需求，例如“英雄登场”。')
    if (script.length > 30000) throw new Error('输入内容不能超过 30000 字，请选取需要配乐的片段。')
    if (!Number.isInteger(targetDurationSeconds) || targetDurationSeconds < 3 || targetDurationSeconds > 600) throw new Error('目标时长必须是 3–600 秒之间的整数。')
    let research
    if (rawInput?.referenceResearch === true) {
      event.sender?.send('music:analysis-progress', { message: '正在理解需求、检索经典配乐参考…' })
      research = await researchMusicIntent(script, credentials, fetch, controller.signal, trace)
      event.sender?.send('music:analysis-progress', { message: research.sources.length ? '已找到配乐参考，正在整理关键词、配器与音乐方向…' : '暂未找到匹配的在线参考，正在根据需求整理音乐方向…' })
    }
    const skills = await loadStageSkills('proposal')
    trace.push({ stage: '音乐方向', status: 'rules-loaded', skills: skillEvidence(skills) })
    const prompt = buildScriptAnalysisPrompt({ script, targetDurationSeconds, skills, research })
    const analysis = await requestMusicJson({ credentials, prompt, signal: controller.signal, stage: '音乐方向', trace, fetcher: fetch,
      validate: raw => normalizeAnalysis(raw, targetDurationSeconds, research) })
    controller.signal.throwIfAborted()
    const workflowId = randomUUID()
    analysis.workflowId = workflowId
    if (credentials.selection) analysis.analysis_source = { source: credentials.selection.source, model: credentials.selection.model }
    for (const concept of analysis.concept_options) concept.original_generation_prompt = concept.generation_prompt
    const workflow = { id: workflowId, createdAt: new Date().toISOString(), input: { script, targetDurationSeconds, inputMode: rawInput.inputMode }, analysis, trace, approvedId: null }
    workflows.set(workflowId, workflow)
    if (workflows.size > 30) workflows.delete(workflows.keys().next().value)
    trace.push({ stage: '方向审批', status: 'awaiting-user' })
    trace[0].elapsedMs = Date.now() - started
    let planSaveWarning
    try { planSaveWarning = persistMusicPlan(workflow) }
    catch { planSaveWarning = '方案保存失败，本次结果仍在窗口中，请点击“重试保存”。' }
    await saveTrace(trace)
    return { ok: true, analysis, skills, trace, planSaveWarning, createdAt: workflow.createdAt }
  } catch (error) {
    const message = controller.signal.aborted
      ? '已取消本次分析。'
      : error instanceof Error ? error.message : '剧本分析失败。'
    trace.push({ stage: '分析', status: controller.signal.aborted ? 'cancelled' : 'failed', elapsedMs: Date.now() - started,
      message: message.slice(0, 800), diagnostic: error?.diagnostic })
    if (activeAnalyses.get(event.sender) === controller) await saveTrace(trace)
    return { ok: false, canceled: controller.signal.aborted, error: message.slice(0, 800), trace, diagnostic: error?.diagnostic }
  } finally {
    event.sender?.removeListener('destroyed', cancel)
    if (activeAnalyses.get(event.sender) === controller) activeAnalyses.delete(event.sender)
  }
})

ipcMain.handle('skills:list', async () => {
  try {
    return { ok: true, skills: await loadSkills() }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Skill 读取失败。' }
  }
})

async function collectAudioFiles(directory, results = []) {
  const entries = await fs.readdir(directory, { withFileTypes: true })
  for (const entry of entries) {
    const fullPath = path.join(directory, entry.name)
    if (entry.isDirectory()) await collectAudioFiles(fullPath, results)
    else if (entry.isFile() && AUDIO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      const stat = await fs.stat(fullPath)
      results.push({ name: entry.name, filePath: fullPath, fileUrl: pathToFileURL(fullPath).href, bytes: stat.size })
    }
    if (results.length >= 200) break
  }
  return results
}

ipcMain.handle('music:choose-library', async () => {
  const result = await dialog.showOpenDialog({
    title: '选择本地音乐库文件夹',
    properties: ['openDirectory'],
  })
  if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
  try {
    const tracks = await collectAudioFiles(result.filePaths[0])
    await fs.writeFile(path.join(app.getPath('userData'), 'music-library.json'), JSON.stringify({ directory: result.filePaths[0] }), 'utf8')
    return { ok: true, directory: result.filePaths[0], tracks }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '读取音乐库失败。' }
  }
})

async function configuredLibrary() {
  try {
    const { directory } = JSON.parse(await fs.readFile(path.join(app.getPath('userData'), 'music-library.json'), 'utf8'))
    if (typeof directory !== 'string' || !path.isAbsolute(directory)) return []
    return (await collectAudioFiles(directory)).map(track => ({ ...track, title: track.name, artist: '本地曲库', provider: 'local', license: '用户提供的本地素材；请确认使用授权。' }))
  } catch { return [] }
}

ipcMain.handle('music:open-search', async (_event, rawInput) => {
  const provider = [...SOURCES.map(source => source.id), 'haifan'].includes(rawInput?.provider)
    ? rawInput.provider
    : 'pixabay'
  const query = typeof rawInput?.query === 'string' ? rawInput.query.trim() : ''
  if (!query) return { ok: false, error: '没有可用的音乐搜索词。' }
  await shell.openExternal(buildProviderSearchUrl(provider, query))
  return { ok: true }
})

function validateSearchInput(rawInput) {
  const provider = SEARCH_PROVIDERS.has(rawInput?.provider) ? rawInput.provider : 'pixabay'
  const query = typeof rawInput?.query === 'string' ? rawInput.query.trim() : ''
  const minDuration = Number(rawInput?.minDuration)
  const maxDuration = Number(rawInput?.maxDuration)
  const apiKey = provider === 'freesound' ? shared.credentials('freesound').apiKey : ''
  const bpmMin = Number(rawInput?.bpmMin) || null, bpmMax = Number(rawInput?.bpmMax) || null
  if ([bpmMin, bpmMax].some(bpm => bpm !== null && (!Number.isInteger(bpm) || bpm < 30 || bpm > 240)) || (bpmMin && bpmMax && bpmMin > bpmMax)) throw new Error('BPM 必须是 30–240 的整数，最低值不能高于最高值。')
  if (!query || query.length > 1000) throw new Error('请输入 1–1000 字的音乐关键词或需求。')
  if (!Number.isInteger(minDuration) || !Number.isInteger(maxDuration) || minDuration < 1 || maxDuration > 600 || minDuration > maxDuration) {
    throw new Error('搜索时长必须是 1–600 秒之间的整数，并且最短时长不能大于最长时长。')
  }
  if (provider === 'freesound' && !apiKey) throw new Error('使用 Freesound 自动搜索需要填写 API Key。')
  return { provider, query, minDuration, maxDuration, apiKey, bpmMin, bpmMax, instrumental: rawInput?.instrumental === true }
}

async function searchFreesound(input) {
  const params = new URLSearchParams({
    query: input.query,
    filter: `duration:[${input.minDuration} TO ${input.maxDuration}]`,
    sort: 'rating_desc',
    fields: 'id,name,duration,previews,tags,avg_rating,username,license,url',
    page_size: '15',
  })
  const response = await fetch(`https://freesound.org/apiv2/search/text/?${params}`, {
    headers: { Authorization: `Token ${input.apiKey}` }, redirect: 'error', signal: input.signal || AbortSignal.timeout(30000),
  })
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) throw new Error('Freesound API Key 无效或没有权限。')
    if (response.status === 429) throw new Error('Freesound 请求过于频繁，请稍后再试。')
    throw new Error(`Freesound 搜索失败（${response.status}）。`)
  }
  return parseFreesoundTracks(await response.json())
}

async function searchMixkit(input) {
  const terms = input.query.split(/\s+/).filter(Boolean)
  const attempts = [...new Set([input.query, terms.slice(0, 2).join(' '), terms[0]].filter(Boolean))]
  for (const query of attempts) {
    const searchUrl = buildProviderSearchUrl('mixkit', query)
    const response = await fetch(searchUrl, { headers: SEARCH_HEADERS, signal: input.signal || AbortSignal.timeout(30000) })
    if (response.status === 404) continue
    if (!response.ok) throw new Error(`Mixkit 自动搜索被拒绝（${response.status}），请手动打开网站或选择其他来源。`)
    const tracks = parseMixkitTracks(await response.text(), searchUrl)
    input.onAttempt?.({ query, url: searchUrl, found: tracks.length })
    if (tracks.length) return tracks.map(track => ({ ...track, matchedQuery: query }))
  }
  return []
}

async function searchIncompetech(input) {
  const response = await publicMusicFetch('https://incompetech.com/music/royalty-free/pieces.json', { signal: input.signal || AbortSignal.timeout(30000) })
  if (!response.ok) throw new Error(`Incompetech 曲库读取失败（${response.status}）。`)
  const tracks = parseIncompetechTracks(await response.json(), input.query)
  return tracks
}

async function searchProvider(input) {
  if (freeMusicBrowsers[input.provider]) return freeMusicBrowsers[input.provider].search(input)
  if (input.provider === 'freesound') return searchFreesound(input)
  if (input.provider === 'mixkit') return searchMixkit(input)
  if (input.provider === 'incompetech') return searchIncompetech(input)
  return pixabay.search(input)
}

function publicMusicFetch(url, options) {
  return session ? session.fromPartition('persist:music-public').fetch(url, options) : fetch(url, options)
}

async function downloadSearchCandidate(session, index = session.index, signal) {
  const track = session.tracks[index]
  if (!track) throw new Error('没有更多候选音乐。')
  const local = await resolveLocalMusic(track, session.downloads.get(index))
  if (local) return local
  session.downloads.delete(index)
  if (session.unavailable?.has(index)) throw new Error(session.unavailable.get(index))
  if (session.pendingDownloads.has(index)) return session.pendingDownloads.get(index)
  // A prefetch and a manual/automatic switch share one download. Never change the
  // playing index until the requested file has been saved successfully.
  const pending = saveSearchCandidate(track, signal).then(async (downloaded) => {
    if (session.smart || !downloaded.duration) {
      const audioEvidence = await inspectAudio(downloaded.filePath)
      downloaded = { ...downloaded, audioEvidence }
      if (audioEvidence.status === 'measured') {
        downloaded.duration = audioEvidence.duration
        const limits = session.plan || session.input
        if (downloaded.duration < limits.minDuration || downloaded.duration > limits.maxDuration) throw new Error('实测音频时长不符合当前限制，已跳过；未自动放宽时长。')
      }
      session.trace.push({ stage: '音频检查', status: audioEvidence.status, title: downloaded.title, evidence: audioEvidence })
      await saveTrace(session.trace)
    }
    session.downloads.set(index, downloaded)
    persistSearch(session)
    return downloaded
  }).finally(() => session.pendingDownloads.delete(index))
  session.pendingDownloads.set(index, pending)
  return pending
}

async function saveSearchCandidate(track, signal) {
  if (track.provider === 'local' && track.filePath) {
    const stat = await fs.stat(track.filePath)
    return { ...track, bytes: stat.size, fileUrl: pathToFileURL(track.filePath).href }
  }
  const deadline = AbortSignal.any([AbortSignal.timeout(210000), ...(signal ? [signal] : [])])
  const storage = await musicStorage.capture()
  const response = await fetchCandidateAudio(track, { signal: deadline })
  if (!response.ok) throw new Error(`候选音乐下载失败（${response.status}）。`)
  const bytes = Buffer.from(await response.arrayBuffer())
  deadline.throwIfAborted()
  if (bytes.length < 1024) throw new Error('下载的候选音乐文件异常。')
  const filePath = musicStorage.searchFile(track, safeFileStem(track.title), storage)
  await fs.mkdir(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.${randomUUID()}.part`
  try {
    await fs.writeFile(temporary, bytes)
    await fs.rename(temporary, filePath)
  } finally { await fs.unlink(temporary).catch(() => {}) }
  return { ...track, filePath, fileUrl: pathToFileURL(filePath).href, bytes: bytes.length }
}

function fetchCandidateAudio(track, options = {}) {
  return fetchWithVerification(track, options)
}
function fetchSourceAudio(track, options = {}) {
  if (track.provider === 'pixabay') return pixabay.fetchAudio(track.audioUrl, options)
  if (freeMusicBrowsers[track.provider]) return freeMusicBrowsers[track.provider].fetchAudio(track.audioUrl, options)
  if (['incompetech', 'mixkit', 'freesound'].includes(track.provider)) return publicMusicFetch(track.audioUrl, options)
  return fetch(track.audioUrl, { ...options, headers: { ...SEARCH_HEADERS, ...options.headers } })
}
async function auditionTrack(session, index, signal) {
  if (!session.previewOnly) return downloadSearchCandidate(session, index, signal)
  const track = session.tracks[index]
  if (!track) throw new Error('曲目不存在。')
  const local = await resolveLocalMusic(track, session.downloads.get(index))
  if (local) return local
  session.downloads.delete(index)
  if (track.provider === 'local') return saveSearchCandidate(track, signal)
  if (!track.audioUrl) throw new Error('原音频文件已不在保存位置，请恢复文件。')
  return { ...track, filePath: undefined, fileUrl: `music-preview://track/${session.id}/${index}`, preview: true }
}

ipcMain.handle('music:local-candidate', async (_event, input) => {
  const session = searchSessions.get(input?.sessionId)
  if (!session || !Number.isInteger(input.index) || !session.tracks[input.index]) return { ok: false }
  return { ok: true, track: await resolveLocalMusic(session.tracks[input.index], session.downloads.get(input.index)) }
})

async function runSearch(event, rawInput, previous) {
  const trace = []
  let createdSessionId
  let sourceSearch
  let stream, streamingPlan
  activeSearches.get(event.sender)?.abort(new Error('新的搜索已开始，上一轮已取消。'))
  const controller = new AbortController()
  activeSearches.set(event.sender, controller)
  const cancel = () => controller.abort(new Error('已取消搜索。'))
  event.sender?.once('destroyed', cancel)
  try {
    const input = validateSearchInput(rawInput)
    input.signal = controller.signal
    streamingPlan = { ...input, queries: [input.query], exclude: [] }
    if (rawInput.browse && rawInput.previewOnly && rawInput.requestId && event.sender) {
      stream = createSearchStream({ input: rawInput, previous, trace, sessions: searchSessions, persist: persistSearch, signal: controller.signal,
        emit: result => { if (!event.sender.isDestroyed()) event.sender.send('music:source-progress', { requestId: rawInput.requestId, ...result }) } })
    }
    const publishCandidates = (tracks, sources) => stream?.publish(filterCandidates(tracks, streamingPlan, previous?.rejected).tracks, sources, rawInput.smart ? streamingPlan : undefined)
    const onProgress = message => {
      if (!controller.signal.aborted && !event.sender?.isDestroyed()) event.sender?.send('music:analysis-progress', { message })
    }
    const owner = event.sender ? BrowserWindow.fromWebContents(event.sender) : undefined
    sourceSearch = createSourceSearch({ credentials: kind => kind === input.provider ? { apiKey: input.apiKey } : shared.credentials(kind),
      searchProvider: request => searchProvider({ ...request, owner, onProgress,
        signal: AbortSignal.any([request.signal, AbortSignal.timeout(['pixabay', 'chosic', 'audionautix'].includes(request.provider) ? 120000 : 30000)]) }),
      onStatus: sources => {
        if (!controller.signal.aborted && !event.sender?.isDestroyed()) event.sender?.send('music:source-progress', { requestId: rawInput.requestId, sources })
      },
      onTracks: publishCandidates,
    })
    const search = sourceSearch.search
    let tracks, planned
    const workflow = rawInput.workflowId ? resolveWorkflow(rawInput.workflowId) : null
    const direction = workflow?.approvedId === rawInput.directionId ? workflow?.analysis.concept_options.find(item => item.id === workflow.approvedId) : null
    if (rawInput?.smart) {
      if (rawInput.workflowId && (!workflow || workflow.approvedId !== rawInput.directionId)) throw new Error('请先选择并批准一个音乐方向，再开始检索。')
      planned = await findMusic({ input: { ...input, bpmMin: rawInput.bpmMin, bpmMax: rawInput.bpmMax, instrumental: rawInput.instrumental, feedback: rawInput.feedback },
        direction: direction ? { ...direction, beat_map: workflow.analysis.beat_map } : null,
        credentials: { ...await shared.credentials('analysis'), onProgress: value => onProgress(value.message) }, searchProvider: search, library: await configuredLibrary(), previous, signal: input.signal, trace, fetcher: fetch,
        progress: onProgress, onPlan: plan => { streamingPlan = plan }, onCandidates: tracks => publishCandidates(tracks, sourceSearch.states()) })
      tracks = planned.catalogTracks || planned.tracks
      sourceSearch.summarizeFilters(candidates => filterCandidates(candidates, planned.plan, previous?.rejected))
      if (!tracks.length) throw new Error(sourceSearch.states().some(source => source.found) ? emptySearchMessage(sourceSearch.states()) : planned.message)
    } else {
      const candidates = await search({ ...input, onAttempt: attempt => trace.push({ stage: '网站页面', status: 'completed', ...attempt }) })
      const filterPlan = { ...input, queries: [input.query], exclude: [] }
      const filtered = filterCandidates(candidates, filterPlan)
      tracks = filtered.tracks
      sourceSearch.summarizeFilters(items => filterCandidates(items, filterPlan))
      trace.push({ stage: '硬条件筛选', status: 'completed', before: candidates.length, remaining: tracks.length, filtered: filtered.stats })
    }
    input.signal.throwIfAborted()
    if (stream?.session.deleted) throw new Error('这组搜索记录已删除。')
    tracks = tracks.filter((track) => !track.duration || (track.duration >= input.minDuration && track.duration <= input.maxDuration))
    if (!tracks.length) throw new Error(emptySearchMessage(sourceSearch.states()))
    const sessionId = stream?.session.id || randomUUID()
    createdSessionId = sessionId
    if (input.provider === 'all' && !rawInput.smart) tracks = interleaveSources(tracks)
    const session = stream ? stream.finish(tracks, sourceSearch.states(), planned?.plan) : { id: sessionId, previewOnly: Boolean(rawInput.previewOnly), createdAt: new Date().toISOString(), provider: input.provider, tracks: tracks.slice(0, input.provider === 'all' ? 300 : 150), index: -1, downloads: new Map(), pendingDownloads: new Map(), moving: false,
      sources: sourceSearch.states(),
      smart: Boolean(rawInput?.smart), plan: planned?.plan, trace, unavailable: new Map(), input: { ...rawInput, queryNote: '' }, rejected: previous?.rejected || [], rounds: (previous?.rounds || 0) + 1 }
    session.input.queryNote = direction ? searchHistory.queryNote({ input: session.input, plan: { queries: direction.search_queries, queryNotes: direction.search_query_notes } }) : ''
    session.input.queryNote ||= searchHistory.queryNote(session)
    searchSessions.set(sessionId, session)
    let track, lastError
    for (let index = 0; index < Math.min(session.previewOnly || (planned && !planned.tracks.length) ? 0 : session.tracks.length, 3); index++) {
      try { track = await auditionTrack(session, index, input.signal); session.index = index; break }
      catch (error) {
        input.signal.throwIfAborted()
        lastError = error
        session.unavailable.set(index, error.message)
        trace.push({ stage: '候选下载与检查', status: 'skipped', title: session.tracks[index].title, message: error.message })
        if (!session.smart && !rawInput.browse) throw error
      }
    }
    if (!track && !rawInput.browse) { searchSessions.delete(sessionId); throw lastError || new Error('本批候选都无法下载或不符合实测时长。') }
    input.signal.throwIfAborted()
    if (session.smart) await saveTrace(trace)
    session.historyReady = true
    const historyWarning = persistSearch(session, true)
    const failures = session.sources.filter(source => source.status === 'failed').map(source => `${source.name}：${source.message}`)
    return { ok: true, sessionId, index: session.index, total: session.tracks.length, track, results: searchResultRows(session), sources: session.sources,
      plan: session.plan, trace, rounds: session.rounds, historyWarning, warning: [historyWarning, planned?.warning, ...failures, !track && !session.previewOnly ? '候选已列出，请选择曲目重试试听或打开来源页。' : ''].filter(Boolean).join('；') }
  } catch (error) {
    if (stream?.session.tracks.length && !stream.session.deleted) {
      const session = stream.session
      trace.push({ stage: '寻找音乐', status: 'interrupted', message: error.message })
      if (rawInput.smart) await saveTrace(trace)
      session.sources = sourceSearch?.states() || session.sources
      const historyWarning = persistSearch(session)
      return { ok: true, ...stream.snapshot(false), plan: session.plan, trace, interrupted: true, historyWarning,
        warning: `${error.message || '搜索已停止'}；已找到的 ${session.tracks.length} 首仍可试听和收藏，尚未完成全部评估。` }
    }
    if (createdSessionId) searchSessions.delete(createdSessionId)
    trace.push({ stage: '寻找音乐', status: 'failed', message: error.message, diagnostic: error.diagnostic })
    if (rawInput?.smart) await saveTrace(trace)
    return { ok: false, error: error instanceof Error ? error.message : '自动寻找音乐失败。', trace, sources: sourceSearch?.states() }
  } finally {
    event.sender?.removeListener('destroyed', cancel)
    if (activeSearches.get(event.sender) === controller) activeSearches.delete(event.sender)
  }
}
ipcMain.handle('music:auto-search', (event, input) => runSearch(event, input))
ipcMain.handle('music:cancel-search', event => {
  activeSearches.get(event.sender)?.abort(new Error('已取消搜索。'))
  return { ok: true }
})
ipcMain.handle('music:refine-search', async (event, input) => {
  const previous = searchSessions.get(input?.sessionId)
  if (!previous?.smart) return { ok: false, error: '请先执行智能搜索，再根据反馈重新查找。' }
  const feedback = typeof input.feedback === 'string' ? input.feedback.trim().slice(0, 500) : ''
  if (!feedback) return { ok: false, error: '请说明哪里不合适，例如“不要鼓，节奏再慢一点”。' }
  if (previous.moving) return { ok: false, error: '正在处理当前候选，请稍后再试。' }
  previous.moving = true
  const rejected = [...new Set([...previous.rejected, ...(previous.tracks[previous.index] ? [trackKey(previous.tracks[previous.index])] : [])])]
  try { return await runSearch(event, { ...previous.input, feedback }, { ...previous, rejected }) }
  finally { previous.moving = false }
})

async function moveCandidate(sessionId, offset) {
  const session = searchSessions.get(sessionId)
  if (!session) return { ok: false, error: '搜索结果已经失效，请重新搜索。' }
  if (session.moving) return { ok: false, error: '正在切换音乐，请稍候。' }
  session.moving = true
  try {
    let failures = 0, lastError
    for (let step = 1; step <= session.tracks.length; step++) {
      const index = (session.index + offset * step + session.tracks.length) % session.tracks.length
      if (session.unavailable?.has(index) && !await resolveLocalMusic(session.tracks[index], session.downloads.get(index))) continue
      try {
        const track = await auditionTrack(session, index)
        session.index = index
        persistSearch(session)
        return { ok: true, sessionId, index, total: session.tracks.length, track, plan: session.plan, trace: session.trace, rounds: session.rounds }
      } catch (error) {
        if (!session.smart) throw error
        lastError = error
        session.unavailable.set(index, error.message)
        if (++failures >= 3) break
      }
    }
    throw lastError || new Error('本批没有更多可播放的候选，请调整条件重新查找。')
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '读取候选音乐失败。' }
  } finally { session.moving = false }
}

ipcMain.handle('music:next-candidate', (_event, sessionId) => moveCandidate(sessionId, 1))
ipcMain.handle('music:previous-candidate', (_event, sessionId) => moveCandidate(sessionId, -1))

ipcMain.handle('music:select-candidate', async (_event, input) => {
  const session = searchSessions.get(input?.sessionId)
  if (!session || !Number.isInteger(input.index) || !session.tracks[input.index]) return { ok: false, error: '候选不存在，请重新搜索。' }
  if (session.moving) return { ok: false, error: '正在切换音乐，请稍候。' }
  session.moving = true
  try {
    // A deliberate click is a bounded retry of this specific failed download.
    session.unavailable.delete(input.index)
    const track = await auditionTrack(session, input.index)
    session.index = input.index
    persistSearch(session)
    return { ok: true, sessionId: input.sessionId, index: session.index, total: session.tracks.length, track, plan: session.plan, trace: session.trace, rounds: session.rounds }
  } catch (error) { return { ok: false, error: error.message || '候选下载失败，当前播放曲目已保留。' } }
  finally { session.moving = false }
})

ipcMain.handle('music:prefetch-next', async (_event, input) => {
  try {
    const session = searchSessions.get(input?.sessionId)
    if (!session) throw new Error('搜索结果已经失效，请重新搜索。')
    if (!Number.isInteger(input.index) || input.index !== session.index) return { ok: false, stale: true }
    const index = Number.isInteger(input.nextIndex) ? input.nextIndex : input.index + 1
    if (index < 0 || index === input.index) return { ok: false, stale: true }
    if (index >= session.tracks.length) return { ok: true, end: true }
    if (session.previewOnly) {
      const local = await resolveLocalMusic(session.tracks[index], session.downloads.get(index))
      return { ok: true, streaming: !local, index, title: session.tracks[index].title }
    }
    const track = await downloadSearchCandidate(session, index)
    return { ok: true, index, title: track.title }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '下一首预取失败。' }
  }
})

ipcMain.handle('music:adopt-candidate', async (_event, sessionId) => {
  try {
    const session = searchSessions.get(sessionId)
    if (!session) throw new Error('搜索结果已经失效，请重新搜索。')
    // Freeze the candidate as well as the canvas while its files are saved.
    const snapshot = { ...session }
    const storage = await musicStorage.capture()
    const target = await shared.captureTarget()
    const track = await downloadSearchCandidate(snapshot)
    const directory = musicStorage.directory('adopted-music', storage)
    await fs.mkdir(directory, { recursive: true })
    const stem = `${safeFileStem(track.title)}-${createHash('sha256').update(track.filePath).digest('hex').slice(0, 12)}`
    const audioPath = path.join(directory, `${stem}.mp3`)
    const licensePath = path.join(directory, `${stem}-授权信息.txt`)
    try { await fs.access(audioPath) } catch { await fs.copyFile(track.filePath, audioPath) }
    await fs.writeFile(licensePath, [
      `曲名：${track.title}`,
      `作者：${track.artist}`,
      `来源：${track.sourceUrl}`,
      `授权：${track.license}`,
      '',
      '重要：正式发布前请再次打开来源页核对当时的授权条款。',
    ].join('\r\n'), 'utf8')
    return {
      ok: true,
      track: { ...track, filePath: audioPath, fileUrl: pathToFileURL(audioPath).href },
      audioPath,
      licensePath,
      canvas: await shared.importMusic({ filePath: audioPath, title: track.title, license: track.license, sourceUrl: track.sourceUrl, target }),
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '采用候选音乐失败。' }
  }
})

ipcMain.handle('music:open-source', async (_event, url) => {
  if (referenceUrl(url)) { await shell.openExternal(referenceUrl(url)); return { ok: true } }
  if (typeof url !== 'string' || !/^https:\/\/(?:www\.)?(pixabay\.com|freesound\.org|mixkit\.co|incompetech\.com|remote\.incompetech\.com|haifanwu\.com|chosic\.com|audionautix\.com)\//i.test(url)) return { ok: false, error: '来源地址无效。' }
  await shell.openExternal(url)
  return { ok: true }
})

function validateGenerationRequest(input) {
  const credentials = shared.credentials('music')
  const apiKey = credentials.apiKey
  const prompt = typeof input?.prompt === 'string' ? input.prompt.trim() : ''
  const durationSeconds = Number(input?.durationSeconds)

  if (!apiKey && !credentials.compose) throw new Error('请在主软件音乐设置中连接 ElevenLabs。')
  if (!prompt) throw new Error('请先填写音乐描述。')
  if (prompt.length > MAX_PROMPT_CHARS) throw new Error(`音乐描述不能超过 ${MAX_PROMPT_CHARS} 个字符。`)
  if (!Number.isInteger(durationSeconds) || durationSeconds < 3 || durationSeconds > 600) {
    throw new Error('时长必须是 3–600 秒之间的整数。')
  }

  return {
    apiKey,
    compose: credentials.compose,
    endpoint: credentials.endpoint,
    model: credentials.model,
    prompt,
    durationSeconds,
    forceInstrumental: input?.forceInstrumental !== false,
    title: safeFileStem(input?.title),
  }
}

ipcMain.handle('music:generate', async (_event, rawInput) => {
  let input
  try {
    input = validateGenerationRequest(rawInput)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '输入不完整。' }
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)

  try {
    const storage = await musicStorage.capture()
    const generatedDir = musicStorage.directory('generated-music', storage)
    await fs.mkdir(generatedDir, { recursive: true })
    const probe = path.join(generatedDir, `.write-check-${randomUUID()}`)
    try { await fs.writeFile(probe, '', { flag: 'wx' }) }
    catch { throw new Error('音乐保存目录无法写入，请检查磁盘或更改保存位置后再生成。') }
    finally { await fs.unlink(probe).catch(() => {}) }
    const payload = JSON.stringify({
      prompt: input.prompt,
      music_length_ms: input.durationSeconds * 1000,
      model_id: input.model,
      force_instrumental: input.forceInstrumental,
    })
    const response = input.compose
      ? await input.compose(payload, controller.signal)
      : await fetch(input.endpoint, {
          method: 'POST', redirect: 'error', signal: controller.signal, body: payload,
          headers: { 'Content-Type': 'application/json', 'xi-api-key': input.apiKey },
        })

    if (!response.ok) {
      const body = await response.text()
      let detail = body
      let permissionHint = ''
      try {
        const parsed = JSON.parse(body)
        detail = parsed?.detail?.message || parsed?.detail || parsed?.message || body
        if (parsed?.detail && typeof parsed.detail === 'object') permissionHint = shared?.elevenLabsPermissionHint?.(parsed.detail) || ''
      } catch {
        // Keep the server text when it is not JSON.
      }
      if (response.status === 401 || response.status === 403) detail = permissionHint || '请求未获授权，请检查 ElevenLabs 连接、Music 权限和账号访问限制。'
      if (response.status === 402) detail = '账号额度不足，请在 ElevenLabs 检查余额或套餐。'
      if (response.status === 429) detail = '请求过于频繁，请稍后再试。'
      return { ok: false, error: `生成失败（${response.status}）：${String(detail).slice(0, 500)}` }
    }

    const bytes = Buffer.from(await response.arrayBuffer())
    if (bytes.length < 1024) return { ok: false, error: '接口返回的音频文件异常，未保存。' }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)
    const filePath = path.join(generatedDir, `${input.title}-${stamp}-${randomUUID().slice(0, 8)}.mp3`)
    await fs.writeFile(filePath, bytes)

    let favoriteId, historyWarning
    try {
      const track = { provider: 'generated', id: randomUUID(), title: input.title, artist: 'AI 音乐', duration: input.durationSeconds,
        filePath, bytes: bytes.length, license: 'AI 生成音乐' }
      const item = favorites.add(track, 'generated')
      favorites.complete(item.id, track); favoriteId = item.id
      emitFavoritesChanged()
    } catch { historyWarning = '音乐文件已保存，但生成记录写入失败，请检查目录权限和磁盘空间。' }

    return {
      ok: true,
      favoriteId, historyWarning,
      storage,
      filePath,
      fileUrl: pathToFileURL(filePath).href,
      bytes: bytes.length,
      songId: response.headers.get('song-id') || undefined,
    }
  } catch (error) {
    const message = error?.name === 'AbortError'
      ? '生成超时，请检查网络后重试。'
      : error instanceof Error ? error.message : '生成时发生未知错误。'
    return { ok: false, error: message }
  } finally {
    clearTimeout(timeout)
  }
})

ipcMain.handle('music:save-as', async (_event, rawInput) => {
  const sourcePath = typeof rawInput?.sourcePath === 'string' ? rawInput.sourcePath : ''
  if (!sourcePath) return { ok: false, error: '没有可保存的音乐文件。' }

  try {
    await fs.access(sourcePath)
    const result = await dialog.showSaveDialog({
      title: '保存生成的音乐',
      defaultPath: `${safeFileStem(rawInput?.title)}.mp3`,
      filters: [{ name: 'MP3 音频', extensions: ['mp3'] }],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    await fs.copyFile(sourcePath, result.filePath)
    return { ok: true, filePath: result.filePath }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : '保存失败。' }
  }
})

ipcMain.handle('music:show-file', async (_event, filePath) => {
  if (typeof filePath !== 'string' || !filePath) return { ok: false }
  const error = await shell.showItemInFolder(filePath)
  return { ok: !error, error: error || undefined }
})

app.whenReady().then(() => {
  installPreview()
  createWindow()
  // Copy/hash on the filesystem thread pool; opening and playing music remain available.
  void migrateMusicStorage({ dataRoot: app.getPath('userData'), storage: musicStorage, store: favorites })
    .then(result => { storageMigration = { ...result, running: false }; emitFavoritesChanged() })
    .catch(error => { storageMigration = { running: false, failed: 1, error: error.message } })
    .then(() => fs.writeFile(path.join(app.getPath('userData'), 'music-storage-migration.json'), JSON.stringify(storageMigration), 'utf8'))
    .catch(() => { /* A diagnostic write failure must not interrupt the player. */ })
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
