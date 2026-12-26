// Run after pnpm run build. Uses production main/preload/renderer and isolated user data.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { expect } from 'playwright/test'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-settings-desktop-'))
const userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/settings-desktop')
fs.mkdirSync(userData, { recursive: true })
fs.mkdirSync(output, { recursive: true })
const legacySettingsPath = path.join(userData, 'automation-policy.json')
fs.writeFileSync(legacySettingsPath, JSON.stringify({ mode: 'guided', minimizeUploads: false, systemNotifications: false, notificationSound: false }))
const { CURRENT_CATALOG_VERSION } = require(path.join(root, 'dist-electron/catalog/types.js'))
const now = new Date().toISOString()
const vendors = [{ key: 'studio-test', name: '桌面集成测试平台', enabled: true, authType: 'bearer', baseUrlHint: 'http://127.0.0.1:9/v1', createdAt: now, updatedAt: now }]
const models = Array.from({ length: 300 }, (_, index) => ({ vendorKey: 'studio-test', modelKey: `fixture-${index}`, labelZh: `测试模型 ${index + 1}`, kind: index % 3 === 0 ? 'text' : index % 3 === 1 ? 'image' : 'video', enabled: true, createdAt: now, updatedAt: now }))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: CURRENT_CATALOG_VERSION, vendors, models, mappings: [], apiKeysByVendor: { 'studio-test': { vendorKey: 'studio-test', apiKey: 'isolated-fake-key', enc: 'plain', enabled: true, createdAt: now, updatedAt: now } } }))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');
app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
global.__settingsNativeIpc=[];
const handle=ipcMain.handle.bind(ipcMain),on=ipcMain.on.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async (...args)=>{
  global.__settingsNativeIpc.push({channel,mode:'async'});
  // Third-party login probes are deterministic, never access real user sessions.
  if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status') return {installed:false,loggedIn:false};
  if(/^oxlyc:(qoder|workbuddy|codex|antigravity)-agent:status$/.test(channel)) return {installed:false,loggedIn:false,enabled:false,running:false,models:[]};
  if(channel==='oxlyc:capability:mcp-info-async') return {tokenReady:false,rpcRunning:false,server:{command:'',args:[]},clients:{claude:{installed:false},codex:{installed:false},cursor:{installed:false}}};
  return listener(...args);
});
ipcMain.on=(channel,listener)=>on(channel,(...args)=>{global.__settingsNativeIpc.push({channel,mode:'sync'});return listener(...args)});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(12000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '设置集成测试' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.creation-presets.character-turnaround-prompt.v1', '已有的人物预设')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.locator('.oxlyc-library-heading__title').waitFor()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '文件与保存', exact: true }).waitFor()
  await app.evaluate(() => { global.__settingsNativeIpc = [] })
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).click()
  await page.locator('.model-service-list').getByRole('button', { name: /^桌面集成测试平台/ }).waitFor()
  assert.match(await page.locator('.model-service-option').first().textContent(), /桌面集成测试平台/)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(output, 'ai-dark.png') })
  const calls = await app.evaluate(() => global.__settingsNativeIpc)
  assert.equal(calls.filter(call => call.channel === 'oxlyc:model-catalog:settings-snapshot').length, 1)
  assert.deepEqual(calls.filter(call => call.mode === 'sync' && /model-catalog:(?:vendors:list|models:list|mappings:list|vendor-api-key:)|capability:mcp-info$/.test(call.channel)), [])
  assert.equal(calls.filter(call => /vendor-api-key:/.test(call.channel)).length, 0)
  assert.equal(calls.filter(call => call.channel === 'oxlyc:hermes:probe').length, 0)
  const metadata = await page.evaluate(async () => {
    const data = await window.oxlycDesktop.modelCatalog.settingsSnapshot()
    return { fields: Object.keys(data).sort(), count: data.models.filter(model => model.vendorKey === 'studio-test').length, secretLeaked: JSON.stringify(data).includes('isolated-fake-key') }
  })
  assert.deepEqual(metadata, { fields: ['mappings', 'models', 'vendors'], count: 300, secretLeaked: false })
  await page.getByRole('button', { name: /^桌面集成测试平台/ }).click()
  await page.getByRole('checkbox', { name: /测试模型 1$/ }).click()
  await page.waitForFunction(() => document.querySelector('[role="checkbox"][aria-label$="测试模型 1"]')?.getAttribute('aria-checked') === 'false')
  await page.waitForFunction(async () => (await window.oxlycDesktop.modelCatalog.settingsSnapshot()).models.find(model => model.modelKey === 'fixture-0')?.enabled === false)
  await expect.poll(() => {
    const onDisk = JSON.parse(fs.readFileSync(path.join(userData, 'model-catalog.json'), 'utf8'))
    return onDisk.models.find(model => model.modelKey === 'fixture-0')?.enabled
  }, { message: 'Real IPC must persist model changes' }).toBe(false)
  await page.getByRole('tab', { name: '通用', exact: true }).click()
  await page.locator('[data-interface-scale-settings] [data-interface-scale="system"]:checked').waitFor()
  assert.equal(await page.getByRole('tab', { name: '自动化与权限', exact: true }).count(), 0)
  assert.equal(await page.getByRole('tab', { name: '创作预设', exact: true }).count(), 0)
  const row = page.locator('[data-settings-section="creation-presets"]')
  await row.getByRole('button', { name: '人物三视图' }).click()
  const prompt = page.getByRole('dialog', { name: '人物三视图提示词' })
  const editor = prompt.getByRole('textbox')
  await expect(editor).toHaveValue('已有的人物预设')
  await editor.fill('新的人物预设')
  await prompt.getByRole('button', { name: '保存', exact: true }).click()
  await prompt.waitFor({ state: 'hidden' })
  assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.creation-presets.character-turnaround-prompt.v1')), '新的人物预设')
  assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.creation-presets.scene-turnaround-prompt.v1')), null)
  await row.scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'three-view-settings.png') })
  const notifications = page.getByRole('switch', { name: '批量生成完成时系统通知', exact: true })
  const sound = page.getByRole('switch', { name: '批量生成完成提示音', exact: true })
  await page.waitForFunction(() => {
    const input = document.querySelector('[aria-label="批量生成完成时系统通知"]')
    return input && !input.disabled
  })
  assert.equal(await notifications.isChecked(), false, 'Migration preserves disabled system notifications')
  assert.equal(await sound.isChecked(), false, 'Migration preserves muted sound')
  assert.equal(fs.existsSync(legacySettingsPath), false, 'Obsolete policy file is removed only after migration')
  const notificationSettingsPath = path.join(userData, 'notifications.json')
  assert.deepEqual(JSON.parse(fs.readFileSync(notificationSettingsPath, 'utf8')), { systemNotifications: false, notificationSound: false })
  await notifications.focus()
  await notifications.press('Space')
  await page.waitForFunction(() => document.querySelector('[aria-label="批量生成完成时系统通知"]').checked)
  assert.deepEqual(JSON.parse(fs.readFileSync(notificationSettingsPath, 'utf8')), { systemNotifications: true, notificationSound: false })
  await notifications.locator('..').scrollIntoViewIfNeeded()
  await page.screenshot({ path: path.join(output, 'general-dark.png') })
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'AI 运行环境', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('#settings-agent-runtime-title') !== null)
  assert.equal(await page.getByText('仅发送当前任务需要的素材', { exact: true }).count(), 0)
  await page.getByRole('tab', { name: '通用', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('[aria-label="批量生成完成时系统通知"]')?.checked)
  assert.equal(await sound.isChecked(), false)
  await page.getByRole('dialog', { name: '设置', exact: true }).locator('header').getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedUserData: userData, models: metadata.count, initialSettingsCalls: calls }, null, 2))
  console.log('PASS: production Electron app opens settings, reads one asynchronous catalog snapshot, avoids unchanged credential writes/runtime probes, and persists model toggles. No renderer errors.')
} finally { await app.close() }
