// Real Electron main process + official Hermes credential resolution; no model requests.
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { selectedRuntime, runtimeIsReady } from '../../scripts/hermes-runtime-setup.mjs'
const require = createRequire(import.meta.url)
const root = process.cwd()
const runtime = selectedRuntime(path.dirname(root))
assert(runtimeIsReady(runtime))
const output = path.resolve(`.artifacts/bot-credentials-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const entry = path.join(output, 'main.cjs')
fs.writeFileSync(entry, `const {app}=require('electron');app.setAppPath(${JSON.stringify(root)});globalThis.testRequire=require;app.whenReady();`)
const env = { ...process.env, HERMES_HOME: path.join(output, 'global'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'user-data'), OXLYC_PROJECTS_DIR: path.join(output, 'projects'),
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot, OXLYC_HERMES_PROFILE: 'oxlyc' }
delete env.ELECTRON_RUN_AS_NODE
for (const key of Object.keys(env)) if (/(?:API_KEY|BASE_URL|AUTH_TOKEN)$/.test(key)) delete env[key]
const app = await _electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(output, 'user-data')}`], cwd: root, env })
try {
  const result = await app.evaluate(async (_electron, { root, output }) => {
    const fs = globalThis.testRequire('node:fs'), path = globalThis.testRequire('node:path')
    const { createHash } = globalThis.testRequire('node:crypto')
    const { seedProjectBotProfile } = globalThis.testRequire(path.join(root, 'dist-electron/bots/projectBotHome.js'))
    const { hermesRuntimeManager } = globalThis.testRequire(path.join(root, 'dist-electron/ai/hermes/runtimeManager.js'))
    const source = path.join(output, 'global/profiles/film-director'), homeRoot = path.join(output, 'project')
    const home = path.join(homeRoot, 'profiles/film-director')
    fs.mkdirSync(source, { recursive: true })
    fs.writeFileSync(path.join(source, 'config.yaml'), 'model:\n  provider: deepseek\n  default: deepseek-flash\n  base_url: https://api.deepseek.com/v1\n')
    const incoming = 'DEEPSEEK_API_KEY=fixture-not-a-real-credential\n'
    fs.writeFileSync(path.join(source, '.env'), incoming)
    seedProjectBotProfile(source, home)
    const stampPath = path.join(home, '.oxlyc-profile-source.json')
    const stamp = JSON.parse(fs.readFileSync(stampPath, 'utf8'))
    stamp['.env'] = createHash('sha256').update(incoming).digest('hex')
    fs.writeFileSync(stampPath, JSON.stringify(stamp))
    fs.writeFileSync(path.join(home, '.env'), 'OXLYC_BOT_FIXTURE_API_KEY=preserve-staged-key\n')
    fs.writeFileSync(path.join(home, 'memories/MEMORY.md'), 'preserve role memory')
    try {
      const before = await hermesRuntimeManager.requestHomeDesktopRpc(homeRoot, 'film-director', 'setup.runtime_check', { provider: 'deepseek' })
      seedProjectBotProfile(source, home)
      // A process launched with the missing key needs its native runtime rebuilt.
      // Stop only the backend owned by this isolated fixture.
      await hermesRuntimeManager.stopHomeDesktop(homeRoot)
      const after = await hermesRuntimeManager.requestHomeDesktopRpc(homeRoot, 'film-director', 'setup.runtime_check', { provider: 'deepseek' })
      return { before, after, preservedStagedKey: fs.readFileSync(path.join(home, '.env'), 'utf8').includes('OXLYC_BOT_FIXTURE_API_KEY=preserve-staged-key'),
        preservedMemory: fs.readFileSync(path.join(home, 'memories/MEMORY.md'), 'utf8') === 'preserve role memory' }
    } finally { await hermesRuntimeManager.stopHomeDesktop(homeRoot) }
  }, { root, output })
  assert.equal(result.before.ok, false)
  assert.match(result.before.error, /No usable credentials.*deepseek/)
  assert.equal(result.after.ok, true)
  assert.equal(result.after.provider, 'deepseek')
  assert.equal(result.preservedStagedKey, true)
  assert.equal(result.preservedMemory, true)
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify(result, null, 2))
  console.log('PASS real Electron and Hermes RPC: missing key reproduced, inherited key repaired, staged credential and memory preserved; zero model requests')
  console.log('EVIDENCE', output)
} finally { await app.close() }
