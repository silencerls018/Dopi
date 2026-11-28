import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.join(root, '.artifacts/model-selection'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'model-selection-'))
fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(path.join(output,'main.log'),'')
await build({ entryPoints: ['tests/ux/model-selection.fixture.tsx'], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false }) },
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' } })
const server = http.createServer((req, res) => {
  const file = { '/bundle.js': ['bundle.js', 'text/javascript'], '/bundle.css': ['bundle.css', 'text/css'] }[req.url]
  if (file) { res.writeHead(200, { 'content-type': file[1] }); res.end(fs.readFileSync(path.join(output, file[0]))); return }
  if (req.url === '/style.css') { res.writeHead(200, { 'content-type': 'text/css' }); res.end(fs.readFileSync(path.join(root, 'public/tailwind.generated.css'))); return }
  res.end('<!doctype html><html><head><meta charset="UTF-8"><link rel="stylesheet" href="/style.css"><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>')
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, `
const {app,ipcMain,BrowserWindow}=require('electron');
ipcMain.on('oxlyc:i18n:get-system-locale',event=>{event.returnValue={ok:true,value:'zh-CN'}});
global.fixture={calls:{},batches:[],delay:0,fail:false};
const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,fn)=>handle(channel,async(...args)=>{
  global.fixture.calls[channel]=(global.fixture.calls[channel]||0)+1;
  if(channel==='oxlyc:model-catalog:models:set-enabled-async'){
    global.fixture.batches.push(args[1]);if(global.fixture.delay)await new Promise(resolve=>setTimeout(resolve,global.fixture.delay));
    if(global.fixture.fail)throw new Error('模拟保存失败');
  }return fn(...args);
});
global.fetch=()=>{throw new Error('Selection must not call providers')};
const catalog=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/catalogStore.js'))});global.catalog=catalog;
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/settingsIpc.js'))}).registerModelSettingsIpc(()=>{throw new Error('Selection must not restart BOTs')});
ipcMain.handle('oxlyc:dreamina:status',()=>null);
ipcMain.handle('oxlyc:capability:mcp-info-async',()=>null);
ipcMain.handle('oxlyc:proxy:get',()=>({status:{mode:'off',customUrl:'',activeUrl:'',unsupported:'',source:''}}));
ipcMain.on('oxlyc:model-catalog:model:upsert',()=>{throw new Error('Synchronous per-model writes are forbidden')});
app.whenReady().then(()=>{
  catalog.mutateCatalog(tx=>{
    tx.upsertVendor({key:'runninghub',name:'RunningHub',enabled:true,baseUrlHint:'https://www.runninghub.cn/openapi/v2',authType:'bearer'});
    tx.upsertApiKey('runninghub',{apiKey:'fixture-no-real-key',enabled:true});
    for(let i=0;i<1500;i++)tx.upsertModel({vendorKey:'runninghub',modelKey:'model-'+i,labelZh:'模型 '+i,kind:i<600?'image':i<1200?'video':'text',enabled:false,meta:{keep:'x'.repeat(2048)}});
    tx.upsertModel({vendorKey:'runninghub',modelKey:'locked',labelZh:'尚未适配',kind:'image',enabled:false,meta:{adapter:{state:'failed'}}});
    tx.upsertVendor({key:'custom',name:'Custom',enabled:true,baseUrlHint:'https://relay.example/v1',authType:'none'});
    for(let i=0;i<4;i++)tx.upsertModel({vendorKey:'custom',modelKey:'custom-'+i,labelZh:'自定义 '+i,kind:i<2?'image':'video',enabled:false});
  });
  const win=new BrowserWindow({show:false,width:1200,height:900,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.js'))},contextIsolation:true,nodeIntegration:false,sandbox:false}});win.loadURL('http://127.0.0.1:${server.address().port}');
});
`)
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(temp, 'data')}`], cwd: root,
    env: { ...process.env, OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_DISABLE_CAPABILITY_CORE: '1' } })
  app.process().stderr.on('data', data => fs.appendFileSync(path.join(output,'main.log'),data))
  const page = await app.firstWindow(), errors = []
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  const waitModels = async predicate => {
    const deadline = Date.now()+15000
    while(Date.now()<deadline){
      const rows = await page.evaluate(async () => (await window.oxlycDesktop.modelCatalog.listModelsAsync()).map(({vendorKey,modelKey,kind,enabled})=>({vendorKey,modelKey,kind,enabled})))
      if(predicate(rows))return
      await new Promise(resolve=>setTimeout(resolve,50))
    }
    throw new Error('Timed out waiting for saved model selection')
  }
  let region = page.getByRole('region', { name: 'RunningHub', exact: true })
  await region.getByRole('checkbox', { name: '图片：全选', exact: true }).waitFor()
  assert.equal(await region.locator('button[aria-pressed]').count(), 0, 'Collapsed categories must not mount thousands of chips')
  const before = await app.evaluate(() => ({ calls: { ...global.fixture.calls }, model: global.catalog.readCatalog().models.find(m=>m.modelKey==='model-0') }))
  await region.getByRole('button', { name: /^图片/ }).click()
  await app.evaluate(() => { global.fixture.delay = 750 })
  const clickMs = await region.getByRole('button', { name: '模型 0', exact: true }).evaluate(async button => {
    const start = performance.now(); button.click(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); return performance.now()-start
  })
  assert.equal(await region.getByRole('button', { name: '模型 0', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.ok(clickMs < 250, `Click-to-paint must not wait for storage: ${clickMs}ms`)
  assert.equal(await region.getByRole('checkbox', { name: '图片：全选', exact: true }).getAttribute('aria-checked'), 'mixed')
  await page.waitForTimeout(180)
  assert.equal(await app.evaluate(() => global.catalog.readCatalog().models.find(m=>m.modelKey==='model-0').enabled), false)
  await waitModels(rows=>rows.find(m=>m.modelKey==='model-0').enabled)
  await app.evaluate(() => { global.fixture.delay = 0 })
  const calls = await app.evaluate(() => global.fixture.calls)
  for (const key of ['oxlyc:model-catalog:settings-snapshot','oxlyc:dreamina:status','oxlyc:capability:mcp-info-async']) assert.equal(calls[key], before.calls[key], `${key} must not be refetched by toggling`)
  const baselineBatches = await app.evaluate(() => global.fixture.batches.length)
  await region.getByRole('checkbox', { name: '图片：全选', exact: true }).click()
  await waitModels(rows=>rows.filter(m=>m.vendorKey==='runninghub'&&m.kind==='image'&&m.enabled).length===600)
  assert.equal(await app.evaluate(() => global.fixture.batches.length), baselineBatches+1)
  const state = await app.evaluate(() => global.catalog.readCatalog())
  assert.equal(state.models.find(m=>m.modelKey==='locked').enabled,false)
  assert.ok(state.models.filter(m=>m.kind==='video').every(m=>!m.enabled))
  assert.deepEqual(state.models.find(m=>m.modelKey==='model-0').meta,before.model.meta)
  await region.getByRole('button', { name: /^图片/ }).click()
  await region.getByRole('checkbox', { name: '视频：全选', exact: true }).click()
  assert.equal(await region.getByRole('checkbox', { name: '视频：全选', exact: true }).getAttribute('aria-checked'), 'true')
  await page.getByRole('button', { name: '关闭面板测试', exact: true }).click()
  await waitModels(rows=>rows.filter(m=>m.vendorKey==='runninghub'&&m.kind==='video'&&m.enabled).length===600)
  await page.getByRole('button', { name: '接入卡测试', exact: true }).click()
  region = page.getByRole('region', { name: 'RunningHub', exact: true })
  await region.getByRole('checkbox', { name: '视频：全选', exact: true }).waitFor()
  assert.equal(await region.getByRole('checkbox', { name: '视频：全选', exact: true }).getAttribute('aria-checked'), 'true')
  await region.getByRole('checkbox', { name: '所有模型：全选', exact: true }).click()
  await waitModels(rows=>rows.filter(m=>m.vendorKey==='runninghub'&&m.enabled).length===1500)
  await region.getByRole('checkbox', { name: '所有模型：全选', exact: true }).click()
  await waitModels(rows=>rows.filter(m=>m.vendorKey==='runninghub'&&m.enabled).length===0)
  await page.screenshot({ path: path.join(output,'category-selection.png'), animations:'disabled' })
  await page.locator('.model-service-option').filter({ hasText: 'Custom' }).click()
  const custom = page.getByRole('region',{name:'Custom',exact:true})
  await custom.getByRole('checkbox',{name:'图片：全选',exact:true}).click()
  await waitModels(rows=>rows.filter(m=>m.vendorKey==='custom'&&m.kind==='image').every(m=>m.enabled))
  assert.equal(await custom.getByRole('checkbox',{name:'视频：全选',exact:true}).getAttribute('aria-checked'),'false')
  await page.getByRole('button', { name: '候选模型测试', exact: true }).click()
  assert.equal(await page.getByRole('checkbox',{name:'所有模型：全选',exact:true}).getAttribute('aria-checked'),'false')
  assert.equal(await page.locator('button[aria-pressed]').count(),0)
  await page.getByRole('checkbox',{name:'图片：全选',exact:true}).click()
  assert.equal(await page.getByRole('checkbox',{name:'视频：全选',exact:true}).getAttribute('aria-checked'),'false')
  await page.getByRole('button',{name:/^图片/}).click()
  await page.getByRole('button',{name:'candidate-0',exact:true}).click()
  assert.equal(await page.getByRole('checkbox',{name:'图片：全选',exact:true}).getAttribute('aria-checked'),'mixed')
  await page.getByPlaceholder('搜索模型 id…').fill('candidate-1999')
  await page.getByRole('checkbox',{name:'视频：全选',exact:true}).click()
  await page.getByText('已选 1000 / 共 2000',{exact:true}).waitFor()
  await page.evaluate(() => window.selectionFixture.locale('en'))
  await page.setViewportSize({width:390,height:780})
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({path:path.join(output,'english-narrow.png'),animations:'disabled'})
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'result.json'),JSON.stringify({passed:true,realElectron:true,realOnboardingDrawer:true,catalogModels:1505,pickerModels:2000,clickToPaintMs:clickMs,synchronousSelectionWrites:0,paidGeneration:false},null,2))
  console.log('PASS: real settings drawer + preload + atomic batch writes; 1505 catalog models / 2000 candidates; independent tri-state category selection, collapsed DOM, immediate response during blocked storage, no status rescans, close flush, persistence, locked adapter protection, English/narrow.',{clickToPaintMs:clickMs})
} catch(error) {
  if(fs.existsSync(path.join(output,'main.log')))console.log(fs.readFileSync(path.join(output,'main.log'),'utf8').slice(-5000))
  if(app){const page=app.windows()[0];console.log((await page.locator('body').innerText().catch(()=>'' )).slice(0,2500));await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{})}
  throw error
} finally {if(app)await app.close();server.close()}
