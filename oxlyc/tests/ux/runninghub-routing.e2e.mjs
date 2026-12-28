import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.join(root, '.artifacts/runninghub-routing'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-routing-desktop-'))
fs.mkdirSync(output, { recursive: true })
await build({ entryPoints: ['tests/ux/runninghub-routing.fixture.tsx'], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': JSON.stringify({ MODE: 'production', PROD: true, DEV: false }) },
  loader: { '.woff2': 'dataurl', '.woff': 'dataurl', '.png': 'dataurl', '.svg': 'dataurl' } })
await build({ entryPoints: ['tests/fixtures/runninghubRoutingFixture.ts'], outfile: path.join(output, 'seed.cjs'), bundle: true, platform: 'node', format: 'cjs' })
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
const catalog=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/catalogStore.js'))});
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/settingsIpc.js'))}).registerModelSettingsIpc(()=>{});
for(const [channel,method] of Object.entries({'vendors:list':'listModelCatalogVendors','models:list':'listModelCatalogModels','mappings:list':'listModelCatalogMappings','health':'getModelCatalogHealth'}))ipcMain.on('oxlyc:model-catalog:'+channel,(event,...args)=>{event.returnValue={ok:true,value:catalog[method](...args)}});
ipcMain.handle('oxlyc:model-catalog:mappings:list-async',(_,params)=>catalog.listModelCatalogMappings(params));
global.fixture={requests:[]};
require(${JSON.stringify(path.join(root, 'dist-electron/hardenedFetch.js'))}).hardenedFetch=async(url)=>{if(url!=='https://www.runninghub.cn/uc/openapi/accountStatus')throw new Error('Unexpected network');return {status:200,bytes:Buffer.from(JSON.stringify({code:0,data:{apiType:'NORMAL'}}))}};
global.fetch=async(url,init)=>{if(!String(url).startsWith('https://www.runninghub.cn/openapi/v2/youchuan/'))throw new Error('Unexpected network: '+url);global.fixture.requests.push({url,body:JSON.parse(init.body)});return global.fixture.deny ? Response.json({errorCode:'1014',errorMessage:'Access Denied: Standard Model API is restricted to Enterprise-Shared API Keys only.'}) : Response.json({taskId:'fixture-'+global.fixture.requests.length,status:'RUNNING'})};
ipcMain.handle('oxlyc:tasks:run',async(_,payload)=>{const {mintSpendGrant}=require(${JSON.stringify(path.join(root, 'dist-electron/spendGrant.js'))});payload.request.extras.grantId=mintSpendGrant({nodeIds:['target']});return require(${JSON.stringify(path.join(root, 'dist-electron/runtime.js'))}).runTask(payload)});
app.whenReady().then(()=>{
const {youchuanV82}=require(${JSON.stringify(path.join(output, 'seed.cjs'))});
const endpoint=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/runninghubSchema.js'))}).compileRunningHubEndpoint(youchuanV82);
const {RUNNINGHUB_QUERY_OP,RUNNINGHUB_STATUS_MAPPING}=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/runninghubShared.js'))});
endpoint.mode={...endpoint.mode,id:'edit',intent:'character',transportTaskKind:'image_edit'};
endpoint.create.body.imageUrl='{{request.extras.imageUrl}}';endpoint.create.body.sref='{{request.extras.sref}}';
catalog.mutateCatalog(tx=>{tx.upsertVendor({key:'runninghub',name:'RunningHub',enabled:true,authType:'bearer',baseUrlHint:'https://www.runninghub.cn/openapi/v2'});tx.upsertApiKey('runninghub',{apiKey:'fixture-not-real',enabled:true});tx.upsertModel({vendorKey:'runninghub',modelKey:youchuanV82.endpoint,kind:'image',enabled:true,labelZh:youchuanV82.name_cn,meta:{runninghubSchema:{version:1,modelKey:youchuanV82.endpoint,endpoints:[endpoint]}}});tx.upsertMapping({vendorKey:'runninghub',modelKey:youchuanV82.endpoint,taskKind:'image_edit',enabled:true,create:endpoint.create,query:RUNNINGHUB_QUERY_OP,statusMapping:RUNNINGHUB_STATUS_MAPPING})});
const win=new BrowserWindow({show:false,width:1100,height:800,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.js'))},contextIsolation:true,nodeIntegration:false,sandbox:false}});win.loadURL('http://127.0.0.1:${server.address().port}')});
`)
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(temp, 'data')}`], cwd: root,
    env: { ...process.env, OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_DISABLE_CAPABILITY_CORE: '1' } })
  const page = await app.firstWindow(), errors = []
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
  await page.waitForFunction(() => window.routingFixture?.snapshot().meta.runninghubSchema && window.routingFixture.taskKind() === 'text_to_image')
  const restored = await page.evaluate(() => window.routingFixture.snapshot())
  assert.equal(restored.prompt, '保留提示词：窗前的树')
  assert.equal(restored.meta.chaos, 42); assert.equal(restored.meta.aspectRatio, '16:9'); assert.equal(restored.meta.userCustomField, 'keep-me')
  await page.getByRole('button', { name: '模拟生成', exact: true }).click()
  await page.waitForFunction(() => window.routingFixture.snapshot().meta.runninghubSchema)
  await app.evaluate(async () => { for(let i=0;i<100&&!global.fixture.requests.length;i++)await new Promise(r=>setTimeout(r,50)) })
  const request = (await app.evaluate(() => global.fixture.requests))[0]
  assert.equal(request.url, 'https://www.runninghub.cn/openapi/v2/youchuan/text-to-image-v82')
  assert.deepEqual(request.body, { prompt: restored.prompt, chaos: 42, aspectRatio: '16:9', hd: false })
  await page.screenshot({ path: path.join(output, 'restored-node.png') })
  await page.reload()
  await page.waitForFunction(() => window.routingFixture?.snapshot().meta.runninghubSchema && window.routingFixture.taskKind() === 'text_to_image')
  const reloadedResult = await page.evaluate(() => window.routingFixture.run())
  assert.equal(reloadedResult.status, 'running', JSON.stringify(reloadedResult))
  await page.evaluate(() => window.routingFixture.load(true))
  await page.waitForFunction(() => window.routingFixture.snapshot().meta.runninghubSchema && window.routingFixture.taskKind() === 'text_to_image')
  assert.equal((await page.evaluate(() => window.routingFixture.run())).status, 'running')
  const requests = await app.evaluate(() => global.fixture.requests)
  assert.equal(requests.length, 3); assert.ok(requests.every(r => r.url === request.url))
  await app.evaluate(() => global.fixture.deny = true)
  const denial = await page.evaluate(() => window.routingFixture.run().then(() => '', error => error.message))
  assert.match(denial, /Enterprise-Shared/)
  await page.getByRole('status').filter({ hasText: '更换后会自动检查' }).waitFor()
  assert.deepEqual(await page.evaluate(() => window.routingFixture.options()), [])
  const again = await page.evaluate(() => window.routingFixture.run().then(() => '', error => error.message))
  assert.match(again, /当前 Key 已被拒绝/)
  await page.getByRole('button', { name: '刷新模型', exact: true }).click()
  await page.getByRole('button', { name: '刷新模型', exact: true }).waitFor()
  await page.getByRole('status').filter({ hasText: '更换后会自动检查' }).waitFor()
  assert.equal((await app.evaluate(() => global.fixture.requests)).length, 4)
  await page.screenshot({ path: path.join(output, 'permission-denied.png') })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, realElectron: true, realPreloadIpc: true, scenarios: ['saved node', 'reload', 'empty node auto selection', '1014 hides models', 'retry blocked locally', 'refresh checks account permissions'], requests, paidGeneration: false }, null, 2))
  console.log('PASS: real Electron canvas controls + preload IPC + runtime; legacy schema recovery, preserved user values, reload and new node auto selection. Mocked provider only.')
} catch (error) {
  if (app) { const page = app.windows()[0]; console.log(await page.evaluate(async () => ({ node: window.routingFixture?.snapshot(), models: await window.oxlycDesktop?.modelCatalog.listModelsAsync(), vendors: await window.oxlycDesktop?.modelCatalog.listVendorsAsync() })).catch(() => null)); console.log((await page.locator('body').innerText().catch(() => '')).slice(0,4000)); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}) }
  throw error
} finally { if (app) await app.close(); server.close() }
