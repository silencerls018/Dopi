// Production Electron, real agy auth/catalog, isolated preferences and one short real text call.
// 与 codex-backend-desktop.e2e.mjs 同一套隔离手法：OXLYC_SETTINGS_DIR + HERMES_HOME 全部落在临时目录，
// 绝不写用户真实的角色 Profile 与模型目录。
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-agy-desktop-'))
const userData = path.join(temp, 'user-data'), output = path.join(root, '.artifacts', 'antigravity-backend-desktop')
const spawnsFile = path.join(temp, 'agy-spawns.jsonl')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(spawnsFile, '')
const now = new Date().toISOString()
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  defaultTextModel: { vendorKey: 'existing-text', modelKey: 'existing-model' }, defaultTextModelSource: 'user',
  vendors: [{ key: 'existing-text', name: 'Existing API', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }],
  models: [{ vendorKey: 'existing-text', modelKey: 'existing-model', labelZh: 'Existing model', kind: 'text', enabled: true, createdAt: now, updatedAt: now }], mappings: [],
  apiKeysByVendor: { 'existing-text': { vendorKey: 'existing-text', apiKey: 'isolated-only', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } },
}))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
BrowserWindow.prototype.show=function(){this.setBounds({x:-12000,y:-12000,width:1707,height:1019});this.showInactive()};BrowserWindow.prototype.maximize=function(){};
// 记录每一次真实 agy 调用，用于证明自动放行开关永不出现。
const cp=require('child_process');const realSpawn=cp.spawn;
cp.spawn=function(cmd,args){if(/(^|[\\\\/])agy(\\.exe)?$/i.test(String(cmd)))require('fs').appendFileSync(${JSON.stringify(spawnsFile)},JSON.stringify({args:(args||[]).map(String)})+'\\n');return realSpawn.apply(this,arguments)};
const agy=require(${JSON.stringify(path.join(root, 'dist-electron/ai/antigravityAgent/service.js'))});
const enable=agy.setAntigravityAgentEnabled;agy.setAntigravityAgentEnabled=enabled=>enable(enabled,{port:0});
const handle=ipcMain.handle.bind(ipcMain);let firstModels=true;
ipcMain.handle=(channel,listener)=>handle(channel,async (...args)=>{
 if(channel==='oxlyc:antigravity-agent:models'&&firstModels){firstModels=false;await new Promise(resolve=>setTimeout(resolve,1500))}
 if(channel==='oxlyc:workbuddy-agent:status'||channel==='oxlyc:qoder-agent:status'||channel==='oxlyc:codex-agent:status')return {installed:false,loggedIn:false,enabled:false,running:false,model:'auto',models:[],message:''};
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return {installed:false,loggedIn:false};
 if(channel==='oxlyc:capability:mcp-info-async')return {tokenReady:false,rpcRunning:false,server:{command:'',args:[]},clients:{claude:{installed:false},codex:{installed:false},cursor:{installed:false}}};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0', NO_PROXY: '127.0.0.1,localhost' }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env, timeout: 60000 })
const electronProcess = app.process(), errors = []
try {
  const page = await app.firstWindow(); page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(30000)
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Antigravity 接入验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  const accounts = page.locator('[data-account-login-settings]')
  await accounts.getByRole('tab', { name: 'Antigravity', exact: true }).click()
  const card = accounts.locator('[data-account-panel="antigravity"]'), select = card.locator('#antigravity-model-select')
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  // 与 Codex 不同：`agy models` 一次调用同时给出登录态与模型清单，不存在"先登录、模型稍后"的两段式。
  // 探针本身要 6-7 秒，且扫描期与另三家并发，这里给足并把失败原因带出来。
  try {
    await page.waitForFunction(() => { const el = document.getElementById('antigravity-model-select'); return el && !el.disabled }, null, { timeout: 90000 })
  } catch (error) {
    throw new Error(`${error.message}\n面板状态：${(await card.innerText()).replace(/\s+/g, ' ').slice(0, 600)}`)
  }
  const models = await select.locator('option').evaluateAll(items => items.map(item => ({ id: item.value, name: item.textContent })))
  assert(models.length > 1, `native model catalog expected, got ${JSON.stringify(models)}`)
  const chosen = models.find(model => model.id && model.id !== '')
  assert(chosen, 'expected at least one selectable native model')
  const before = (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected
  assert.deepEqual(before, { vendorKey: 'existing-text', modelKey: 'existing-model' })
  assert.equal(fs.existsSync(path.join(userData, 'antigravity-agent.json')), false, 'Scanning never writes preferences')
  await select.selectOption(chosen.id)
  await page.waitForFunction(() => !document.getElementById('antigravity-model-select').disabled)
  const effort = card.locator('#antigravity-reasoning-select')
  assert.equal(await effort.isDisabled(), true, 'agy has no reliable standalone effort, so the control stays disabled')
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'antigravity-agent.json'), 'utf8')).model, chosen.id)
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected, before,
    'Enabling never changes the general default')
  await card.getByRole('button', { name: '设为通用文本默认', exact: true }).click()
  await card.getByRole('button', { name: '当前通用文本默认', exact: true }).waitFor()
  const selection = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.deepEqual(selection.selected, { vendorKey: 'antigravity-agent', modelKey: 'antigravity-agent' })
  assert.equal(selection.choices.find(choice => choice.vendorKey === 'antigravity-agent').available, true)
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'antigravity-agent.json'), 'utf8'))
  const status = await page.evaluate(() => window.oxlycDesktop.antigravityAgent.status())
  const headers = { Authorization: 'Bearer ' + settings.token, 'Content-Type': 'application/json' }
  assert.equal((await fetch(status.baseUrl + '/models')).status, 401, 'Loopback endpoint rejects unauthenticated calls')
  const complete = async body => {
    const response = await fetch(status.baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify({ model: 'antigravity-agent', ...body }) })
    const text = await response.text(); assert.equal(response.status, 200, text); return text
  }
  const raw = await complete({ stream: true, messages: [{ role: 'user', content: '只回复七个字：Antigravity接入成功' }] })
  const events = raw.split('\n').filter(line => line.startsWith('data: ') && line !== 'data: [DONE]').map(line => JSON.parse(line.slice(6)))
  assert(events.every(event => !event.error), JSON.stringify(events.filter(event => event.error)))
  const streamedText = events.map(event => event.choices?.[0]?.delta?.content || '').join('')
  fs.writeFileSync(path.join(output, 'native-stream.json'), JSON.stringify({ streamedText, events: events.length }, null, 2))
  assert(streamedText.includes('接入成功') && raw.includes('[DONE]'), streamedText)
  // Real model proposal -> ordinary OpenAI tool_calls -> real executor result -> model reply.
  const tools = [{ type: 'function', function: { name: 'lookup', description: 'Return a fixture value.', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false } } }]
  const messages = [{ role: 'user', content: '请调用 lookup，key 为 diagnostic。得到结果后只回复真实返回值。' }]
  const proposed = JSON.parse(await complete({ messages, tools, tool_choice: 'required' }))
  assert.equal(proposed.choices[0].finish_reason, 'tool_calls')
  const assistant = proposed.choices[0].message, call = assistant.tool_calls[0]
  assert.equal(call.function.name, 'lookup')
  assert.deepEqual(JSON.parse(call.function.arguments), { key: 'diagnostic' })
  const continued = JSON.parse(await complete({ messages: [...messages, assistant,
    { role: 'tool', tool_call_id: call.id, content: 'BOT_LOOKUP_REAL_RESULT' }], tools, tool_choice: 'auto' }))
  assert.equal(continued.choices[0].finish_reason, 'stop')
  assert(continued.choices[0].message.content.includes('BOT_LOOKUP_REAL_RESULT'))
  await card.getByRole('button', { name: '刷新登录与模型', exact: true }).click()
  await page.waitForFunction(() => !document.getElementById('antigravity-model-select').disabled)
  assert.equal(await select.inputValue(), chosen.id, 'Refresh keeps the selected model')
  await page.evaluate(() => document.fonts.ready)
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'settings-dark.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await accounts.screenshot({ path: path.join(output, 'settings-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  await assert.rejects(fetch(status.baseUrl + '/models', { headers }))
  const after = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.deepEqual(after.selected, selection.selected, 'Disabling preserves the selected default without switching silently')
  assert.equal(after.choices.find(choice => choice.vendorKey === 'antigravity-agent').available, false)
  assert.deepEqual(errors, [])
  // 安全不变量：真实 agy 调用里永不出现自动放行开关。
  const spawns = fs.readFileSync(spawnsFile, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line))
  assert(spawns.length >= 2, `expected a models probe and real text calls, got ${spawns.length}`)
  for (const spawn of spawns) {
    assert(!spawn.args.includes('--dangerously-skip-permissions'), JSON.stringify(spawn.args))
    assert(!spawn.args.includes('--effort'), `agy rejects --effort for most models: ${JSON.stringify(spawn.args)}`)
  }
  fs.writeFileSync(path.join(output, 'agy-spawns.jsonl'), fs.readFileSync(spawnsFile))
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedPreferences: true,
    nativeModels: models, selectedModel: chosen.id,
    enablingRetainsDefault: true, explicitGeneralDefault: true, streamedNativeText: true,
    toolCallReturned: true, realToolResultContinued: true, refreshedSelectionPreserved: true, disabledEndpointClosed: true,
    disabledDefaultPreserved: true, neverAutoApprovesPermissions: true, neverSendsEffort: true,
    effortControlDisabled: true, agySpawns: spawns.length,
    generationRequests: 3, rendererErrors: errors }, null, 2))
  console.log('PASS: Antigravity login, native model catalog, effort, general default, real streamed text, native BOT tools/results, isolated settings, disable cleanup.')
} catch (error) { console.error(error); process.exitCode = 1 }
finally {
  await Promise.race([app.close().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 8000))])
  if (electronProcess.exitCode === null) electronProcess.kill()
  process.exit(process.exitCode || 0)
}
