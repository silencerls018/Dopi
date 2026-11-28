// Isolated official Hermes gateway and profile, sharing only the configured model credentials.
const { app } = require('electron')
const fs = require('node:fs'), path = require('node:path'), os = require('node:os')
if (!process.argv.includes('--live')) throw Error('Pass --live to authorize a real model call')
const root = path.resolve(__dirname, '../..'), isolated = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-hermes-'))
require(path.join(root, 'dist-electron/music/musicCrypto')).syncMusicCryptoState(process.env.OXLYC_SETTINGS_DIR, isolated)
app.setPath('userData', isolated); app.setPath('sessionData', isolated)
process.env.HERMES_HOME = path.join(isolated, 'hermes'); process.env.OXLYC_HERMES_PROFILE = 'default'
process.env.HERMES_GATEWAY_LOCK_DIR = path.join(isolated, 'gateway-locks')
delete process.env.API_SERVER_KEY
app.whenReady().then(async () => {
  let manager
  const record = { isolated, route: 'hermes', startedAt: new Date().toISOString() }, started = Date.now()
  try {
    const mod = require(path.join(root, 'dist-electron/ai/hermes/runtimeManager'))
    manager = new mod.HermesRuntimeManager({ env: { ...process.env }, homeDir: isolated })
    mod.hermesRuntimeManager = manager
    const runtime = require(path.join(root, 'dist-electron/roles/roleProfileStore')).resolveGeneralApiRuntime()
    record.model = runtime?.model
    const { runMusicHermesAnalysis } = require(path.join(root, 'dist-electron/music/musicHermesExecution'))
    const result = await runMusicHermesAnalysis('为安静重逢选择两个简短英文音乐检索词，不要人声。只返回 JSON：{"queries":["English music keywords"],"instrumental":true}，不调用工具。',
      AbortSignal.timeout(120000), event => { if (event.type === 'content-delta') record.firstTextMs ??= Date.now() - started })
    const value = require(path.join(root, 'resources/music-workbench/analysis')).extractJsonObject(result.text)
    if (!Array.isArray(value.queries) || value.queries.length < 1 || !value.instrumental) throw Error('Invalid music result')
    Object.assign(record, { ok: true, queries: value.queries })
  } catch (error) { Object.assign(record, { ok: false, error: error.message }) }
  finally { manager?.stop() }
  record.elapsedMs = Date.now() - started
  fs.writeFileSync(path.join(isolated, 'measurement.json'), JSON.stringify(record, null, 2)); console.log(JSON.stringify(record))
  setTimeout(() => app.exit(record.ok ? 0 : 1), 3500)
})
