// Opt-in: one synthetic script analysis through the configured account. No music generation.
const { app } = require('electron')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
if (!process.argv.includes('--live-analysis') && !process.argv.includes('--live-search')) throw new Error('Pass --live-analysis or --live-search to opt into live testing')
const isolatedData = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-api-smoke-'))
require('../../dist-electron/music/musicCrypto').syncMusicCryptoState(process.env.OXLYC_SETTINGS_DIR, isolatedData)
app.setPath('userData', isolatedData)
app.setPath('sessionData', isolatedData)
app.whenReady().then(async () => {
  const trace = []
  try {
    const { musicCredentials } = require('../../dist-electron/music/musicSettings')
    const { requestMusicJson } = require('../../resources/music-workbench/analysis-client')
    const { buildScriptAnalysisPrompt, normalizeAnalysis } = require('../../resources/music-workbench/analysis')
    const { loadStageSkills } = require('../../resources/music-workbench/skill-runtime')
    const credentials = musicCredentials('analysis')
    if (process.argv.includes('--live-search')) {
      const vm = require('node:vm')
      const { createRequire } = require('node:module')
      const entry = path.resolve(__dirname, '../../resources/music-workbench/main.js')
      const nativeRequire = createRequire(entry)
      const handlers = new Map()
      const electron = { app: { getPath: () => isolatedData, whenReady: () => ({ then() {} }), on() {} }, ipcMain: { handle: (name, fn) => handlers.set(name, fn) } }
      vm.runInNewContext(fs.readFileSync(entry, 'utf8'), { require: name => name === 'electron' ? electron : nativeRequire(name), __dirname: path.dirname(entry),
        oxlycMusicIntegration: { credentials: musicCredentials }, fetch, AbortController, AbortSignal, setTimeout, clearTimeout, Buffer, URLSearchParams, Error }, { filename: entry })
      const result = await handlers.get('music:auto-search')({ sender: { send() {} } }, { smart: true, query: '克制温柔的钢琴，安静的重逢，不要人声', provider: 'incompetech', minDuration: 20, maxDuration: 240, instrumental: true })
      console.log(JSON.stringify({ ok: result.ok, error: result.error, total: result.total, title: result.track?.title, fit: result.track?.fit, audioEvidence: result.track?.audioEvidence,
        plan: result.plan, trace: result.trace?.map(step => ({ stage: step.stage, status: step.status, query: step.query, found: step.found, message: step.message })) }))
      app.exit(result.ok ? 0 : 1)
      return
    }
    const prompt = buildScriptAnalysisPrompt({ script: '雨后的车站。两个人在短暂的沉默后重逢。配乐克制、温柔，不要人声。', targetDurationSeconds: 60, skills: await loadStageSkills('proposal') })
    const analysis = await requestMusicJson({ credentials, prompt, stage: '音乐方向', signal: AbortSignal.timeout(180000), trace, validate: raw => normalizeAnalysis(raw, 60) })
    console.log(JSON.stringify({ ok: true, model: credentials.model, directions: analysis.concept_options.map(item => item.name), beats: analysis.beat_map.length, trace }))
    app.exit(0)
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: error.message, diagnostic: error.diagnostic, trace }))
    app.exit(1)
  }
})
