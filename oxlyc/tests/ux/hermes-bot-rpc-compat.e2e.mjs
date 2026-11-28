// Built Electron + embedded official UI + real Hermes, using temporary projects.
// No user profile or paid provider: this fixture prohibits model submissions.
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
const runtime = selectedRuntime(path.dirname(root))
assert(runtimeIsReady(runtime), 'Selected Hermes runtime must be ready')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-bot-rpc-'))
const output = process.env.OXLYC_HERMES_TEST_OUTPUT || path.join(root, `.artifacts/bot-rpc-${Date.now()}`)
fs.mkdirSync(output, { recursive: true })
fs.mkdirSync(path.join(temp, 'settings'))
const now = new Date().toISOString()
fs.writeFileSync(path.join(temp, 'settings/model-catalog.json'), JSON.stringify({ version: 8,
  vendors: [{ key: 'fixture', name: 'Local fixture', enabled: true, authType: 'none', providerKind: 'openai-compatible',
    baseUrlHint: 'http://127.0.0.1:1/v1', createdAt: now, updatedAt: now }],
  models: [{ vendorKey: 'fixture', modelKey: 'fixture-model', labelZh: 'Local fixture', kind: 'text', enabled: true, createdAt: now, updatedAt: now }],
  mappings: [], apiKeysByVendor: {}, defaultTextModel: { vendorKey: 'fixture', modelKey: 'fixture-model' }, defaultTextModelSource: 'user' }))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `const {app,BrowserWindow,ipcMain}=require('electron');
app.setAppPath(${JSON.stringify(root)});
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());
globalThis.__rpcReceipts=[];
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};
const payload=args[1],method=channel==='oxlyc:bots:desktop'&&payload?.kind==='rpc'?payload.method:'';
if(['prompt.submit','groups.send','image.generate'].includes(method))throw new Error('Model work prohibited in this fixture');
const receipt=method?{method,profile:payload.profile,status:'pending'}:null;if(receipt)globalThis.__rpcReceipts.push(receipt);
try{const result=await listener(...args);if(receipt)Object.assign(receipt,{status:'done',error:result?.__oxlycRpcError});return result;}
catch(error){if(receipt)Object.assign(receipt,{status:'error',error:String(error)});throw error;}});
require(${JSON.stringify(path.join(root, 'dist-electron/entry.js'))});`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_CAPABILITY_DIR: path.join(temp, 'capability'), OXLYC_ELECTRON_USER_DATA_DIR: path.join(temp, 'user-data'),
  OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PROFILE: 'oxlyc',
  OXLYC_HERMES_PYTHON: runtime.python, OXLYC_HERMES_SOURCE_DIR: runtime.sourceRoot }
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
let app, page
const errors = [], checks = [], probes = {}
async function launch() {
  app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
  for (const stream of [app.process().stdout, app.process().stderr]) stream?.on('data', chunk => fs.appendFileSync(path.join(output, 'main.log'), chunk))
  page = await app.firstWindow()
  page.setDefaultTimeout(30_000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
}
async function rpc(method, params = {}, projectId = 'rpc-a', profile = 'oxlyc') {
  return page.evaluate(({ method, params, projectId, profile }) => window.oxlycDesktop.bots.desktop(projectId,
    { kind: 'rpc', profile, method, params }), { method, params, projectId, profile })
}
function nativeAnswer(method, result) {
  const error = result?.__oxlycRpcError
  assert(!error || !/Unsupported BOT|Unknown method|Method not found/i.test(error.message), JSON.stringify({ method, error }))
  probes[method] = error || result
  return result
}
try {
  await launch()
  await page.evaluate(async () => {
    for (const id of ['rpc-a', 'rpc-b']) await window.oxlycDesktop.projects.create({ id, name: id,
      payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } } })
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
  })
  const created = await rpc('groups.create', { room_id: 'rpc-settings-room', name: '群聊设置验收',
    members: ['film-director', 'gaffer'].map(profile => ({ member_id: profile, profile, handle: profile, target: { kind: 'local', profile } })) })
  assert(created.room?.room_id, JSON.stringify(created))
  const room_id = created.room.room_id
  console.log('PASS real project room created')
  await page.evaluate(() => { location.hash = '/studio?projectId=rpc-a' })
  const toggle = page.getByRole('button', { name: 'BOT 模式', exact: true })
  await toggle.waitFor()
  if (!await page.locator('iframe[title="Hermes 官方 Bots 与群聊"]').count()) await toggle.click()
  const frame = page.frameLocator('iframe[title="Hermes 官方 Bots 与群聊"]')
  const row = frame.getByRole('button', { name: '群聊设置验收', exact: true })
  await row.waitFor({ timeout: 120_000 })
  const sidebar = page.getByRole('complementary', { name: '项目资源管理器', exact: true })
  if (await sidebar.getAttribute('data-hover-expanded') === 'true') {
    const collapse = sidebar.getByRole('button', { name: '收起侧栏', exact: true })
    if (await sidebar.getAttribute('data-collapsed') === 'true') await collapse.click()
    await collapse.click()
  }
  await row.click()
  const title = frame.locator('main').getByRole('button', { name: '群组详情', exact: true })
  const details = frame.getByRole('complementary', { name: '群组详情', exact: true })
  const dialog = frame.getByRole('dialog', { name: '群聊设置', exact: true })
  await title.click()
  await details.getByRole('button', { name: '群聊设置', exact: true }).click()
  await dialog.getByRole('textbox', { name: '用途', exact: true }).fill('保存后重开验收')
  await dialog.locator('textarea').fill('保留原生群聊规则')
  const routing = dialog.getByRole('combobox', { name: '没有点名的消息由谁回答', exact: true })
  await routing.click()
  await frame.getByRole('option', { name: /负责人：.*film-director/ }).click()
  await dialog.getByRole('button', { name: '保存', exact: true }).click()
  await dialog.waitFor({ state: 'hidden' })
  const saved = await rpc('groups.state', { room_id })
  assert.equal(saved.context.purpose, '保存后重开验收')
  assert.equal(saved.context.notes, '保留原生群聊规则')
  assert.equal(saved.context.routing, 'lead')
  assert.equal(saved.context.lead_member_id, 'film-director')
  await details.getByRole('button', { name: '关闭', exact: true }).click()
  await title.click()
  await details.getByRole('button', { name: '群聊设置', exact: true }).click()
  assert.match(await routing.innerText(), /film-director/)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  const receipts = await app.evaluate(() => globalThis.__rpcReceipts)
  assert.equal(receipts.filter(row => row.method === 'groups.context').length, 1)
  checks.push('official-settings-save-once', 'close-reopen', 'routing-purpose-notes-persisted')
  console.log('PASS official group settings saved once and reopened with persisted values')

  // An idle room has no discussion to resume. Native refusal proves dispatch
  // without starting paid work or manufacturing a paused production room.
  const continued = nativeAnswer('groups.continue', await rpc('groups.continue', { room_id, discussion_event_id: 'missing-discussion' }))
  assert(continued.__oxlycRpcError, 'Idle discussion must refuse continuation')
  await rpc('cli.exec', { argv: ['profile', 'describe', 'gaffer', '--text', 'RPC 描述验收'] }, 'rpc-a', 'gaffer')
  assert.equal((await rpc('profiles.describe', { name: 'gaffer' }, 'rpc-a', 'gaffer')).description, 'RPC 描述验收')
  const unset = await rpc('cli.exec', { argv: ['--profile', 'gaffer', 'config', 'unset', 'model'] }, 'rpc-a', 'gaffer')
  assert.equal(unset.code, 0, JSON.stringify(unset))
  checks.push('profile-description-persisted', 'profile-model-unset')

  const session = await rpc('session.create', { title: 'RPC boundary fixture' })
  assert(session.session_id, JSON.stringify(session))
  for (const [method, params] of [
    ['session.events.since', { last_seen: Number.MAX_SAFE_INTEGER }],
    ['approval.received', { request_id: 'missing-approval' }],
    ['subagent.tail', { subagent_id: 'missing-child' }],
    ['message.react', { row_id: 1, emoji: '👍', author: 'user' }],
    ['prompt.cancel', { admission_id: 'missing-admission' }],
    ['prompt.resolve_unknown', { admission_id: 'missing-admission', execution_generation: 0 }],
    ['prompt.steer_queued', { admission_id: 'missing-admission' }],
    ['prompt.replace_queued', { admission_id: 'missing-admission', submission_id: 'edit-1', text: 'fixture' }],
    ['reload.mcp', { confirm: true }],
  ]) {
    try { nativeAnswer(method, await rpc(method, { session_id: session.session_id, ...params })) }
    catch (error) {
      // The official canonical client rejects a fabricated lost turn before
      // dispatch; that refusal must survive our bridge rather than be bypassed.
      assert.equal(method, 'prompt.resolve_unknown')
      assert.match(error.message, /Admission is not an unknown lost turn/)
      probes[method] = { nativeClientRefusal: error.message }
    }
  }
  nativeAnswer('setup.runtime_check', await rpc('setup.runtime_check'))
  nativeAnswer('plugins.catalog.lookup', await rpc('plugins.catalog.lookup', { name: '../invalid-diagnostic-name' }))
  await assert.rejects(() => rpc('message.react', { session_id: session.session_id, row_id: 1, emoji: '👍', author: 'user' }, 'rpc-b'), /其他项目/)
  assert(!(await rpc('groups.list', {}, 'rpc-b')).rooms.some(room => room.room_id === room_id))
  checks.push('native-rpc-dispatch-and-refusals', 'project-isolation')
  console.log('PASS profile settings, native RPC dispatch/refusals and project isolation')
  await app.close(); app = null
  await launch()
  assert.deepEqual((await rpc('groups.state', { room_id })).context, saved.context)
  checks.push('group-settings-survive-electron-restart')
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ checks, probes, errors, temp, version: runtime.target.version, sha: runtime.target.sha, modelCalls: 0 }, null, 2))
  console.log('PASS group settings survived full Electron restart; no model calls')
} catch (error) {
  if (app) {
    fs.writeFileSync(path.join(output, 'receipts.json'), JSON.stringify(await app.evaluate(() => globalThis.__rpcReceipts), null, 2))
    const png = await app.evaluate(async ({ BrowserWindow }) => (await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true, stayAwake: true })).toPNG().toString('base64')).catch(() => '')
    if (png) fs.writeFileSync(path.join(output, 'failure.png'), Buffer.from(png, 'base64'))
  }
  throw error
} finally { if (app) await app.close() }
