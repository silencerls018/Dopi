// Production Electron + real installed WorkBuddy login; no generation requests.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-desktop-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts', 'workbuddy-backend-desktop')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const now = new Date().toISOString()
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION,
  vendors: [{ key: 'existing-text', name: 'Existing text API', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }],
  models: [{ vendorKey: 'existing-text', modelKey: 'existing-model', labelZh: 'Existing model', kind: 'text', enabled: true, createdAt: now, updatedAt: now }], mappings: [],
  apiKeysByVendor: { 'existing-text': { vendorKey: 'existing-text', apiKey: 'isolated-test-only', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } },
}))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});
for(const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows'])app.commandLine.appendSwitch(flag);
app.commandLine.appendSwitch('disable-features','CalculateNativeWinOcclusion');
BrowserWindow.prototype.show=function(){this.setBounds({x:-12000,y:-12000,width:1707,height:1019});this.showInactive()};
BrowserWindow.prototype.maximize=function(){};
const handle=ipcMain.handle.bind(ipcMain);
// Keep the production endpoint logic while using a free test port alongside the user's backend.
const workbuddy=require(${JSON.stringify(path.join(root, 'dist-electron/ai/workbuddyAgent/service.js'))});
const enable=workbuddy.setWorkBuddyAgentEnabled;
workbuddy.setWorkBuddyAgentEnabled=enabled=>enable(enabled,{port:0});
ipcMain.handle=(channel,listener)=>handle(channel,async (...args)=>{
 if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return {installed:false,loggedIn:false};
 if(channel==='oxlyc:capability:mcp-info-async')return {tokenReady:false,rpcRunning:false,server:{command:'',args:[]},clients:{claude:{installed:false},codex:{installed:false},cursor:{installed:false}}};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron', 'main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe'),
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0', NO_PROXY: '127.0.0.1,localhost' }
delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV; delete env.ELECTRON_RUN_AS_NODE
console.log('Starting isolated production desktop verification')
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env, timeout: 45000 })
const electronProcess = app.process()
try {
  console.log('Desktop started')
  const page = await app.firstWindow({ timeout: 30000 })
  page.setDefaultTimeout(30000)
  await page.waitForLoadState('domcontentloaded')
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'WorkBuddy 接入验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  console.log('Opening settings')
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  const heading = page.getByRole('heading', { name: '账号登录接入', exact: true })
  await heading.waitFor()
  const accounts = page.locator('[data-account-login-settings]')
  const card = accounts.locator('[data-account-panel="workbuddy"]')
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  console.log('WorkBuddy login restored')
  await page.evaluate(() => window.oxlycDesktop.roleProfiles.setDefaultTextApi({ vendorKey: 'existing-text', modelKey: 'existing-model' }))
  const before = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  const savedPrefs = () => fs.existsSync(path.join(userData, 'workbuddy-agent.json')) ? fs.readFileSync(path.join(userData, 'workbuddy-agent.json'), 'utf8') : null
  const beforePrefs = savedPrefs()
  await accounts.getByRole('tab', { name: 'Qoder', exact: true }).click()
  await accounts.getByRole('tab', { name: 'Codex', exact: true }).click()
  const codexCard = accounts.locator('[data-account-panel="codex"]')
  await codexCard.getByRole('heading', { name: 'Codex', exact: true }).waitFor()
  assert.equal(await codexCard.getByRole('button', { name: '设为通用文本默认', exact: true }).count(), 1, 'Codex offers the same general default controls')
  assert.equal(savedPrefs(), beforePrefs, 'Provider tabs only change the viewed settings')
  const images = await accounts.locator('[data-account-tab] img').evaluateAll(items => items.map(image => ({ loaded: image.complete && image.naturalWidth > 0, filter: getComputedStyle(image).filter })))
  assert.equal(images.every(image => image.loaded), true, 'Brand images are bundled and loaded')
  assert.deepEqual(images.map(image => image.filter), ['grayscale(1)', 'grayscale(1)', 'none'])
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'codex-settings.png') })
  await accounts.getByRole('button', { name: '前往角色设置', exact: true }).click()
  assert.equal(await page.getByRole('tab', { name: '剧组角色', exact: true }).getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  assert.deepEqual((await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())).selected, before.selected)
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  console.log('Backend enabled')
  const settings = JSON.parse(fs.readFileSync(path.join(userData, 'workbuddy-agent.json'), 'utf8'))
  assert.equal(settings.enabled, true)
  const selection = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.equal(selection.choices.find(row => row.vendorKey === 'workbuddy-agent').available, true)
  assert.deepEqual(selection.selected, before.selected, 'Enabling availability must retain the selected default')
  const headers = { Authorization: `Bearer ${settings.token}` }
  const synchronized = await page.evaluate(() => window.oxlycDesktop.workbuddyAgent.status())
  const response = await fetch(synchronized.baseUrl + '/models', { headers })
  assert.equal(response.status, 200)
  assert.equal((await response.json()).data[0].id, 'workbuddy-agent')
  await card.getByRole('button', { name: '高级设置', exact: true }).click()
  await card.getByText('E:\\WorkBuddy\\WorkBuddy.exe', { exact: true }).waitFor()
  await card.getByRole('button', { name: '高级设置', exact: true }).click()
  const models = card.locator('#workbuddy-model-select')
  assert.equal(await models.locator('option[value="hy4-preview"]').textContent(), 'Hy4 preview')
  assert.equal(await models.locator('option[value="glm-5.3"]').textContent(), 'GLM-5.3')
  assert.equal(await models.locator('option[value="hy3-x"]').textContent(), 'Hy3 (hy3-x)')
  await models.selectOption('glm-5.3')
  await card.getByText('已保存，下次调用生效。', { exact: true }).waitFor()
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'workbuddy-agent.json'), 'utf8')).model, 'glm-5.3')
  const effort = card.locator('#workbuddy-reasoning-select')
  await page.waitForFunction(() => !document.getElementById('workbuddy-reasoning-select').disabled)
  assert(await effort.locator('option[value="high"]').count())
  await effort.selectOption('high')
  await page.waitForFunction(() => !document.getElementById('workbuddy-reasoning-select').disabled)
  assert.equal(JSON.parse(fs.readFileSync(path.join(userData, 'workbuddy-agent.json'), 'utf8')).reasoningEffort, 'high')
  await card.getByRole('button', { name: '刷新检测与模型', exact: true }).click()
  const progress = accounts.getByRole('progressbar', { name: '正在检测本机客户端与登录状态' })
  await progress.waitFor({ state: 'visible' })
  assert.equal(await progress.getAttribute('aria-valuenow'), null, 'Native probes must not display an invented percentage')
  const progressFill = progress.locator('div')
  const firstTransform = await progressFill.evaluate(element => getComputedStyle(element).transform)
  await page.waitForTimeout(180)
  const nextTransform = await progressFill.evaluate(element => getComputedStyle(element).transform)
  assert.notEqual(firstTransform, nextTransform, 'The small detection progress bar moves while a probe is pending')
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'detection-progress.png') })
  await models.waitFor({state:'visible'})
  await page.waitForFunction(() => !document.getElementById('workbuddy-model-select').disabled)
  await progress.waitFor({ state: 'detached' })
  assert.equal(await models.inputValue(), 'glm-5.3', 'Refresh preserves the chosen native model')
  assert.equal(await effort.inputValue(), 'high', 'Refresh preserves reasoning effort')
  const actions = card.locator('[data-account-actions]'), row = await actions.boundingBox()
  assert(row.height < 45, 'Refresh and role settings fit one compact row')
  await actions.getByRole('button', { name: '前往角色设置', exact: true }).click()
  assert.equal(await page.getByRole('tab', { name: '剧组角色', exact: true }).getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: 'AI 与模型', exact: true }).click()
  await card.getByText('已开启并监听', { exact: true }).waitFor()
  await card.getByRole('button', { name: '设为通用文本默认', exact: true }).click()
  const selected = await page.evaluate(() => window.oxlycDesktop.roleProfiles.textApis())
  assert.deepEqual(selected.selected, { vendorKey: 'workbuddy-agent', modelKey: 'workbuddy-agent' })
  await card.getByRole('button', { name: '当前通用文本默认', exact: true }).waitFor()
  await accounts.getByRole('tab', { name: 'WorkBuddy', exact: true }).focus()
  await page.keyboard.press('ArrowLeft')
  assert.equal(await accounts.getByRole('tab', { name: 'Qoder', exact: true }).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('ArrowRight')
  assert.equal(await accounts.getByRole('tab', { name: 'WorkBuddy', exact: true }).getAttribute('aria-selected'), 'true')
  await page.evaluate(() => document.fonts.ready)
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'settings.png') })
  await accounts.screenshot({ path: path.join(output, 'account-card-dark.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'light'))
  await accounts.screenshot({ path: path.join(output, 'account-card-light.png') })
  await page.evaluate(() => document.documentElement.setAttribute('data-mantine-color-scheme', 'dark'))
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: -12000, y: -12000, width: 780, height: 1000 }))
  await page.waitForTimeout(150)
  assert.equal(await accounts.evaluate(element => element.scrollWidth > element.clientWidth), false, 'The account card fits a narrow desktop window')
  await page.getByRole('dialog', { name: '设置', exact: true }).screenshot({ path: path.join(output, 'settings-narrow.png') })
  await card.locator('.mantine-Switch-track').click()
  await card.getByText('登录可用，未开启', { exact: true }).waitFor()
  await assert.rejects(fetch(synchronized.baseUrl + '/models', { headers }))
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedUserData: userData,
    detectedInstallation: 'E:/WorkBuddy/WorkBuddy.exe', realDesktopLoginRestored: true, catalogSelectable: true,
    modelSelectionPersisted: true, reasoningSelectionPersisted: true, workbuddyRoleNavigation: true, compactActionRow: true, refreshedCloudModelIds: synchronized.models, nativeModelNamesShown: true,
    defaultSelectionWorks: true, tabsDoNotWriteConfiguration: true, brandImagesBundled: true, keyboardTabsWork: true,
    codexRoleSettingsNavigationWorks: true, codexGeneralControlsOffered: true, animatedDetectionProgress: true,
    lightAndDarkThemesInspected: true, narrowWindowFits: true,
    endpointClosedOnDisable: true, generationRequests: 0, rendererErrors: errors }, null, 2))
  console.log('PASS: real WorkBuddy login, production settings toggle, catalog, model/default selection, authenticated /models, endpoint cleanup. No generation request.')
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  await Promise.race([app.close().catch(() => undefined), new Promise(resolve => setTimeout(resolve, 8000))])
  if (electronProcess.exitCode === null) electronProcess.kill()
  // A failed Electron transport close can keep Playwright's pipe open on Windows.
  process.exit(process.exitCode || 0)
}
