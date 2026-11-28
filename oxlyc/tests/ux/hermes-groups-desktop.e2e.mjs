// Real embedded UI, project IPC and official Hermes APIs. Temporary projects;
// Creation/navigation/deletion, with model submissions explicitly prohibited.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { selectedRuntime, runtimeIsReady } from '../../scripts/hermes-runtime-setup.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const candidate = process.env.OXLYC_HERMES_CANDIDATE_CONFIG
  ? JSON.parse(fs.readFileSync(process.env.OXLYC_HERMES_CANDIDATE_CONFIG, 'utf8')) : null
const runtime = candidate ? { python: candidate.python, sourceRoot: candidate.source,
  target: { version: candidate.version, sha: candidate.sha } } : selectedRuntime(path.dirname(root))
assert(candidate ? fs.existsSync(runtime.python) && fs.existsSync(candidate.desktop) : runtimeIsReady(runtime), 'The selected Hermes runtime must be ready')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-hermes-groups-'))
const output = process.env.OXLYC_HERMES_TEST_OUTPUT || path.join(root, `.artifacts/hermes-groups-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
// Configure the normal global selection before any gateway can cache a profile.
// Writing profile YAML after prepare races the official gateway's config load.
const settings = path.join(temp, 'settings'), now = new Date().toISOString()
fs.mkdirSync(settings, { recursive: true })
fs.writeFileSync(path.join(settings, 'model-catalog.json'), JSON.stringify({ version: 8,
  vendors: [{ key: 'groups-fixture', name: 'Local group fixture', enabled: true, authType: 'none',
    providerKind: 'openai-compatible', baseUrlHint: 'http://127.0.0.1:1/v1', createdAt: now, updatedAt: now }],
  models: [{ vendorKey: 'groups-fixture', modelKey: 'group-navigation-fixture', labelZh: 'Local group fixture',
    kind: 'text', enabled: true, createdAt: now, updatedAt: now }],
  mappings: [], apiKeysByVendor: {}, defaultTextModel: { vendorKey: 'groups-fixture', modelKey: 'group-navigation-fixture' },
  defaultTextModelSource: 'user' }))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__groupRequire=require;globalThis.__groupReceipts=[];
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
const payload=args[1],method=channel==='oxlyc:bots:desktop'&&payload?.kind==='rpc'?payload.method:'';
if(['prompt.submit','groups.send'].includes(method))throw new Error('This group navigation test must not submit model work');
const diagnostic=method?{method,profile:payload.profile,status:'pending'}:null;if(diagnostic)globalThis.__groupReceipts.push(diagnostic);
let result;try{result=await listener(...args);if(diagnostic)Object.assign(diagnostic,{status:'done',error:result?.__oxlycRpcError,...(method==='groups.create'?{result}: {})});}catch(error){if(diagnostic)Object.assign(diagnostic,{status:'error',error:String(error)});throw error;}
return result;});
require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`)
// Project profiles register the local capability MCP service during adoption.
// Keep that service running so real gateways do not retry a disabled endpoint.
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'),
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'), OXLYC_SETTINGS_DIR: path.join(temp, 'settings'),
  OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PROFILE: 'oxlyc', OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot,
  ...(candidate ? { OXLYC_HERMES_DESKTOP_DIST: candidate.desktop } : {}),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
