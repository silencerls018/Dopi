// Production Electron restore IPC + upstream BOT editor; RPC fixtures make no model calls.
import { _electron } from 'playwright'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const root = process.cwd()
const output = path.resolve(`.artifacts/bot-defaults-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
const entry = path.join(output, 'main.cjs')
fs.writeFileSync(entry, `const {app}=require('electron');app.setAppPath(${JSON.stringify(root)});globalThis.testRequire=require;require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(output, 'settings'), OXLYC_SETTINGS_DIR: path.join(output, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(output, 'projects'), HERMES_HOME: path.join(output, 'hermes-home') }
delete env.ELECTRON_RUN_AS_NODE
const app = await _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env, timeout: 90000 })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(25000)
  await page.evaluate(async () => {
    for (const id of ['defaults-a', 'defaults-b']) await window.oxlycDesktop.projects.create({ id, name: id, payload: {} })
  })
  const projectDir = await app.evaluate((_electron, root) => globalThis.testRequire(root + '/dist-electron/projects/repository.js').projectDirById('defaults-a'), root)
  const profile = 'oxlyc-bot-jingzai'
  const home = path.join(projectDir, '.oxlyc/hermes-bots-native/profiles', profile)
  const write = (relative, text) => { const file = path.join(home, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text) }
  write('config.yaml', 'model:\n  default: fixture-model\n')
  write('SOUL.md', '# Edited identity')
  write('memories/MEMORY.md', 'Keep memory')
  write('state.db', 'Keep history')
  write('skills/ai-visual-director/SKILL.md', '# Edited skill')
  write('skills/ai-visual-director/state/lock-state.md', 'Keep committed work')
  const url = await page.evaluate(() => window.oxlycDesktop.bots.rendererUrl())
  const hostFile = path.join(output, 'host.html')
  fs.writeFileSync(hostFile, `<iframe title="Bots" src="${url}?embed=bots" style="width:100%;height:95vh;border:0"></iframe>`)
  await page.addInitScript(() => {
    if (window !== window.top) return
    window.restoreCalls = []
    window.addEventListener('message', async event => {
      const message = event.data
      if (message?.channel !== 'oxlyc-hermes-capabilities' || message.kind !== 'bots') return
      const p = message.payload
      let result = {}
      try {
        if (['defaults-available', 'restore-defaults'].includes(p.kind)) {
          if (p.kind === 'restore-defaults') window.restoreCalls.push(p)
          result = await window.oxlycDesktop.bots.desktop('defaults-a', p)
        }
        if (p.kind === 'prepare') result = { profile: 'oxlyc', storage: {} }
        if (p.kind === 'rpc') {
          if (p.method === 'profiles.list') result = { profiles: [{ name: 'oxlyc-bot-jingzai', title: '镜仔', ui_meta: { 'hermes-bots': { title: '镜仔' } } }], bot_mode_protocol: true }
          if (p.method === 'profiles.sessions' || p.method === 'session.list') result = { sessions: [] }
          if (p.method === 'session.resume') result = { __oxlycRpcError: { code: 4007, message: 'Session not found' } }
          if (p.method === 'session.create') result = { session_id: 'fixture', stored_session_id: 'fixture', messages: [], info: {} }
          if (p.method === 'profiles.describe') result = { soul: '# Edited identity', model: {}, skills: [], toolsets: [], mcp_servers: [] }
        }
        event.source.postMessage({ channel: message.channel, id: message.id, kind: 'response', ok: true, result }, '*')
      } catch (error) { event.source.postMessage({ channel: message.channel, id: message.id, kind: 'response', ok: false, error: String(error) }, '*') }
    })
  })
  await page.goto(pathToFileURL(hostFile).href)
  const frame = page.frameLocator('iframe[title="Bots"]')
  await frame.locator('[data-roster-key="local::oxlyc-bot-jingzai"]').click({ button: 'right' })
  await frame.getByRole('menuitem', { name: /编辑/ }).click()
  await frame.getByRole('button', { name: '恢复默认', exact: true }).click()
  await frame.getByRole('button', { name: '取消', exact: true }).last().click()
  assert.equal(await page.evaluate(() => window.restoreCalls.length), 0)
  assert.equal(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8'), '# Edited identity')
  await frame.getByRole('button', { name: '恢复默认', exact: true }).click()
  await frame.getByRole('button', { name: '恢复默认', exact: true }).last().click()
  await frame.getByText(/默认人格与技能已恢复/).waitFor()
  assert.equal(await page.evaluate(() => window.restoreCalls.length), 1)
  assert.equal(fs.readFileSync(path.join(home, 'SOUL.md'), 'utf8'), fs.readFileSync('resources/visual-director-bot/SOUL.md', 'utf8'))
  assert.equal(fs.readFileSync(path.join(home, 'skills/ai-visual-director/SKILL.md'), 'utf8'), fs.readFileSync('resources/visual-director-bot/skills/ai-visual-director/SKILL.md', 'utf8'))
  assert.equal(fs.readFileSync(path.join(home, 'memories/MEMORY.md'), 'utf8'), 'Keep memory')
  assert.equal(fs.readFileSync(path.join(home, 'state.db'), 'utf8'), 'Keep history')
  assert.equal(fs.readFileSync(path.join(home, 'skills/ai-visual-director/state/lock-state.md'), 'utf8'), 'Keep committed work')
  assert(fs.readFileSync(path.join(home, 'config.yaml'), 'utf8').includes('fixture-model'))
  const backups = fs.readdirSync(path.join(home, 'backups/role-defaults'))
  assert.equal(backups.length, 1)
  assert.equal(fs.readFileSync(path.join(home, 'backups/role-defaults', backups[0], 'SOUL.md'), 'utf8'), '# Edited identity')
  await page.screenshot({ path: path.join(output, 'restored.png') })
  console.log('PASS native editor cancellation, restoration, backup, skill tree, model/history/memory/committed work preservation; no model calls')
  console.log('EVIDENCE', output)
} catch (error) {
  console.error(await (await app.firstWindow()).locator('body').innerText())
  console.error(await (await app.firstWindow()).frameLocator('iframe').locator('body').innerText().catch(() => ''))
  throw error
} finally { await app.close() }
