// Production Electron, original Hermes 0.22 and real local APIs. No model prompts or existing data.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { selectedRuntime, runtimeIsReady } from '../../scripts/hermes-runtime-setup.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
// The same acceptance can run against an isolated candidate before publication.
// A candidate supplies python, source, desktop, version and sha; it never changes
// deployment markers or installs into the currently selected environment.
const candidate = process.env.OXLYC_HERMES_CANDIDATE_CONFIG
  ? JSON.parse(fs.readFileSync(process.env.OXLYC_HERMES_CANDIDATE_CONFIG, 'utf8')) : null
const runtime = candidate ? { python: candidate.python, sourceRoot: candidate.source,
  target: { version: candidate.version, sha: candidate.sha } } : selectedRuntime(path.dirname(root))
assert(candidate ? fs.existsSync(runtime.python) && fs.existsSync(candidate.desktop) : runtimeIsReady(runtime), 'prepare the Hermes runtime and renderer first')
// Explicit opt-in: repair the local generated UI through production IPC. User
// profiles remain isolated; the existing backend package must stay untouched.
const repairDesktop = process.argv.includes('--repair-desktop')
assert(!(candidate && repairDesktop), 'candidate validation cannot publish a desktop repair')
if (repairDesktop) assert(!process.env.OXLYC_HERMES_DESKTOP_DIST, 'repair requires the default UI directory')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes022-desktop-'))
const output = path.resolve(process.env.OXLYC_HERMES_TEST_OUTPUT || path.resolve(root, '../.runtime/hermes-022-desktop'))
fs.mkdirSync(output, { recursive: true })
// Publish the fixture through the normal global-model store before any
// gateway can cache a profile. No model prompt may use this loopback endpoint.
const settings = path.join(temp, 'settings'), createdAt = new Date().toISOString()
fs.mkdirSync(settings, { recursive: true })
fs.writeFileSync(path.join(settings, 'model-catalog.json'), JSON.stringify({ version: 8,
  vendors: [{ key: 'runtime-fixture', name: 'Runtime fixture', enabled: true, authType: 'none', providerKind: 'openai-compatible',
    baseUrlHint: 'http://127.0.0.1:9/v1', createdAt, updatedAt: createdAt }],
  models: [{ vendorKey: 'runtime-fixture', modelKey: 'runtime-verification', labelZh: 'Runtime fixture', kind: 'text', enabled: true,
    createdAt, updatedAt: createdAt }], mappings: [], apiKeysByVendor: {},
  defaultTextModel: { vendorKey: 'runtime-fixture', modelKey: 'runtime-verification' }, defaultTextModelSource: 'user' }))
const skill = path.join(temp, 'hermes/profiles/oxlyc/skills/compatibility-fixture/SKILL.md')
fs.mkdirSync(path.dirname(skill), { recursive: true })
fs.writeFileSync(skill, '---\nname: compatibility-fixture\ndescription: Isolated release acceptance skill\n---\n# Local compatibility fixture\n')
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  "globalThis.__hermesTestRequire=require;",
  `app.setAppPath(${JSON.stringify(root)});`,
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  "const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{",
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:hermes:probe'){",
  `const manager=require(${JSON.stringify(path.join(root, 'dist-electron/ai/hermes/runtimeManager.js'))}).hermesRuntimeManager;`,
  `if(!${repairDesktop})await manager.verifyUpdateCandidate(process.env.OXLYC_HERMES_SOURCE_DIR);await manager.verifyUpdateCompatibility();`,
  "globalThis.__hermesRepairManager=manager;",
  "const probe=await manager.probe();const roster=await manager.requestProfileDesktopRpc('oxlyc','profiles.list',{});",
  "return{version:probe.health.version,compatible:probe.compatibility.compatible,issues:probe.compatibility.issues,rosterCount:roster.profiles.length,python:process.env.OXLYC_HERMES_PYTHON};}",
  "return listener(...args);});",
  `require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`,
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'),
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot,
  ...(candidate ? { OXLYC_HERMES_DESKTOP_DIST: candidate.desktop } : {}),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