const name = '群聊创建与重开验收'
const errors = []
let app, page
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', chunk => fs.appendFileSync(path.join(output, 'main.log'), chunk))
  page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
}
async function openBots(projectId) {
  await page.evaluate(id => { location.hash = `/studio?projectId=${id}` }, projectId)
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await toggle.waitFor()
  const iframe = page.locator('iframe[title="Hermes 官方 Bots 与群聊"]')
  if (!await iframe.count()) await toggle.click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  await frame.getByRole('button', { name: /^虚拟剧组(?:,|$)/ }).first().waitFor({ timeout: 120_000 })
  // Close the shell drawer explicitly before testing pointer interaction inside
  // the iframe; a hidden window doesn't reliably deliver native pointer-leave.
  const sidebar = page.getByRole('complementary', { name: '项目资源管理器', exact: true })
  if (await sidebar.getAttribute('data-hover-expanded') === 'true') {
    const collapse = sidebar.getByRole('button', { name: '收起侧栏', exact: true })
    if (await sidebar.getAttribute('data-collapsed') === 'true') await collapse.click()
    await collapse.click()
    await page.waitForFunction(() => !document.querySelector('aside[data-hover-expanded="true"]'))
  }
  return frame
}
async function refreshRooms(frame) {
  // Older releases expose a manual catalog; 0.23's native roster refreshes on
  // socket changes and polls. In both layouts the subsequent row must appear.
  const refresh = frame.getByRole('button', { name: '刷新网关群组', exact: true })
  if (await refresh.count()) await refresh.click()
}
async function openRoom(frame, name) {
  await refreshRooms(frame)
  const row = frame.getByRole('button', { name, exact: true })
  await row.click()
  await frame.locator('main').getByText(name, { exact: true }).waitFor({ timeout: 30_000 })
  await frame.locator('main textarea').waitFor()
  assert.equal(await frame.locator('[data-oxlyc-native-chat]').count(), 0, 'The room must own the workspace, not just appear in the roster')
}
const savedGroups = projectId => app.evaluate((_, { root, projectId }) => {
  const req = globalThis.__groupRequire
  const dir = req(root + '/dist-electron/projects/repository.js').projectDirById(projectId)
  return JSON.parse(req('node:fs').readFileSync(req('node:path').join(dir, '.oxlyc/hermes-bots.json'), 'utf8'))['group-chats']
}, { root, projectId })
try {
  await launch()
  await page.evaluate(async () => {
    for (const id of ['group-a', 'group-b']) await window.oxlycDesktop.projects.create({ id, name: id,
      payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } })
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
  })
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-a', { kind: 'prepare' }))
  await app.evaluate(async (_, root) => {
    const req = globalThis.__groupRequire, path = req('node:path')
    const dir = req(root + '/dist-electron/projects/repository.js').projectDirById('group-a')
    await req(root + '/dist-electron/ai/hermes/roleProfileSync.js').ensureAllRoleProfiles('group-a')
    await req(root + '/dist-electron/bots/projectBotHome.js').ensureProjectBotHome({ id: 'group-a', dir, storage: path.join(dir, '.oxlyc/hermes-bots.json') })
  }, root)
  let frame = await openBots('group-a')
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 120_000 })
  await frame.locator('[data-oxlyc-chat-loading]').waitFor({ state: 'hidden' })
  const groupCapabilities = await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-a', {
    kind: 'rpc', profile: 'oxlyc', method: 'groups.capabilities', params: { profile: 'oxlyc' },
  }))
  assert.equal(groupCapabilities.driver, true, JSON.stringify(groupCapabilities))
  await frame.getByRole('button', { name: /^虚拟剧组(?:,|$)/ }).first().click()
  // Official migration starts a canonical room without replaying the legacy log.
  await frame.getByRole('button', { name: /^(Start gateway group|Start new group|开始新群聊|开始新群组)$/ }).click()
  await frame.locator('main textarea').waitFor()
  assert(!(await frame.locator('body').innerText()).includes('群组运行程序不可用'))
  console.log('PASS existing group opens with its composer')
  await frame.getByRole('button', { name: /新建机器人或群聊|New bot or group/i }).click()
  await frame.getByRole('menuitem', { name: '新建群聊', exact: true }).click()
  const dialog = frame.getByRole('dialog')
  await dialog.locator('label').filter({ hasText: '导演' }).first().click()
  await dialog.locator('label').filter({ hasText: '摄影指导' }).first().click()
  await dialog.getByRole('textbox', { name: '群组名称', exact: true }).fill(name)
  await dialog.getByRole('button', { name: /^(Create Group|创建群组) \(2\)$/ }).click()
  await dialog.waitFor({ state: 'hidden' })
  await frame.getByText(name, { exact: true }).last().waitFor()
  await frame.locator('main').getByText(name, { exact: true }).waitFor()
  await frame.locator('main textarea').waitFor()
  const rooms = await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-a', { kind: 'rpc', profile: 'oxlyc', method: 'groups.list', params: {} }))
  const created = rooms.rooms.find(room => room.name === name)
  assert(created?.room_id)
  assert.deepEqual(created.members.map(member => member.profile).sort(), ['cinematographer', 'film-director'])
  console.log('PASS created group with two persisted members')
  await frame.locator('[data-roster-key="local::cinematographer"]').click()
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 120_000 })
  await openRoom(frame, name)
  const receipts = await app.evaluate(() => globalThis.__groupReceipts)
  assert(receipts.length > 0)
  assert.deepEqual(receipts.filter(receipt => receipt.error), [])
  const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64'))
  fs.writeFileSync(path.join(output, 'group.png'), Buffer.from(png, 'base64'))
  console.log('PASS create group through UI, persist members, switch away and reopen; real profile APIs accepted')
  await app.close(); app = null
  await launch()
  frame = await openBots('group-a')
  await openRoom(frame, name)
  const reopened = await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-a', { kind: 'rpc', profile: 'oxlyc', method: 'groups.list', params: {} }))
  assert.equal(reopened.rooms.find(room => room.name === name)?.room_id, created.room_id)
  await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-b', { kind: 'prepare' }))
  assert.equal((await savedGroups('group-b'))[name], undefined)
  const otherRooms = await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-b', { kind: 'rpc', profile: 'oxlyc', method: 'groups.list', params: {} }))
  assert(!otherRooms.rooms.some(room => room.room_id === created.room_id || room.name === name), 'The canonical room must not leak into another project gateway')
  // Native 0.22/0.23 rows own their context menu and confirmation. Older
  // actionless rows retain DOPI's More button; neither needs synthetic markers.
  const roomRow = frame.getByRole('button', { name, exact: true })
  const deleteMenu = frame.getByRole('menuitem', { name: /^(删除群聊|删除|Delete|解散|Disband)$/ })
  await roomRow.click({ button: 'right' })
  await deleteMenu.click()
  const deletion = frame.getByRole('dialog', { name: /^(解散群聊？|Disband group chat\?|删除群聊“.*”？)$/ })
  assert((await deletion.innerText()).includes(name), 'The confirmation must identify the selected room')
  await deletion.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal((await app.evaluate(() => globalThis.__groupReceipts)).filter(row => row.method === 'groups.disband').length, 0)
  const more = frame.getByRole('button', { name: `${name}：更多操作`, exact: true })
  const secondDeleteEntry = await more.count() ? 'more-menu' : 'keyboard-context-menu'
  if (secondDeleteEntry === 'more-menu') await more.click()
  else { await roomRow.focus(); await roomRow.press('Shift+F10') }
  await deleteMenu.click()
  await deletion.getByRole('button', { name: /^(删除群聊|解散|Disband)$/ }).click()
  await roomRow.waitFor({ state: 'hidden' })
  await frame.locator('main textarea').waitFor({ state: 'hidden' })
  assert.equal((await app.evaluate(() => globalThis.__groupReceipts)).filter(row => row.method === 'groups.disband').length, 1, 'Confirmation must disband exactly once')
  const remaining = await page.evaluate(() => window.oxlycDesktop.bots.desktop('group-a', { kind: 'rpc', profile: 'oxlyc', method: 'groups.list', params: {} }))
  assert(!remaining.rooms.some(room => room.room_id === created.room_id))
  assert(remaining.rooms.some(room => room.name === '虚拟剧组'))
  const backup = await app.evaluate((_, root) => {
    const req = globalThis.__groupRequire, fs = req('node:fs'), path = req('node:path')
    const project = req(root + '/dist-electron/projects/repository.js').projectDirById('group-a')
    const dir = path.join(project, '.oxlyc/backups/hermes-groups')
    return JSON.parse(fs.readFileSync(path.join(dir, fs.readdirSync(dir)[0]), 'utf8'))
  }, root)
  assert.equal(backup.roomId, created.room_id)
  assert.equal(backup.state.room.members.length, 2)
  await frame.locator('[data-roster-key="local::cinematographer"]').click()
  await frame.locator('[data-oxlyc-native-chat]').waitFor({ timeout: 120_000 })
  await app.close(); app = null
  await launch(); frame = await openBots('group-a')
  await refreshRooms(frame)
  await frame.getByRole('button', { name: '虚拟剧组', exact: true }).waitFor()
  assert.equal(await frame.getByRole('button', { name, exact: true }).count(), 0)
  console.log(`PASS right-click and ${secondDeleteEntry}, cancellation, backed-up native disband, close current room, retain bots/other room, no revival after restart`)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, version: runtime.target.version,
    sha: runtime.target.sha, groupCapabilities, createdRoom: created.room_id, checks: ['open', 'create', 'members', 'reopen', 'restart', 'project-isolation', 'context-menu', 'cancel-delete', secondDeleteEntry, 'backup', 'native-disband', 'no-revival'], errors, temp }, null, 2))
  console.log('PASS group survives full Electron restart and remains scoped to its project; no model calls')
} catch (error) {
  console.error('Page errors', errors)
  if (app) console.error('RPC diagnostics', JSON.stringify(await app.evaluate(() => globalThis.__groupReceipts), null, 2))
  if (app) {
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64')).catch(() => '')
    if (png) fs.writeFileSync(path.join(output, 'failure.png'), Buffer.from(png, 'base64'))
  }
  if (page) console.error((await page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]').locator('body').innerText({ timeout: 1500 }).catch(() => '')).slice(-4000))
  throw error
} finally { if (app) await app.close() }
