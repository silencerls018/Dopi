// Opt-in real model calls. Uses synthetic input and an isolated music workspace; never generates paid audio.
const { app } = require('electron')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
if (!process.argv.includes('--live')) throw new Error('Pass --live to authorize real model calls')
const arg = (key, fallback) => process.argv.find(value => value.startsWith(`--${key}=`))?.split('=').slice(1).join('=') || fallback
const agent = arg('agent', 'workbuddy'), route = arg('route', 'native')
const root = path.resolve(__dirname, '../..'), isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-speed-'))
require(path.join(root, 'dist-electron/music/musicCrypto')).syncMusicCryptoState(process.env.OXLYC_SETTINGS_DIR, isolated)
app.setPath('userData', isolated); app.setPath('sessionData', isolated)
const script = '雨后的车站，两个人在短暂沉默后重逢。音乐克制、温柔，钢琴为主，不要人声，不要鼓。'
app.whenReady().then(async () => {
  const trace = [], started = Date.now(), record = { route, agent, isolated, startedAt: new Date().toISOString() }
  try {
    const { buildScriptAnalysisPrompt, normalizeAnalysis } = require(path.join(root, 'resources/music-workbench/analysis'))
    const { loadStageSkills } = require(path.join(root, 'resources/music-workbench/skill-runtime'))
    const { requestMusicJson } = require(path.join(root, 'resources/music-workbench/analysis-client'))
    const { createNativeCanvasModelInventory } = require(path.join(root, 'dist-electron/ai/nativeCanvas/modelInventory'))
    const status = await createNativeCanvasModelInventory()(false, agent)
    if (!status.loggedIn) throw Error(status.message || 'Native account not logged in')
    const model = arg('model', status.models.find(value => value.isDefault)?.id || '')
    const effort = arg('effort', status.models.find(value => value.id === model)?.defaultReasoningEffort || 'medium')
    Object.assign(record, { model, effort, connectionMs: Date.now() - started })
    const prompt = buildScriptAnalysisPrompt({ script, targetDurationSeconds: 30, skills: await loadStageSkills('proposal') })
    record.promptHash = require('node:crypto').createHash('sha256').update(prompt).digest('hex')
    const runtime = { execution: { mode: 'native', agent, model, reasoningEffort: effort }, model, selection: { source: agent, model, label: agent } }
    let credentials
    if (route === 'native') {
      const { runMusicNativeAnalysis } = require(path.join(root, 'dist-electron/music/musicNativeExecution'))
      credentials = { ...runtime, runText: (text, options) => runMusicNativeAnalysis(runtime, text, { ...options, root: isolated }) }
    } else if (route === 'legacy') {
      const { readMusicCatalog } = require(path.join(root, 'dist-electron/music/musicSettings'))
      const { resolveCatalogTextApi } = require(path.join(root, 'dist-electron/catalog/generalApiRuntime'))
      const vendor = agent === 'gemini' ? 'antigravity-agent' : `${agent}-agent`
      const api = resolveCatalogTextApi(readMusicCatalog(), { vendorKey: vendor, modelKey: vendor })
      if (!api) throw Error('Legacy text endpoint unavailable')
      credentials = { apiKey: api.apiKey, endpoint: api.baseUrl.replace(/\/$/, '') + '/chat/completions', model: api.model,
        protocol: 'openai-compatible', nativeVendor: vendor, nativeModel: model, nativeReasoningEffort: effort }
    } else throw Error('Unknown route')
    const analysisStart = Date.now()
    if (arg('task', 'analysis') === 'search') {
      const vm = require('node:vm'), { createRequire } = require('node:module')
      const entry = path.join(root, 'resources/music-workbench/main.js'), nativeRequire = createRequire(entry), handlers = new Map()
      const electron = { app: { getPath: () => isolated, whenReady: () => ({ then() {} }), on() {} },
        BrowserWindow: { fromWebContents: () => undefined, getAllWindows: () => [] }, ipcMain: { handle: (name, fn) => handlers.set(name, fn) } }
      vm.runInNewContext(fs.readFileSync(entry, 'utf8'), { require: name => name === 'electron' ? electron : nativeRequire(name), __dirname: path.dirname(entry),
        oxlycMusicIntegration: { credentials: () => credentials }, fetch, AbortController, AbortSignal, setTimeout, clearTimeout, Buffer, URLSearchParams, Error }, { filename: entry })
      const sender = { once() {}, removeListener() {}, isDestroyed: () => false, send(channel, value) {
        if (channel === 'music:source-progress' && value.results?.length) record.firstResultsMs ??= Date.now() - analysisStart
      } }
      const result = await handlers.get('music:auto-search')({ sender }, { smart: true, browse: true, previewOnly: true,
        requestId: 'speed-fixture', query: 'gentle piano, no vocals, no drums', provider: arg('source', 'incompetech'), minDuration: 20, maxDuration: 240, instrumental: true })
      Object.assign(record, { task: 'search', ok: result.ok, error: result.error, total: result.total, elapsedMs: Date.now() - analysisStart,
        trace: result.trace?.filter(step => step.execution || step.stage === '网站检索').map(step => ({ ...step, plan: undefined })) })
      fs.writeFileSync(path.join(isolated, 'measurement.json'), JSON.stringify(record, null, 2)); console.log(JSON.stringify(record)); app.exit(result.ok ? 0 : 1); return
    }
    const result = await requestMusicJson({ credentials, prompt, stage: '音乐方向', trace, signal: AbortSignal.timeout(240000),
      validate: raw => normalizeAnalysis(raw, 30) })
    Object.assign(record, { ok: true, analysisMs: Date.now() - analysisStart, directions: result.concept_options.length,
      titles: result.concept_options.map(value => value.name), constraints: result.concept_options.map(value => value.search_constraints) })
  } catch (error) { Object.assign(record, { ok: false, error: error.message }) }
  record.elapsedMs = Date.now() - started; record.trace = trace
  fs.writeFileSync(path.join(isolated, 'measurement.json'), JSON.stringify(record, null, 2))
  console.log(JSON.stringify(record))
  app.exit(record.ok ? 0 : 1)
})
