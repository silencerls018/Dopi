// Real official CLI account status in isolated Electron. No generation or production settings changes.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-workbuddy-official-ui-'))
const userData = path.join(temp, 'data'), output = path.join(root, '.artifacts/workbuddy-official-ui')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(...args)=>{
 if(/^oxlyc:(qoder|codex|antigravity)-agent:status$/.test(channel))return {installed:false,loggedIn:false,enabled:false,running:false,models:[],model:''};
 if(channel==='oxlyc:native-media:status'&&args[1]!=='workbuddy')return {provider:args[1],version:'',capabilities:[]};
 return listener(...args);
});
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'missing-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
let app, page
const errors = []
async function start(createProject = false) {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env, timeout: 60000 })
  page = await app.firstWindow(); page.setDefaultTimeout(30000)
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  if (createProject) await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '官方 CLI 接入验证' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    location.hash = '/studio'
  })
  await page.reload()
  await page.getByRole('button', { name: '设置', exact: true }).click()
  await page.getByRole('tab', { name: '模型与服务', exact: true }).click()
  await page.getByRole('tab', { name: '账号登录', exact: true }).click()
}

try {
  await start(true)
  await page.locator('[data-account-login-settings]').getByRole('tab', { name: 'WorkBuddy', exact: true }).click()
  const panel = page.locator('[data-account-panel="workbuddy"]')
  await panel.getByRole('button', {name:'刷新检测与模型',exact:true}).click()
  await panel.getByText('登录可用，未开启',{exact:true}).waitFor({timeout:60000})
  await page.waitForFunction(() => !document.querySelector('#workbuddy-model-select')?.disabled)
  assert(await panel.getByText('通过官方 CodeBuddy CLI 登录同一账号', {exact:false}).isVisible())
  const options=await panel.locator('select').first().locator('option').allTextContents()
  assert(options.length>1,'Account model options missing')
  assert(options.some(value=>value.includes('Deepseek')||value.includes('DeepSeek')))
  await panel.locator('#workbuddy-reasoning-select').selectOption('max')
  await page.waitForFunction(() => !document.querySelector('#workbuddy-reasoning-select')?.disabled)
  assert.equal(await panel.locator('#workbuddy-reasoning-select').inputValue(),'max')
  assert.equal(await panel.getByText('安装包默认模型清单',{exact:false}).count(),0)
  await panel.screenshot({path:path.join(output,'official-account.png')})
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({passed:true,officialLoginReady:true,modelOptionCount:options.length,generationRequests:0,screenshot:path.join(output,'official-account.png')}))
} catch(error) {
  if(page)await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{})
  throw error
} finally {
  if(app)await app.close()
  if(path.dirname(path.resolve(temp))!==path.resolve(os.tmpdir()))throw Error('Unexpected test root')
  await fs.promises.rm(temp,{recursive:true,force:true}).catch(()=>{})
}
