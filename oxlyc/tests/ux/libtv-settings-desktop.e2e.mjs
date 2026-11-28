// Production renderer/preload/main and real persistence; only the remote CLI and browser launch are simulated.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-libtv-desktop-'))
const userData = path.join(temp, 'user-data')
const home = path.join(temp, 'home')
const output = path.join(root, '.artifacts/libtv-settings-desktop')
for (const dir of [userData, output, path.join(home, '.libtv')]) fs.mkdirSync(dir, { recursive: true })
const bindingPath = path.join(home, '.libtv', 'oxlyc-canvases.json')
fs.writeFileSync(bindingPath, JSON.stringify({ 'account:fixture': { uuid: 'original', name: '原有画布' } }))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow,shell}=require('electron');
require('node:os').homedir=()=>${JSON.stringify(home)};
app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};
app.on('browser-window-created',(_event,win)=>win.hide());
global.__libtvFixture={calls:[],opened:[],rows:[{uuid:'original',name:'原有画布'}]};
shell.openExternal=async url=>{global.__libtvFixture.opened.push(url)};
const processApi=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/libtvProcess.js'))});
processApi.resolveLibtvBin=()=>'isolated-fixture';
processApi.runLibtvCli=async args=>{
 const f=global.__libtvFixture; f.calls.push(args); let value;
 if(args[0]==='--version')return {code:0,stdout:'1.1.3',stderr:''};
 if(args[0]==='account')value={activeAccount:{accountId:'fixture'},user:{name:'验证账号'}};
 else if(args[0]==='model')value={matches:[]};
 else if(args[1]==='list')value={projectMetaList:f.rows};
 else if(args[1]==='create'){value={uuid:'created',name:args[2]};f.rows.push(value)}
 else if(args[1]==='update'){f.rows.find(row=>row.uuid===args[2]).name=args[4];value={ok:true}}
 else throw new Error('Unexpected CLI request '+JSON.stringify(args));
 return {code:0,stdout:JSON.stringify(value),stderr:''};
};
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/libtvRelease.js'))}).getLibtvRelease=async()=>({version:'1.1.3'});
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/libtvMcpAuth.js'))}).libtvMcpStatus=async()=>({authorized:false,enabled:false,connected:false,pending:false,toolCount:0,message:''});
const handle=ipcMain.handle.bind(ipcMain);
ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{
 if(channel==='oxlyc:dreamina:status')return {installed:false,loggedIn:false};
 if(/^oxlyc:(qoder|workbuddy|codex|antigravity)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[]};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
global.__ensureLibtvCanvas=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/libtvCanvasBinding.js'))}).ensureLibtvCanvas;
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
try {
  const page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: 'LibTV 设置集成测试' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'LibTV 账号', exact: true }).click()
  await page.getByRole('heading', { name: '原有画布', exact: true }).waitFor()
  assert.equal(await app.evaluate(() => global.__libtvFixture.calls.some(args => args[1] === 'create')), false)
  await page.getByRole('button', { name: '新建画布', exact: true }).click()
  await page.getByLabel('新画布名称', { exact: true }).fill('桌面验证 · 第一幕')
  await page.getByRole('button', { name: '创建并使用', exact: true }).click()
  await page.getByRole('heading', { name: '桌面验证 · 第一幕', exact: true }).waitFor()
  await page.getByRole('button', { name: '修改画布名称', exact: true }).click()
  await page.locator('#libtv-canvas-name').fill('桌面验证 · 定稿')
  await page.getByRole('button', { name: '保存名称', exact: true }).click()
  await page.getByRole('heading', { name: '桌面验证 · 定稿', exact: true }).waitFor()
  await page.getByRole('button', { name: '打开当前画布', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已在浏览器中打开' }).waitFor()
  assert.deepEqual(await app.evaluate(() => global.__libtvFixture.opened), ['https://www.liblib.tv/canvas?projectId=created'])
  const stored = JSON.parse(fs.readFileSync(bindingPath, 'utf8'))
  assert.equal(stored['account:fixture'].uuid, 'created')
  assert.equal(stored['account:fixture'].name, '桌面验证 · 定稿')
  assert.equal(stored['account:fixture'].previous[0].uuid, 'original')
  const generationCanvas = await app.evaluate(async () => global.__ensureLibtvCanvas())
  assert.equal(generationCanvas, 'created')
  await page.getByLabel('切换画布', { exact: true }).selectOption('original')
  await page.getByRole('heading', { name: '原有画布', exact: true }).waitFor()
  assert.equal(JSON.parse(fs.readFileSync(bindingPath, 'utf8'))['account:fixture'].uuid, 'original')
  assert.equal(await app.evaluate(async () => global.__ensureLibtvCanvas()), 'original')
  await page.getByLabel('切换画布', { exact: true }).selectOption('created')
  await page.getByRole('heading', { name: '桌面验证 · 定稿', exact: true }).waitFor()
  assert.equal(await app.evaluate(async () => global.__ensureLibtvCanvas()), 'created')
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: path.join(output, 'native-libtv-dark.png') })
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: 'API 与模型', exact: true }).click()
  await page.locator('[data-settings-section="model-api"]').waitFor()
  await page.getByRole('tab', { name: '账号登录', exact: true }).click()
  await page.getByRole('tab', { name: 'LibTV 账号', exact: true }).click()
  await page.getByRole('heading', { name: '桌面验证 · 定稿', exact: true }).waitFor()
  assert.deepEqual(errors, [])
  const calls = await app.evaluate(() => global.__libtvFixture.calls)
  assert.equal(calls.some(args => args.includes('--run')), false)
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, isolatedHome: home, generationCanvas, stored, calls, errors, remote: 'simulated', paidGeneration: false }, null, 2))
  console.log('PASS: production Electron UI + preload + IPC + canvas persistence + generation target + browser URL; remote CLI simulated; no user data or paid models touched')
} finally { await app.close() }
