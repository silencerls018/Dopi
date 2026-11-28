// Production settings/preload/catalog/canvas. Default uses deterministic native
// discovery; NATIVE_MEDIA_UI_LIVE=1 additionally spends quota on one WorkBuddy image.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const live = process.env.NATIVE_MEDIA_UI_LIVE === '1'
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-ui-')), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/native-media', live ? 'canvas-live' : 'canvas-controls')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
global.__nativeMediaFuture=false;
if(!${live}) {
 const inv=require(${JSON.stringify(path.join(root, 'dist-electron/ai/nativeMedia/inventory.js'))});
 inv.mediaEntry=()=>({hostExe:'native-test',installDir:'.'});inv.mediaLogin=async()=>({installed:true,loggedIn:true});inv.nativeVersion=async()=>'9.0.0';
 inv.nativeMediaModels=async(p,k)=>k==='video'&&!['qoder','workbuddy'].includes(p)?[]:[{id:'default',name:'平台默认（跟随原生更新）',modes:k==='image'?['text_to_image','image_edit']:['text_to_video','image_to_video']},...(global.__nativeMediaFuture&&p==='workbuddy'&&k==='image'?[{id:'future-image-v9',name:'未来图片模型 V9',modes:['text_to_image']}]:[])];
 const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,(...args)=>{
  if(/^oxlyc:(qoder|workbuddy|codex|antigravity)-agent:status$/.test(channel))return {installed:true,loggedIn:true,enabled:false,running:false,models:['auto'],model:'auto'};
  return listener(...args);
 });
}
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(30000)
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => window.oxlycDesktop.projects.create({ name: '原生媒体测试' }))
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN');localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1'])localStorage.setItem(key,'seen')
    location.hash='/studio'
  }); await page.reload()
  await page.locator('.oxlyc-library-heading__title').waitFor()
  await page.getByRole('button',{name:'设置',exact:true}).click()
  await page.getByRole('tab',{name:'模型与服务',exact:true}).click()
  await page.getByRole('tab',{name:'账号登录',exact:true}).click()
  const media = page.locator('[data-native-media="workbuddy"]')
  const imageToggle=media.getByLabel('使用 workbuddy 生成图片'),videoToggle=media.getByLabel('使用 workbuddy 生成视频')
  const switchTo=async(input,checked)=>{await input.waitFor({state:'attached'});const id=await input.getAttribute('id');await page.waitForFunction(id=>{const el=document.getElementById(id);return el&&!el.disabled},id);if(await input.isChecked()!==checked)await page.locator(`label[for="${id}"]`).click();await page.waitForFunction(({id,checked})=>document.getElementById(id)?.checked===checked,{id,checked})}
  await switchTo(imageToggle,true);await switchTo(videoToggle,true)
  assert.equal(await page.locator('[data-account-panel="workbuddy"]').getByLabel('启用 WorkBuddy',{exact:true}).isChecked(),false)
  await switchTo(imageToggle,false)
  assert.equal(await videoToggle.isChecked(),true)
  await switchTo(imageToggle,true)
  if(!live){ await app.evaluate(()=>{global.__nativeMediaFuture=true}); await media.getByRole('button',{name:'刷新媒体能力'}).click(); await media.getByText(/未来图片模型 V9/).waitFor() }
  await page.screenshot({path:path.join(output,'account-settings.png')})
  const catalog = await page.evaluate(()=>window.oxlycDesktop.modelCatalog.settingsSnapshot())
  assert.equal(catalog.vendors.find(v=>v.key==='workbuddy-native-image').enabled,true)
  assert.equal(catalog.vendors.find(v=>v.key==='workbuddy-native-video').enabled,true)
  if(!live)assert(catalog.models.some(m=>m.modelKey==='workbuddy-native-image/future-image-v9'))
  await page.getByRole('tab',{name:'Codex',exact:true}).click()
  await page.locator('[data-native-media="codex"]').getByText('尚未确认该平台提供可接入的原生视频工具').waitFor()
  assert.equal(await page.locator('[data-native-media="codex"]').getByLabel('使用 codex 生成视频').isDisabled(),true)
  await page.getByRole('dialog',{name:'设置',exact:true}).getByRole('button',{name:'关闭',exact:true}).click()
  await page.locator('[data-project-card]').first().click()
  await page.getByRole('button',{name:'画布',exact:true}).first().click()
  const stage=page.locator('.generation-canvas-v2__stage');await stage.waitFor()
  await page.getByText('+ 新建画面',{exact:true}).click()
  const composer=page.locator('.generation-canvas-v2-node__composer-card').first();await composer.waitFor()
  await page.locator('.generation-canvas-v2-node').first().getByLabel('模型',{exact:true}).click()
  await page.getByRole('option',{name:/WorkBuddy.*平台默认/}).first().click()
  if(live){
    await composer.locator('.generation-canvas-v2-node__prompt-input').fill('A tiny orange paper boat on a pale blue background, simple illustration, no text.')
    await composer.getByRole('button',{name:'生成素材',exact:true}).click()
    await page.waitForFunction(()=>[...document.querySelectorAll('.generation-canvas-v2-node canvas[data-natural-width]')].some(canvas=>Number(canvas.dataset.naturalWidth)>0),{},{timeout:240000})
  }
  await page.screenshot({path:path.join(output,'canvas-node.png')})
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,live,temp,errors,models:catalog.models.filter(m=>m.vendorKey==='workbuddy-native-image').map(m=>m.modelKey)},null,2))
  console.log('PASS native media settings and canvas',JSON.stringify({live,temp}))
} catch(error){ if(page) {await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''))}throw error }
finally{await app.close()}
