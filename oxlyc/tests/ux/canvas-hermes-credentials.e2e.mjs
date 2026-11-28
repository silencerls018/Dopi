// Real Electron provisioning + installed official Hermes resolver. No model/network calls.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { _electron } from 'playwright'
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs'

const require = createRequire(import.meta.url), root = process.cwd()
const runtime = selectedRuntime(path.dirname(root))
const output = path.resolve(`.artifacts/canvas-hermes-credentials-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const scope = { projectId: 'credential-fixture', canvasId: 'one' }
const profile = `canvas-${crypto.createHash('sha256').update(JSON.stringify(scope)).digest('hex').slice(0, 20)}`
const entry = path.join(output, 'main.cjs')
fs.writeFileSync(entry, `const {app}=require('electron');app.setAppPath(${JSON.stringify(root)});globalThis.testRequire=require;app.whenReady();`)
const probe = path.join(output, 'probe.py')
fs.writeFileSync(probe, `import os, json, socket
from pathlib import Path
def deny_network(*args, **kwargs):
    raise AssertionError('Network disabled during credential resolution')
socket.socket.connect = deny_network
from dotenv import load_dotenv
load_dotenv(Path(os.environ['HERMES_HOME']) / '.env', override=True)
from hermes_cli.runtime_provider import resolve_runtime_provider
try:
    result = resolve_runtime_provider(requested='deepseek', target_model='deepseek-flash')
    print(json.dumps({'ok': True, 'provider': result.get('provider'), 'baseUrl': result.get('base_url'), 'selectedKey': result.get('api_key') == 'fixture-selected-key'}))
except RuntimeError as error:
    print(json.dumps({'ok': False, 'missingDeepseekKey': 'No usable credentials' in str(error) and 'deepseek' in str(error)}))
`)
const env = { ...process.env, HERMES_HOME: path.join(output, 'hermes'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_CAPABILITY_DIR: path.join(output, 'capability'), OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), OXLYC_HERMES_PROFILE: 'oxlyc' }
delete env.ELECTRON_RUN_AS_NODE
for (const key of Object.keys(env)) if (/(?:API_KEY|BASE_URL|AUTH_TOKEN)$/.test(key)) delete env[key]
const app = await _electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(output, 'user-data')}`], cwd: root, env })
try {
  const result = await app.evaluate(async (_electron, { root, output, runtime, scope, profile, probe }) => {
    const req = globalThis.testRequire, fs = req('node:fs'), path = req('node:path'), { spawnSync } = req('node:child_process')
    const home = path.join(output, 'hermes', 'profiles', profile)
    const api = { provider: 'custom', model: 'deepseek-flash', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'fixture-selected-key' }
    const { stageBotProvider, persistBotModel, BOT_SELECTION_FILE } = req(path.join(root, 'dist-electron/bots/botModelConfig.js'))
    // Reproduce the historical profile: only a named BOT key, with a raw DeepSeek request.
    const target = stageBotProvider(home, 'fixture-deepseek', api)
    persistBotModel(home, api, target)
    fs.writeFileSync(path.join(home, BOT_SELECTION_FILE), JSON.stringify({ version: 2, source: 'hermes', ...target }))
    fs.writeFileSync(path.join(home, 'state.db'), 'untouched conversation fixture')
    const check = () => {
      const run = spawnSync(runtime.python, [probe], { cwd: runtime.sourceRoot, env: { ...process.env, HERMES_HOME: home, PYTHONPATH: runtime.sourceRoot }, encoding: 'utf8', windowsHide: true, timeout: 30000 })
      if (run.status !== 0) throw new Error(`Official credential probe failed (exit ${run.status})`)
      return JSON.parse(run.stdout.trim().split(/\r?\n/).at(-1))
    }
    const before = check()
    req(path.join(root, 'dist-electron/capabilityCore/security.js')).ensureToken()
    req(path.join(root, 'dist-electron/capabilityCore/lockfile.js')).writeMcpPort(49152)
    req(path.join(root, 'dist-electron/ai/hermes/canvasAssistantProfile.js')).ensureCanvasAssistantProfile(scope, api)
    const after = check()
    return { before, after, preservedConversation: fs.readFileSync(path.join(home, 'state.db'), 'utf8') === 'untouched conversation fixture', modelRequests: 0 }
  }, { root, output, runtime, scope, profile, probe })
  assert.equal(result.before.ok, false)
  assert.equal(result.before.missingDeepseekKey, true)
  assert.equal(result.after.ok, true)
  assert.equal(result.after.provider, 'deepseek')
  assert.equal(result.after.selectedKey, true)
  assert.equal(result.after.baseUrl, 'https://api.deepseek.com/v1')
  assert.equal(result.preservedConversation, true)
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(result, null, 2))
  console.log('PASS real Electron / official Hermes: named-BOT credential mismatch reproduced, canvas provider and selected key aligned; zero model requests')
  console.log('EVIDENCE', output)
} finally { await app.close() }
