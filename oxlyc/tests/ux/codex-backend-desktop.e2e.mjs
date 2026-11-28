// Production Electron, real Codex auth/catalog, isolated preferences and short real text/tool calls.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-codex-desktop-'))
const userData = path.join(temp, 'user-data'), output = path.join(root, '.artifacts', 'codex-backend-desktop')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(path.join(output, 'native-efforts.jsonl'), '')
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
const codex=require(${JSON.stringify(path.join(root, 'dist-electron/ai/codexAgent/service.js'))});
const {CodexRpc}=require(${JSON.stringify(path.join(root, 'dist-electron/ai/codexAgent/rpcClient.js'))});
const request=CodexRpc.prototype.request;CodexRpc.prototype.request=function(method,params){if(method==='turn/start')require('fs').appendFileSync(${JSON.stringify(path.join(output,'native-efforts.jsonl'))},JSON.stringify({effort:params.effort})+'\\n');return request.call(this,method,params)};
const enable=codex.setCodexAgentEnabled;codex.setCodexAgentEnabled=enabled=>enable(enabled,{port:0});
const handle=ipcMain.handle.bind(ipcMain);let firstModels=true;
ipcMain.handle=(channel,listener)=>handle(channel,async (...args)=>{
 if(channel==='oxlyc:codex-agent:models'&&firstModels){firstModels=false;await new Promise(resolve=>setTimeout(resolve,1500))}
 if(channel==='oxlyc:workbuddy-agent:status'||channel==='oxlyc:qoder-agent:status')return {installed:false,loggedIn:false,enabled:false,running:false,model:'auto',models:[],message:''};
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
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'Codex 接入验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  const accounts = page.locator('[data-account-login-settings]')
  await accounts.getByRole('tab', { name: 'Codex', exact: true }).click()
  const card = accounts.locator('[data-account-panel="codex"]'), select = card.locator('#codex-model-select')
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  assert.equal(await select.isDisabled(), true, 'Fast login appears while model inventory is still loading')
  await accounts.getByRole('progressbar').waitFor()
  await page.waitForFunction(() => !document.getElementById('codex-model-select').disabled)
  const models = await select.locator('option').evaluateAll(items => items.map(item => ({ id: item.value, name: item.textContent })))
  assert(models.some(model => model.id === 'gpt-6-luna'))
  const before = (await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected
  assert.deepEqual(before, { vendorKey: 'existing-text', modelKey: 'existing-model' })
  assert.equal(fs.existsSync(path.join(userData, 'codex-agent.json')), false, 'Scanning never writes preferences')
  await select.selectOption('gpt-6-luna')
  await page.waitForFunction(() => !document.getElementById('codex-model-select').disabled)
  const effort = card.locator('#codex-reasoning-select')
  const nativeEfforts = await effort.locator('option').evaluateAll(items => items.map(item => item.value))
  assert(nativeEfforts.includes('low') && !nativeEfforts.includes('ultra'), 'Efforts are specific to the selected model')
  await effort.selectOption('low')
  await page.waitForFunction(() => !document.getElementById('codex-reasoning-select').disabled)
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'codex-agent.json'), 'utf8')).reasoningEffort, 'low')
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected, before)
  await card.getByRole('button', { name: '设为通用文本默认', exact: true }).click()
  await card.getByRole('button', { name: '当前通用文本默认', exact: true }).waitFor()
  const selection = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.deepEqual(selection.selected, { vendorKey: 'codex-agent', modelKey: 'codex-agent' })
  assert.equal(selection.choices.find(choice => choice.vendorKey === 'codex-agent').available, true)
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'codex-agent.json'), 'utf8'))
  const status = await page.evaluate(() => window.oxlycDesktop.codexAgent.status())
  const headers = { Authorization: 'Bearer ' + settings.token, 'Content-Type': 'application/json' }
  assert.equal((await fetch(status.baseUrl + '/models')).status, 401)
  const complete = async body => {
    const response = await fetch(status.baseUrl + '/chat/completions', { method: 'POST', headers, body: JSON.stringify({ model: 'codex-agent', ...body }) })
    const text = await response.text(); assert.equal(response.status, 200, text); return text
  }
  const text = await complete({ stream: true, messages: [{ role: 'user', content: '只回复：通用文本接入成功' }] })
  const events = text.split('\n').filter(line => line.startsWith('data: ') && line !== 'data: [DONE]').map(line => JSON.parse(line.slice(6)))
  assert(events.every(event => !event.error), JSON.stringify(events.filter(event => event.error)))
  const streamedText = events.map(event => event.choices?.[0]?.delta?.content || '').join('')
  fs.writeFileSync(path.join(output, 'native-stream.json'), JSON.stringify({ streamedText, events: events.length }, null, 2))
  assert(streamedText.includes('接入成功') && text.includes('[DONE]'), streamedText)
  const tools = [{ type: 'function', function: { name: 'lookup', description: 'Return a fixture value for the supplied key.', parameters: { type: 'object', properties: { key: { type: 'string' } }, required: ['key'], additionalProperties: false } } }]
  const toolResponse = JSON.parse(await complete({ messages: [{ role: 'user', content: '请调用 lookup，key 为 test。不要自行猜测结果。' }], tools, tool_choice: 'required' }))
  const call = toolResponse.choices[0].message.tool_calls[0]
  assert.equal(call.function.name, 'lookup'); assert.deepEqual(JSON.parse(call.function.arguments), { key: 'test' })
  const finalResponse = JSON.parse(await complete({ messages: [{ role: 'user', content: '查询 test，最后只输出查询值。' },
    toolResponse.choices[0].message, { role: 'tool', tool_call_id: call.id, content: '工具桥接成功' }], tools, tool_choice: 'none' }))
  assert(finalResponse.choices[0].message.content.includes('工具桥接成功'))
  await card.getByRole('button', { name: '刷新登录与模型', exact: true }).click()
  await page.waitForFunction(() => !document.getElementById('codex-model-select').disabled)
  assert.equal(await select.inputValue(), 'gpt-6-luna')
  assert.equal(await effort.inputValue(), 'low')
  await accounts.getByRole('tab', { name: 'Qoder', exact: true }).click()
  for (const name of ['Qoder', 'WorkBuddy', 'Codex']) {
    await accounts.getByRole('tab', { name, exact: true }).click()
    const actions = accounts.locator('[data-account-actions]:visible')
    const refresh = actions.getByRole('button').first(), roles = actions.getByRole('button', { name: '前往角色设置', exact: true })
    const row = await actions.boundingBox(), a = await refresh.boundingBox(), b = await roles.boundingBox()
    assert(row.height < 45 && Math.abs(a.y - b.y) < 4, 'Provider actions share one compact row')
    await roles.click()
    assert.equal(await page.getByRole('tab', { name: '剧组角色', exact: true }).getAttribute('aria-selected'), 'true')
    await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  }
  await accounts.getByRole('tab', { name: 'Codex', exact: true }).click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  await page.waitForFunction(() => !document.getElementById('codex-model-select').disabled)
  assert.equal(await select.inputValue(), 'gpt-6-luna')
  await page.evaluate(() => document.fonts.ready)
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'settings-dark.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await accounts.screenshot({ path: path.join(output, 'settings-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: -12000, y: -12000, width: 1100, height: 1000 }))
  assert.equal(await accounts.evaluate(element => element.scrollWidth > element.clientWidth), false)
  await accounts.screenshot({ path: path.join(output, 'settings-narrow.png') })
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  await assert.rejects(fetch(status.baseUrl + '/models', { headers }))
  const after = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.deepEqual(after.selected, selection.selected, 'Disabling preserves the selected default without switching silently')
  assert.equal(after.choices.find(choice => choice.vendorKey === 'codex-agent').available, false)
  assert.deepEqual(errors, [])
  const nativeTurns = fs.readFileSync(path.join(output, 'native-efforts.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
  assert.equal(nativeTurns.length, 3)
  assert(nativeTurns.every(turn => turn.effort === 'low'), 'The persisted effort reaches real native turn/start requests')
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedPreferences: true,
    fastLoginBeforeModels: true, nativeModels: models, selectedModel: settings.model, enablingRetainsDefault: true,
    explicitGeneralDefault: true, streamedNativeText: true, dynamicToolRoundTrip: true,
    refreshedModelPreserved: true, disabledEndpointClosed: true, disabledDefaultPreserved: true,
    reasoningSelectionPersisted: true, modelSpecificEfforts: nativeEfforts, allRoleLinksNavigate: true, compactActionRow: true,
    generationRequests: 3, rendererErrors: errors }, null, 2))
  console.log('PASS: Codex login, model picker, general default, real streamed text, tool round trip, isolated settings, disable cleanup.')
} catch (error) { console.error(error); process.exitCode = 1 }
finally {
  await Promise.race([app.close().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 8000))])
  if (electronProcess.exitCode === null) electronProcess.kill()
  process.exit(process.exitCode || 0)
}
