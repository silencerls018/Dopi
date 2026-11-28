// Reopen an isolated live-run project: verify real imported pixels and persistence,
// without submitting a second generation.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import assert from 'node:assert/strict'
const require=createRequire(import.meta.url),root=process.cwd(),temp=process.argv[2]
if(!temp)throw Error('Pass the isolated native-media UI test directory')
const userData=path.join(temp,'user-data'),output=path.join(root,'.artifacts/native-media/canvas-live')
const entry=path.join(temp,'reopen.cjs')
fs.writeFileSync(entry,`const{app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_e,w)=>{w.hide();w.webContents.setBackgroundThrottling(false)});require(${JSON.stringify(path.join(root,'dist-electron/main.js'))});`)
const env={...process.env,OXLYC_E2E:'1',OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1',OXLYC_DISABLE_CAPABILITY_CORE:'1',OXLYC_ELECTRON_USER_DATA_DIR:userData,OXLYC_SETTINGS_DIR:userData,OXLYC_PROJECTS_DIR:path.join(temp,'projects'),HERMES_HOME:path.join(temp,'hermes'),OXLYC_HERMES_PYTHON:path.join(temp,'unconfigured-python.exe')}
delete env.ELECTRON_RUN_AS_NODE;delete env.VITE_DEV_SERVER_URL;delete env.OXLYC_DESKTOP_DEV
const app=await electron.launch({executablePath:require('electron'),args:[entry,`--user-data-dir=${userData}`],cwd:root,env})
try{
 const page=await app.firstWindow();page.setDefaultTimeout(30000);const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.waitForLoadState('domcontentloaded')
 await page.evaluate(()=>{location.hash='/studio'});await page.reload();await page.locator('[data-project-card]').first().click();await page.getByRole('button',{name:'画布',exact:true}).first().click()
 const painted=()=>page.waitForFunction(()=>[...document.querySelectorAll('.generation-canvas-v2-node canvas[data-natural-width]')].some(c=>Number(c.dataset.naturalWidth)>0))
 await painted();await page.getByText('正在准备你的画布',{exact:true}).waitFor({state:'hidden',timeout:60000});await page.screenshot({path:path.join(output,'canvas-node.png')})
 const pixels=await page.locator('.generation-canvas-v2-node canvas[data-natural-width]').first().evaluate(c=>({width:Number(c.dataset.naturalWidth),height:Number(c.dataset.naturalHeight),painted:!!c.getContext('2d').getImageData(Math.floor(c.width/2),Math.floor(c.height/2),1,1).data[3]}))
 assert(pixels.width>0&&pixels.height>0&&pixels.painted)
 await page.evaluate(async()=>{await window.oxlycDesktop.nativeMedia.setEnabled('workbuddy','image',false);window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))})
 await painted()
 const disabled=await page.evaluate(()=>window.oxlycDesktop.modelCatalog.listVendors().find(v=>v.key==='workbuddy-native-image').enabled);assert.equal(disabled,false)
 await page.evaluate(async()=>{await window.oxlycDesktop.nativeMedia.setEnabled('workbuddy','image',true);window.dispatchEvent(new CustomEvent('oxlyc-model-catalog-changed'))})
 await page.reload();await painted();await page.getByText('正在准备你的画布',{exact:true}).waitFor({state:'hidden',timeout:60000});assert.deepEqual(errors,[])
 fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,realNativeGeneration:true,reopened:true,regenerated:false,temp,pixels,errors},null,2));console.log('PASS actual native-generated image renders after app reopen; toggles preserve result',JSON.stringify(pixels))
}finally{await app.close()}