// Profiles contain the normal local MCP bridge. Its isolated server must be
// running when Hermes warms those configurations during first-home maintenance.
delete env.OXLYC_DISABLE_CAPABILITY_CORE
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
const captureMain = chunk => fs.appendFileSync(path.join(output, 'electron-main.log'), chunk.toString('utf8')
  .replace(/\bBearer\s+[^\s"']+/gi, 'Bearer [redacted]')
  .replace(/\b([A-Z_]*(?:API_KEY|TOKEN|PASSWORD))\s*[=:]\s*[^\s]+/g, '$1=[redacted]'))
app.process().stdout?.on('data', captureMain)
app.process().stderr?.on('data', captureMain)
let page
try {
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  const result = await page.evaluate(() => window.oxlycDesktop.agentRuntime.probe())
  assert.equal(result.version, runtime.target.version)
  assert.equal(result.compatible, true)
  assert.deepEqual(result.issues, [])
  assert(result.rosterCount > 0)
  console.log('PASS real Hermes runtime, compatibility and profiles RPC')
  let desktopRepair
  if (repairDesktop) {
    const markerBefore = fs.readFileSync(runtime.markerPath, 'utf8')
    const readyFile = path.join(runtime.venvRoot, '.oxlyc-hermes-runtime-ready.json')
    const readyBefore = fs.readFileSync(readyFile, 'utf8')
    const target = await page.evaluate(() => window.oxlycDesktop.agentRuntime.checkUpdate('stable'))
    assert.equal(target.error, undefined)
    assert.equal(target.latestSha, runtime.target.sha, 'this smoke test must never upgrade the backend')
    assert.equal(target.latestVersion, runtime.target.version)
    await app.evaluate(() => {
      const manager = globalThis.__hermesRepairManager
      globalThis.__repairLifecycleCalls = []
      for (const name of ['prepareForUpdate', 'pauseForUpdate', 'suspendForUpdate', 'restart']) {
        const original = manager[name].bind(manager)
        manager[name] = (...args) => { globalThis.__repairLifecycleCalls.push(name); return original(...args) }
      }
    })
    desktopRepair = target.available
      ? await page.evaluate(target => window.oxlycDesktop.agentRuntime.installUpdate(target), target)
      : { ok: true, version: target.currentVersion, alreadyCurrent: true }
    assert.equal(desktopRepair.ok, true, desktopRepair.error)
    assert.deepEqual(await app.evaluate(() => globalThis.__repairLifecycleCalls), [])
    assert.equal(fs.readFileSync(runtime.markerPath, 'utf8'), markerBefore)
    assert.equal(fs.readFileSync(readyFile, 'utf8'), readyBefore)
    const desktop = JSON.parse(fs.readFileSync(path.join(root, '.generated/hermes-desktop/oxlyc-build.json'), 'utf8'))
    const deployment = JSON.parse(fs.readFileSync(path.resolve(root, '../.runtime/hermes-deployment.json'), 'utf8'))
    for (const value of [desktop, deployment]) {
      assert.equal(value.version, runtime.target.version)
      assert.equal(value.sha, runtime.target.sha)
    }
    const nextLaunch = selectedRuntime(path.dirname(root))
    assert.equal(nextLaunch.python, runtime.python)
    assert.equal(runtimeIsReady(nextLaunch), true)
    const after = await page.evaluate(() => window.oxlycDesktop.agentRuntime.checkUpdate('stable'))
    assert.equal(after.available, false)
    assert.equal(after.desktopUpdateRequired, false)
    console.log('PASS production IPC desktop repair: matched release, unchanged backend, no restart, next launch ready')
  }
  const updates = candidate ? {} : await page.evaluate(async () => ({ stable: await window.oxlycDesktop.agentRuntime.checkUpdate('stable'), latest: await window.oxlycDesktop.agentRuntime.checkUpdate('latest') }))
  for (const update of Object.values(updates)) {
    assert.equal(update.error, undefined, `Hermes update lookup failed: ${update.error}`)
    assert.equal(update.currentVersion, runtime.target.version)
    assert.equal(update.currentSha, runtime.target.sha)
    assert.match(update.latestSha, /^[a-f0-9]{40}$/)
    assert.equal(update.error, undefined)
  }
  // A current backend can still offer repair of a stale embedded UI or startup selection.
  if (!candidate) {
    if (updates.stable.currentSha === updates.stable.latestSha) assert.equal(updates.stable.available, Boolean(updates.stable.desktopUpdateRequired))
    else assert.equal(updates.stable.available, false, 'an older stable pin must not downgrade the current release')
    console.log('PASS stable and latest release checks through production TLS initialization')
  }
  // Capabilities now live in the native BOT editor. Prepare a real isolated
  // project and use the same project-scoped bridge as the production workspace.
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'capability-check', name: 'Capability check',
      payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } })
  })
  await app.evaluate(async (_, root) => {
    const req = globalThis.__hermesTestRequire, fs = req('node:fs'), path = req('node:path')
    const dir = req(root + '/dist-electron/projects/repository.js').projectDirById('capability-check')
    await req(root + '/dist-electron/ai/hermes/roleProfileSync.js').ensureAllRoleProfiles('capability-check')
    await req(root + '/dist-electron/bots/projectBotHome.js').ensureProjectBotHome({ id: 'capability-check', dir,
      storage: path.join(dir, '.oxlyc/hermes-bots.json') })
    const profiles = path.join(dir, '.oxlyc/hermes-bots-native/profiles')
    const fixture = path.join(profiles, 'cinematographer/skills/compatibility-fixture/SKILL.md')
    fs.mkdirSync(path.dirname(fixture), { recursive: true })
    fs.writeFileSync(fixture, '---\nname: compatibility-fixture\ndescription: Isolated release acceptance skill\n---\n# Local compatibility fixture\n')
  }, root)
  await page.evaluate(async () => {
    await window.oxlycDesktop.bots.desktop('capability-check', { kind: 'prepare' })
    window.__capabilityCalls = []
    const frame = document.createElement('iframe')
    frame.id = 'hermes-upgrade-smoke'
    frame.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:99999;background:white'
    frame.src = `${await window.oxlycDesktop.bots.rendererUrl()}?embed=bots`
    let resetAt = 0
    window.addEventListener('message', event => {
      const message = event.data
      if (event.source !== frame.contentWindow || message?.channel !== 'oxlyc-hermes-capabilities' || !message.id) return
      const bridge = window.oxlycDesktop.bots
      const request = message.kind === 'bots' ? message.payload : message.kind === 'api' ? { kind: 'api', request: message.payload } : null
      if (!request) return
      if (['prompt.submit', 'groups.send'].includes(request.method)) throw new Error('Capability verification must not submit model work')
      const record = { kind: request.kind, name: request.method || request.request?.path || request.kind, profile: request.profile }
      window.__capabilityCalls.push(record)
      void bridge.desktop('capability-check', { ...request, resetAt }).then(result => {
        if (result?.__oxlycRpcError) throw new Error(result.__oxlycRpcError.message)
        if (request.kind === 'prepare') resetAt = Number(result?.resetAt) || 0
        record.ok = true
        if (record.name === '/api/skills' && Array.isArray(result)) record.skillNames = result.map(skill => skill.name)
        frame.contentWindow.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: true, result }, '*')
      }).catch(error => {
        record.error = error.message
        frame.contentWindow.postMessage({ channel: message.channel, kind: 'response', id: message.id, ok: false, error: error.message }, '*')
      })
    })
    window.oxlycDesktop.bots.onDesktopEvent(payload => {
      if (payload.projectId === 'capability-check') frame.contentWindow.postMessage({ channel: 'oxlyc-hermes-capabilities', kind: 'gateway-event', payload }, '*')
    })
    document.body.append(frame)
  })
  const embedded = page.frameLocator('#hermes-upgrade-smoke')
  await embedded.locator('[data-roster-key="local::cinematographer"]').click({ button: 'right', timeout: 120_000 })
  await embedded.getByRole('menuitem', { name: /编辑|Edit/ }).click()
  await embedded.getByRole('button', { name: /^高级|^Advanced/ }).click()
  // The native catalog opens on discovery; query the installed fixture instead
  // of assuming every installed skill is rendered in its first discovery rows.
  await embedded.locator('[data-catalog="skills"] input').first().fill('compatibility-fixture')
  await embedded.getByText(/compatibility.fixture/i).first().waitFor({ timeout: 30_000 })
  if (candidate) assert.equal(await embedded.locator('iframe').count(), 0, 'native catalog should not depend on the removed remote picker')
  const skillsCalls = await page.evaluate(() => window.__capabilityCalls)
  assert(skillsCalls.some(call => call.name === '/api/skills' && call.ok && call.profile === 'cinematographer'), 'Skills must load through the real profile-scoped API')
  assert(skillsCalls.some(call => call.skillNames?.includes('compatibility-fixture')), 'the owning profile must expose its local skill')
  const imageBefore = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'))
  fs.writeFileSync(path.join(output, 'skills.png'), Buffer.from(imageBefore, 'base64'))
  console.log('PASS official Skills view with real installed skill and API bridge')
  await embedded.getByRole('button', { name: /^Connectors|连接器/ }).waitFor({ timeout: 30_000 })
  await embedded.getByRole('button', { name: /^Connectors|连接器/ }).click()
  // Official 0.22.5 defers policy reads until an identity lists connected apps
  // (upstream queries-rules.test.tsx). This isolated, signed-out home has none.
  await page.waitForFunction(() => ['connectors.list', 'connectors.catalog', 'connectors.accounts']
    .every(name => window.__capabilityCalls.some(call => call.name === name && (call.ok || call.error))), undefined, { timeout: 90_000 })
  const capabilityCalls = await page.evaluate(() => window.__capabilityCalls)
  assert.deepEqual(capabilityCalls.filter(call => call.error), [])
  assert.deepEqual(errors, [])
  const isolation = await app.evaluate(async (_electron, temp) => {
    const fs = globalThis.__hermesTestRequire('node:fs'), path = globalThis.__hermesTestRequire('node:path')
    const manager = globalThis.__hermesRepairManager
    const config = 'model:\n  default: runtime-verification\n  provider: custom\n  base_url: http://127.0.0.1:9/v1\n  api_key: placeholder\nonboarding:\n  run: false\nsessions:\n  auto_prune: false\nmcp_servers: {}\n'
    const homes = ['project-a', 'project-b'].map(name => path.join(temp, name, '.oxlyc/hermes-bots-native'))
    for (const home of homes) {
      const profile = path.join(home, 'profiles/oxlyc')
      fs.mkdirSync(profile, { recursive: true })
      fs.writeFileSync(path.join(profile, 'config.yaml'), config)
      fs.writeFileSync(path.join(home, 'config.yaml'), config)
    }
    const rpc = (home, method, params) => manager.requestHomeDesktopRpc(home, 'oxlyc', method, { profile: 'oxlyc', ...params })
    const created = await rpc(homes[0], 'session.create', {})
    const id = created.stored_session_id || created.session_id
    // Official session.create is intentionally lazy: a minted empty draft may
    // be materialized in another home. Verify isolation of persisted CONTENT,
    // not rejection of a syntactically valid draft id.
    await manager.stopHomeDesktop(homes[0])
    const privateText = 'Only project A owns this saved compatibility message'
    globalThis.__hermesTestRequire('node:child_process').execFileSync(process.env.OXLYC_HERMES_PYTHON, ['-c',
      'import sys; from pathlib import Path; from hermes_state import SessionDB; db=SessionDB(Path(sys.argv[1])); db.create_session(sys.argv[2], source="desktop", model="runtime-verification", profile_name="oxlyc"); db.append_message(sys.argv[2], "user", sys.argv[3]); db.close()',
      path.join(homes[0], 'profiles/oxlyc/state.db'), id, privateText,
    ], { windowsHide: true, env: { ...process.env, HERMES_HOME: homes[0], PYTHONPATH: process.env.OXLYC_HERMES_SOURCE_DIR } })
    const resumed = await rpc(homes[0], 'session.resume', { session_id: id })
    let crossProjectHistoryIsolated = false
    try {
      const other = await rpc(homes[1], 'session.resume', { session_id: id })
      crossProjectHistoryIsolated = !JSON.stringify(other.messages).includes(privateText)
    } catch { crossProjectHistoryIsolated = true }
    await manager.stopHomeDesktop(homes[0])
    const reopened = await rpc(homes[0], 'session.resume', { session_id: id })
    return { created: Boolean(id), resumed: Boolean(resumed.session_id) && JSON.stringify(resumed.messages).includes(privateText), crossProjectHistoryIsolated,
      reopened: Boolean(reopened.session_id) && JSON.stringify(reopened.messages).includes(privateText) }
  }, temp)
  assert.deepEqual(isolation, { created: true, resumed: true, crossProjectHistoryIsolated: true, reopened: true })
  console.log('PASS real native session persistence, project isolation and backend restart recovery; no model calls')
  const screenshot = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })
    return image.toPNG().toString('base64')
  })
  fs.writeFileSync(path.join(output, 'desktop.png'), Buffer.from(screenshot, 'base64'))
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, ...result, candidate: Boolean(candidate), desktopRepair, updates, capabilityCalls, isolation, errors, temp }, null, 2))
  console.log(`PASS Hermes ${runtime.target.version} in production Electron: real gateway, management APIs, profiles, ${candidate ? 'isolated candidate' : 'stable/latest checks'} and embedded Connectors RPC`)
} catch (error) {
  console.error('Electron verification failed:', error.message)
  if (page) {
    console.error('EMBED_BODY', (await page.frameLocator('#hermes-upgrade-smoke').locator('body').innerText({ timeout: 2000 }).catch(() => 'unavailable')).slice(0, 5000))
    console.error('API_CALLS', JSON.stringify(await page.evaluate(() => window.__capabilityCalls).catch(() => [])))
    await page.screenshot({ path: path.join(output, 'failure.png'), timeout: 5000 }).catch(() => {})
  }
  throw error
} finally { await app.close() }
