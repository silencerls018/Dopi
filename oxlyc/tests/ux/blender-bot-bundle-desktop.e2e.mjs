// Production Electron + real Hermes roster/skill discovery. No model prompts or Blender writes.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { selectedRuntime } from '../../scripts/hermes-runtime-setup.mjs'

process.env.PW_TEST_SCREENSHOT_NO_FONTS_READY = '1'
const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-blender-bundle-desktop-'))
const output = path.join(root, '.artifacts/bot-profile-restoration')
const runtime = selectedRuntime(path.dirname(root))
mkdirSync(output, { recursive: true })
const profile = 'blender-u5927-u5e08'
const manifest = JSON.parse(readFileSync(path.join(root, 'resources/blender-bot/SOURCE.json'), 'utf8'))
const entry = path.join(temp, 'main.cjs')
writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  'globalThis.__blenderRequire=require;',
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
// Use the host's configured dependency runtime; every writable profile/project is isolated.
env.OXLYC_HERMES_PYTHON = runtime.python
env.OXLYC_HERMES_SOURCE_DIR = runtime.sourceRoot
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const historySnapshot = file => execFileSync(runtime.python, ['-c', [
  'import json, sqlite3, sys', 'from pathlib import Path',
  'db = sqlite3.connect(Path(sys.argv[1]).as_uri() + "?mode=ro", uri=True)',
  'print(json.dumps({t: db.execute("SELECT * FROM " + t + " ORDER BY rowid").fetchall() for t in ["sessions", "messages"]}, default=lambda value: {"bytes": value.hex()}))',
  'db.close()',
].join('\n'), file], { windowsHide: true, encoding: 'utf8' })
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
const errors = []
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(45000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    await window.oxlycDesktop.projects.create({ id: 'blender-bundle', name: 'Blender 资源验收', payload: {
      generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] },
      workbenchDocument: { version: 1, title: 'Blender 资源验收', contentJson: { type: 'doc', content: [{ type: 'paragraph' }] }, updatedAt: Date.now() },
    } })
    await window.oxlycDesktop.projects.create({ id: 'blender-other', name: 'Blender 隔离验收', payload: {} })
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio?projectId=blender-bundle'
  })
  const projects = await app.evaluate((_electron, root) => {
    const { projectDirById } = globalThis.__blenderRequire(root + '/dist-electron/projects/repository.js')
    return ['blender-bundle', 'blender-other'].map(id => ({ id, dir: projectDirById(id) }))
  }, root)
  const nativeHome = path.join(projects[0].dir, '.oxlyc/hermes-bots-native')
  for (const [name, title] of [['film-director', 'film-director'], ['gaffer', '我的表演老师']]) {
    const folder = path.join(nativeHome, 'profiles', name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(path.join(folder, 'profile.yaml'), JSON.stringify({ ui_meta: { 'hermes-bots': { title } } }))
  }
  // Legacy global chats for two projects prove migration selects by project.
  const sourceDb = path.join(env.HERMES_HOME, 'profiles', profile, 'state.db')
  execFileSync(runtime.python, ['-c', [
    'import json, sys', 'from pathlib import Path', 'from hermes_state import SessionDB',
    'db = SessionDB(db_path=Path(sys.argv[1]))',
    'for row in json.loads(sys.argv[2]):',
    '    db.create_session(row["id"], source="desktop", cwd=row["dir"])',
    '    db.set_session_title(row["id"], row["title"])',
    '    db.append_message(row["id"], "user", row["id"] + " history")',
    'db.close()',
  ].join('\n'), sourceDb, JSON.stringify(projects.map(row => ({ ...row, title: `Bot Chat · oxlyc:${createHash('sha256').update(row.id).digest('hex').slice(0, 20)}` })))],
  { env: { ...env, PYTHONPATH: runtime.sourceRoot, PYTHONUTF8: '1' }, windowsHide: true })
  const sourceHistory = historySnapshot(sourceDb)
  await page.reload()
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('blender-bundle', { kind: 'prepare' }))
  const result = await page.evaluate(async profile => {
    const rpc = (method, params) => window.oxlycDesktop.bots.desktop('blender-bundle', { kind: 'rpc', profile: 'oxlyc', method, params, timeoutMs: 90000 })
    const roster = await rpc('profiles.list', {})
    const detail = await rpc('profiles.describe', { name: profile })
    const avatar = await rpc('profiles.get_asset', { name: profile, asset: 'avatar' })
    return { roster, detail, avatar }
  }, profile)
  const bot = result.roster.profiles.find(item => item.name === profile)
  assert(bot, 'real Hermes roster discovers the bundled profile')
  assert.equal(bot.ui_meta['hermes-bots'].title, 'blender大师')
  const titles = Object.fromEntries(result.roster.profiles.map(row => [row.name, row.ui_meta?.['hermes-bots']?.title]))
  assert.equal(titles['film-director'], '导演')
  assert.equal(titles.gaffer, '我的表演老师')
  for (const [name, title] of [['cinematographer', '摄影指导'], ['production-designer', '美术'], ['screenwriter', '编剧'], ['storyboard-artist', '分镜师'], ['oxlyc-bot-jubao', '剧宝'], ['oxlyc-bot-jingzai', '镜仔']]) assert.equal(titles[name], title)
  assert(existsSync(path.join(nativeHome, 'profiles/film-director/backups/profile-display-names-v1.yaml')))
  // profiles.describe reports local installs only; the agent's native discovery
  // also resolves skills.external_dirs and filters disabled/unloadable skills.
  const effectiveSkills = JSON.parse(execFileSync(runtime.python, ['-c', 'from tools.skills_tool import skills_list; print(skills_list())'], {
    env: { ...env, HERMES_HOME: path.join(nativeHome, 'profiles', profile), PYTHONPATH: runtime.sourceRoot, PYTHONUTF8: '1' },
    windowsHide: true, encoding: 'utf8',
  }))
  assert.equal(effectiveSkills.success, true)
  assert.deepEqual(effectiveSkills.skills.filter(item => manifest.skills.includes(item.name)).map(item => item.name).sort(), [...manifest.skills].sort())
  assert(result.detail.soul.includes('Oxlyc / Hermes 宿主兼容'))
  assert(!result.detail.soul.includes('C:\\AI\\skill'))
  assert.equal(result.avatar.found, true)
  assert.equal(result.avatar.mime, 'image/png')
  const avatarBytes = Buffer.from(result.avatar.data.split(',')[1], 'base64')
  assert.equal(createHash('sha256').update(avatarBytes).digest('hex'), manifest.files.find(file => file.path === 'assets/avatar.png').sha256)
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('blender-other', { kind: 'prepare' }))
  const histories = JSON.parse(execFileSync(runtime.python, ['-c', [
    'import json, sys', 'from pathlib import Path', 'from hermes_state import SessionDB',
    'out = []', 'for row in json.loads(sys.argv[1]):',
    '    db = SessionDB(db_path=Path(row["dir"]) / ".oxlyc/hermes-bots-native/profiles" / sys.argv[2] / "state.db", read_only=True)',
    '    out.append([s["id"] for s in db.search_sessions(limit=100)])', '    db.close()',
    'print(json.dumps(out))',
  ].join('\n'), JSON.stringify(projects), profile], { env: { ...env, PYTHONPATH: runtime.sourceRoot }, windowsHide: true, encoding: 'utf8' }))
  assert.deepEqual(histories, [['blender-bundle'], ['blender-other']])
  // Native startup may update housekeeping/FTS metadata; every session and
  // message row, including content and routing fields, must remain unchanged.
  assert.equal(historySnapshot(sourceDb), sourceHistory, 'global history remains unchanged')
  console.log('PASS production Electron bootstrap + real Hermes RPC: original BOT identity and all seven enabled skills')
  await page.getByRole('button', { name: 'BOT 模式', exact: true }).click()
  const sidebar = page.locator('aside[aria-label="项目资源管理器"]')
  if (await sidebar.getAttribute('data-collapsed') === 'false') {
    await page.getByRole('button', { name: '收起侧栏', exact: true }).first().click()
  }
  // BOT rail hover can temporarily expand an already-collapsed sidebar. Its
  // header toggles pinning; move away to dismiss hover without pinning it open.
  const windowSize = page.viewportSize() || await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  await page.mouse.move(windowSize.width - 80, windowSize.height / 2)
  await sidebar.locator('[data-sidebar-panel-keep-alive]').waitFor({ state: 'hidden' })
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  const botName = frame.getByText('blender大师', { exact: true }).first()
  await botName.waitFor()
  await botName.scrollIntoViewIfNeeded()
  await botName.hover()
  for (const title of ['导演', '我的表演老师', '摄影指导', '美术', '编剧', '分镜师', '剧宝', '镜仔']) {
    await frame.locator('aside').getByText(title, { exact: true }).first().waitFor()
  }
  await botName.click()
  await frame.locator('[data-oxlyc-bot-title]').getByText('blender大师', { exact: true }).waitFor()
  await frame.locator('[data-oxlyc-native-chat]').getByText('blender-bundle history', { exact: true }).waitFor({ timeout: 90000 })
  assert.equal(await frame.getByText('blender-other history', { exact: true }).count(), 0)
  assert.deepEqual(errors, [])
  await page.screenshot({ path: path.join(output, 'blender-roster.png') })
  writeFileSync(path.join(output, 'desktop-results.json'), JSON.stringify({ passed: true, profile, skills: manifest.skills, titles, histories, uiTitle: bot.ui_meta['hermes-bots'].title, errors, temp }, null, 2))
  console.log('PASS official BOT roster renders Blender 大师; no model prompt, Blender scene change or existing project write')
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'desktop-failure.png'), timeout: 10000 }).catch(() => {})
  throw error
} finally { await app.close() }
