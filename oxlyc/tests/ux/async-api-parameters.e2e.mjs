// Isolated production Electron UI. All provider requests are intercepted; no real key or paid call.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-async-api-ui-')), userData = path.join(temp, 'user-data')
const output = path.join(root, '.artifacts/api-onboarding-audit-20261021/ui')
fs.mkdirSync(userData, { recursive: true }); fs.mkdirSync(output, { recursive: true })
const now = new Date().toISOString()
const vendor = { key: 'apimart', name: 'APIMart fixture', baseUrlHint: 'https://api.apimart.ai', enabled: true, authType: 'bearer', createdAt: now, updatedAt: now }
const models = ['midjourney', 'gpt-image-2.5-ext'].map(modelKey => ({ vendorKey: 'apimart', modelKey, modelAlias: modelKey, labelZh: modelKey, kind: 'image', enabled: true, meta: { adapter: { state: 'failed' } }, createdAt: now, updatedAt: now }))
fs.writeFileSync(path.join(userData, 'model-catalog.json'), JSON.stringify({ version: 8, vendors: [vendor], models, mappings: [], apiKeysByVendor: { apimart: { vendorKey: 'apimart', enabled: true, enc: 'plain', apiKey: 'fixture-not-a-real-key', createdAt: now, updatedAt: now } } }))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,BrowserWindow}=require('electron');app.setAppPath(${JSON.stringify(root)});
app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');
BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});
global.__apiCalls=[];
global.fetch=async(url,init={})=>{
  const target=new URL(String(url)), method=init.method||'GET';
  if(target.hostname==='api.apimart.ai'){
    global.__apiCalls.push({path:target.pathname,method,body:typeof init.body==='string'?JSON.parse(init.body):null,headers:init.headers});
    if(method==='POST') return new Response(JSON.stringify({data:[{task_id:'task_fixture_'+global.__apiCalls.length,status:'submitted'}]}),{status:200});
    if(target.pathname.includes('/tasks/')) return new Response(JSON.stringify({data:{id:target.pathname.split('/').pop(),status:'completed',result:{images:[{url:[0,1,2,3].map(i=>'https://cdn.fixture.test/result-'+i+'.png')}]}}}),{status:200});
    if(target.pathname.endsWith('/models')) return new Response(JSON.stringify({data:${JSON.stringify(models.map(m => ({ id: m.modelKey, category: 'image' })))}}),{status:200});
  }
  if(target.hostname==='cdn.fixture.test') return new Response(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6fsAAAAASUVORK5CYII=','base64'),{status:200,headers:{'content-type':'image/png'}});
  throw Error('E2E_EXTERNAL_NETWORK_BLOCKED: '+target.hostname);
};
require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))});
`)
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'unconfigured-python.exe') }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry, '--user-data-dir='+userData], cwd: root, env })
let page
const errors = []
try {
  page = await app.firstWindow(); page.setDefaultTimeout(15000); page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await page.evaluate(() => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key,'seen')
    const node = { id:'api-parameter-node', kind:'image', categoryId:'shots', title:'API 参数验收', position:{x:250,y:200}, size:{width:420,height:240}, prompt:'An orange boat', references:[], history:[], status:'idle',
      meta:{modelKey:'midjourney',vendor:'apimart',modelVendor:'apimart',generationVariantCount:4} }
    window.oxlycDesktop.projects.create({id:'api-parameters',name:'API 参数验收',version:2,payload:{generationCanvas:{nodes:[node],edges:[],groups:[],selectedNodeIds:[node.id]}}})
    location.hash='/studio?projectId=api-parameters'
  })
  await page.reload()
  const node = page.locator('[data-node-id="api-parameter-node"]'); await node.waitFor(); await node.click()
  const panel = async advanced => {
    const dialog = page.getByRole('dialog',{name:advanced?'高级设置':'生成参数面板',exact:true})
    for(let i=0;i<3;i++) { await node.getByRole('button',{name:advanced?'高级设置':'生成参数',exact:true}).click(); try { await dialog.waitFor({timeout:2500}); return dialog } catch {} }
    await dialog.waitFor(); return dialog
  }
  let dialog = await panel(false)
  assert.match(await dialog.innerText(), /每次 4 张/)
  await dialog.getByRole('button',{name:'16:9',exact:true}).click()
  await dialog.getByRole('button',{name:'自定义',exact:true}).click()
  await dialog.getByLabel('比例 / 尺寸：自定义',{exact:true}).fill('7:4')
  await dialog.getByRole('button',{name:'16:9',exact:true}).click()
  await page.screenshot({path:path.join(output,'mj-ratios.png')})
  await page.keyboard.press('Escape'); dialog = await panel(true)
  assert.match(await dialog.innerText(), /模型版本/); assert.match(await dialog.innerText(), /生成速度/); assert.match(await dialog.innerText(), /风格化/)
  await dialog.getByRole('button',{name:'6.1',exact:true}).click()
  await dialog.getByRole('button',{name:'fast',exact:true}).click()
  const stylize = dialog.getByRole('slider',{name:'风格化',exact:true})
  await stylize.focus(); await page.keyboard.press('End')
  assert.equal(await stylize.getAttribute('aria-valuenow'),'1000')
  await dialog.getByRole('button',{name:'风格化：恢复默认',exact:true}).click()
  assert.equal(await stylize.getAttribute('aria-valuetext'),'服务商默认')
  await stylize.focus(); await page.keyboard.press('Home')
  assert.equal(await stylize.getAttribute('aria-valuenow'),'0')
  await stylize.focus(); await page.keyboard.press('End')
  assert.match(await dialog.innerText(), /未返回实际种子时无法显示或复用/)
  await dialog.getByRole('radio',{name:'固定',exact:true}).click()
  await dialog.getByLabel('种子',{exact:true}).fill('42')
  await page.screenshot({path:path.join(output,'mj-advanced.png')})
  await page.keyboard.press('Escape')
  await node.getByRole('button',{name:'生成素材',exact:true}).click()
  await page.waitForFunction(() => document.querySelector('[data-node-id="api-parameter-node"]')?.textContent?.includes('下载') || document.querySelector('[data-node-id="api-parameter-node"] img'))
  let calls = await app.evaluate(() => global.__apiCalls)
  const create = calls.find(call => call.method==='POST')
  assert.equal(create.path,'/v1/midjourney/generations')
  assert.equal(create.body.size,'16:9'); assert.equal(create.body.version,'6.1'); assert.equal(create.body.speed,'fast'); assert.equal(Number(create.body.stylize),1000)
  assert.equal(create.body.seed,42); assert.ok(!('n' in create.body))
  assert.equal(calls.filter(call=>call.method==='POST').length,1)
  await page.getByRole('button',{name:'适应视图',exact:true}).click()
  dialog = await panel(true)
  assert.match(await dialog.innerText(), /上次提交的种子：42/)
  await dialog.getByRole('radio',{name:'随机',exact:true}).click()
  await dialog.getByRole('button',{name:'复用这个种子',exact:true}).click()
  assert.equal(await dialog.getByLabel('种子',{exact:true}).inputValue(),'42')
  await dialog.getByRole('radio',{name:'随机',exact:true}).click()
  await page.keyboard.press('Escape')
  await node.getByRole('button',{name:'重新生成',exact:true}).click()
  await app.evaluate(async () => {
    for(let i=0;i<100;i++) {
      if(global.__apiCalls.filter(call=>call.method==='GET' && call.path.includes('/tasks/')).length===2) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error('Random seed task did not finish')
  })
  calls = await app.evaluate(() => global.__apiCalls)
  assert.equal(calls.filter(call=>call.method==='POST').length,2)
  assert.ok(!('seed' in calls.filter(call=>call.method==='POST')[1].body))
  dialog = await panel(true)
  await dialog.getByRole('button',{name:'复用这个种子',exact:true}).waitFor({state:'hidden'})
  await page.keyboard.press('Escape')
  await node.getByRole('button',{name:'模型',exact:true}).click()
  await page.getByRole('option').filter({hasText:'gpt-image-2.5-ext'}).first().click()
  dialog = await panel(false)
  assert.match(await dialog.innerText(),/4K/)
  await dialog.getByRole('button',{name:'4K',exact:true}).click()
  await page.screenshot({path:path.join(output,'gpt-parameters.png')})
  await page.keyboard.press('Escape'); dialog = await panel(true)
  assert.match(await dialog.innerText(),/sunburst/)
  await dialog.getByRole('button',{name:'sunburst',exact:true}).click()
  await page.keyboard.press('Escape')
  await node.getByRole('button',{name:'重新生成',exact:true}).click()
  await app.evaluate(async () => {
    for(let i=0;i<100;i++) {
      if(global.__apiCalls.filter(call=>call.method==='POST').length===3) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error('Ext UI did not submit')
  })
  calls = await app.evaluate(() => global.__apiCalls)
  const extCreate = calls.filter(call=>call.method==='POST')[2]
  assert.equal(extCreate.path,'/v1/images/generations'); assert.equal(extCreate.body.version,'sunburst'); assert.equal(extCreate.body.resolution,'4K')
  assert.ok(!('stylize' in extCreate.body)); assert.ok(!('quality' in extCreate.body))
  // Finish this mocked task before measuring configuration-only network traffic.
  await app.evaluate(async () => {
    const taskId = 'task_fixture_'+(global.__apiCalls.findIndex(call=>call===global.__apiCalls.filter(item=>item.method==='POST')[2])+1)
    for(let i=0;i<100;i++) {
      if(global.__apiCalls.some(call=>call.path==='/v1/tasks/'+taskId)) return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw Error('Ext UI did not retrieve its task')
  })
  calls = await app.evaluate(() => global.__apiCalls)
  const before = calls.length
  const configured = await page.evaluate(async () => {
    const started=await window.oxlycDesktop.onboarding.adapterStart({vendorKey:'apimart',vendorName:'',baseUrl:'',apiKey:'',models:[{modelKey:'midjourney',kind:'image'}]})
    for(let i=0;i<50;i++){const result=await window.oxlycDesktop.onboarding.adapterGet({runId:started.run.id});if(['completed','failed'].includes(result.run.stage))return result.run;await new Promise(resolve=>setTimeout(resolve,100))}
    throw Error('Configuration did not finish')
  })
  assert.equal(configured.stage,'completed'); assert.ok(configured.models[0].modes.every(mode=>mode.state==='configured'))
  calls = await app.evaluate(() => global.__apiCalls)
  assert.equal(calls.length,before)
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({ok:true,realGenerationRequests:0,mockedRequests:calls,configured,errors},null,2))
  assert.deepEqual(errors,[])
  console.log('PASS: isolated Electron parameters, payload, query and no-spend configuration')
} catch(error) {
  if(page){await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{}); fs.writeFileSync(path.join(output,'failure-text.txt'),await page.locator('body').innerText().catch(()=>''))}
  throw error
} finally { await app.close() }
