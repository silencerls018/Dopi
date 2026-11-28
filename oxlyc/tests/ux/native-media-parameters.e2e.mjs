// Real production Electron UI + task pipeline. Native execution is intercepted after parameter validation.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-media-parameters-ui-')), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/native-media/parameters/ui')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
const base=${JSON.stringify(path.join(root, 'dist-electron'))};
const inv=require(base+'/ai/nativeMedia/inventory.js');
const {applyNativeImageSchema}=require(base+'/ai/nativeMedia/parameterDiscovery.js');
inv.mediaEntry=()=>({hostExe:'native-test',installDir:'.'});inv.mediaLogin=async()=>({installed:true,loggedIn:true});inv.nativeVersion=async()=>'9.0.0';
inv.nativeMediaModels=async(provider,kind)=>kind!=='image'?[]:[applyNativeImageSchema(provider,{id:'default',name:'平台默认',modes:provider==='qoder'?['text_to_image']:['text_to_image','image_edit'],resolvedModels:provider==='workbuddy'?{text_to_image:'hunyuan-image-alpha',image_edit:'hunyuan-image-alpha-edit'}:undefined},provider==='qoder'?{sizes:['1024x1024','1536x1024','1024x1536']}:provider==='workbuddy'?{workbuddy:true,sizes:['1024x1024','1536x1024']}:provider==='codex'?{transparent:true}:{ratios:['1:1','16:9','9:16']},'native-schema-fixture'),...(provider==='workbuddy'?[applyNativeImageSchema(provider,{id:'gpt-image-fixture',name:'可选画质模型',modes:['text_to_image']},{workbuddy:true,sizes:['1024x1024']},'native-schema-fixture')]:[])];
global.__nativeCalls=[];
require(base+'/ai/nativeMedia/worker.js').runNativeMedia=async(input)=>{global.__nativeCalls.push({provider:input.provider,parameters:input.parameters,model:input.model,prompt:input.prompt});throw Error(input.provider==='qoder'?'原生输出为 1264x848，与所选分辨率 1536x1024 不一致；已保留原始结果，请勿重复提交。':'TEST_NATIVE_EXECUTION_CAPTURED')};
require(base+'/catalog/codexCli.js').startCodexImageOperation=async(input)=>{global.__nativeCalls.push({provider:'codex',params:input.params});throw Error('TEST_NATIVE_EXECUTION_CAPTURED')};
require(base+'/main.js');
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${userData}`], cwd: root, env })
let page
const errors = [], captures = []
try {
  page = await app.firstWindow(); page.setDefaultTimeout(20000); page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(async () => {
    for (const provider of ['qoder','workbuddy','codex','antigravity']) await window.oxlycDesktop.nativeMedia.setEnabled(provider, 'image', true)
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const node = { id:'parameter-test-node', kind:'image', categoryId:'shots', title:'原生参数验收', position:{x:250,y:200}, size:{width:420,height:240}, prompt:'A small orange boat', references:[], history:[], status:'idle',
      meta:{ modelKey:'qoder-native-image/default', vendor:'qoder-native-image', modelVendor:'qoder-native-image', nativeMedia:{provider:'qoder',kind:'image',model:'default',modes:['text_to_image']} } }
    window.oxlycDesktop.projects.create({id:'native-parameters',name:'原生参数验收',version:2,payload:{generationCanvas:{nodes:[node],edges:[],groups:[],selectedNodeIds:[node.id]}}})
    location.hash='/studio?projectId=native-parameters'
  })
  await page.reload()
  const node = page.locator('[data-node-id="parameter-test-node"]'); await node.waitFor(); await node.click()
  const chooseModel = async text => {
    await node.getByRole('button', {name:'模型',exact:true}).click()
    await page.getByRole('option').filter({hasText:text}).first().click()
  }
  const panel = async advanced => {
    const dialog = page.getByRole('dialog', {name:advanced?'高级设置':'生成参数面板',exact:true})
    for(let attempt=0;attempt<3;attempt++) {
      await node.getByRole('button', {name:advanced?'高级设置':'生成参数',exact:true}).click()
      try {await dialog.waitFor({timeout:2500}); return dialog} catch { /* The initial catalog sync can remount an inactive composer. */ }
    }
    await dialog.waitFor(); return dialog
  }
  const generate = async () => {
    await page.keyboard.press('Escape')
    const before = await app.evaluate(() => global.__nativeCalls.length)
    await node.getByRole('button', {name:'生成素材',exact:true}).click()
    for (let i=0;i<100;i++) {
      const call = await app.evaluate((_, index) => global.__nativeCalls[index], before)
      if (call) { captures.push(call); return call }
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    throw Error('Selected UI parameters never reached native execution: '+await node.innerText())
  }
  let dialog = await panel(false)
  await dialog.getByRole('button',{name:'1536x1024',exact:true}).click()
  await page.screenshot({path:path.join(output,'qoder.png')})
  assert.deepEqual((await generate()).parameters,{size:'1536x1024'})
  await node.getByText('所选参数未通过核验',{exact:true}).waitFor()
  assert.match(await node.innerText(), /重新生成可能再次消耗额度/)
  await page.screenshot({path:path.join(output,'qoder-mismatch.png')})
  await chooseModel('WorkBuddy · 平台默认')
  dialog = await panel(false); await dialog.getByLabel('分辨率',{exact:true}).fill('1536x1024')
  assert.equal(await dialog.getByLabel('分辨率',{exact:true}).getAttribute('list') !== null,true)
  await page.keyboard.press('Escape'); dialog = await panel(true)
  assert.equal(await dialog.getByRole('group',{name:'画质',exact:true}).count(),0)
  await dialog.getByRole('group',{name:'提示词优化',exact:true}).getByRole('button',{name:'关闭',exact:true}).click()
  await page.screenshot({path:path.join(output,'workbuddy.png')})
  assert.deepEqual((await generate()).parameters,{size:'1536x1024',revise:false})
  await chooseModel('Codex')
  dialog = await panel(true); await dialog.getByRole('button',{name:'透明',exact:true}).click()
  await page.screenshot({path:path.join(output,'codex.png')})
  const codex = await generate(); assert.equal(codex.params.native_transparent_background,true); assert.equal(codex.params.native_revise,undefined)
  await chooseModel('Antigravity')
  dialog = await panel(false); await dialog.getByRole('button',{name:'16:9',exact:true}).click()
  await page.screenshot({path:path.join(output,'antigravity.png')})
  assert.deepEqual((await generate()).parameters,{AspectRatio:'16:9'})
  await chooseModel('可选画质模型')
  dialog = await panel(false); await dialog.getByRole('button',{name:/^高(?: - high)?$/,exact:true}).click()
  assert.deepEqual((await generate()).parameters,{size:'1024x1024',quality:'high'})
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,noNativeGeneration:true,temp,captures},null,2))
  console.log('PASS: all four native parameter UIs reach the production submission path with typed values; model changes remove stale fields')
} catch(error) {
  if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{});fs.writeFileSync(path.join(output,'failure.txt'),await page.locator('body').innerText().catch(()=>''))}
  fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),errors,temp,captures},null,2));throw error
} finally {await app.close()}
