import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.join(root, '.artifacts/runninghub-refresh'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rh-desktop-'))
fs.mkdirSync(output, { recursive: true })
await build({ entryPoints: ['tests/ux/runninghub-refresh.fixture.tsx'], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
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
const catalog=require(${JSON.stringify(path.join(root, 'dist-electron/catalog/catalogStore.js'))});
global.fixture={calls:0,accountCalls:0,apiType:'SHARED',fail:false,hold:null,publicRows:null};
const row={endpoint:'fixture-next/text-to-image',name_cn:'新版测试模型',output_type:'image',params:[{fieldKey:'prompt',type:'STRING',required:true},{fieldKey:'quality',type:'LIST',defaultValue:'high',options:[{value:'high'},{value:'standard'}]}]};
const network=require(${JSON.stringify(path.join(root, 'dist-electron/hardenedFetch.js'))});
const liveFetch=network.hardenedFetch;
global.loadOfficial=async()=>{const response=await liveFetch('https://raw.githubusercontent.com/HM-RunningHub/ComfyUI_RH_OpenAPI/main/models_registry.json',{timeoutMs:25000,maxBytes:12*1024*1024,allowContentTypes:['text/plain','application/json'],allowRedirect:false});global.fixture.publicRows=JSON.parse(response.bytes.toString());return global.fixture.publicRows.length};
network.hardenedFetch=async(url,options)=>{if(url==='https://www.runninghub.cn/uc/openapi/accountStatus'){global.fixture.accountCalls++;if(options.method!=='POST'||options.body.apikey!=='fixture-no-real-key'||options.allowRedirect!==false)throw new Error('unexpected account request');return {status:200,bytes:Buffer.from(JSON.stringify({code:0,data:{apiType:global.fixture.apiType}}))}}if(url!=='https://raw.githubusercontent.com/HM-RunningHub/ComfyUI_RH_OpenAPI/main/models_registry.json'||options.headers)throw new Error('unexpected network');global.fixture.calls++;if(global.fixture.fail)throw new Error('离线测试：保留原列表');if(global.fixture.hold)await global.fixture.hold;return {bytes:Buffer.from(JSON.stringify(global.fixture.publicRows||[row]))}};
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/settingsIpc.js'))}).registerModelSettingsIpc(()=>{throw new Error('media refresh must not restart BOTs')});
for(const [channel,method] of Object.entries({'vendors:list':'listModelCatalogVendors','models:list':'listModelCatalogModels','mappings:list':'listModelCatalogMappings','health':'getModelCatalogHealth','vendor-api-key:upsert':'upsertModelCatalogVendorApiKey','model:upsert':'upsertModelCatalogModel'}))ipcMain.on('oxlyc:model-catalog:'+channel,(event,...args)=>{try{event.returnValue={ok:true,value:catalog[method](...args)}}catch(e){event.returnValue={ok:false,error:e.message}}});
app.whenReady().then(()=>{catalog.upsertModelCatalogVendor({key:'runninghub',name:'RunningHub',enabled:true,baseUrlHint:'https://www.runninghub.cn/openapi/v2',authType:'bearer'});const win=new BrowserWindow({show:false,width:1000,height:850,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.js'))},contextIsolation:true,nodeIntegration:false,sandbox:false}});win.loadURL('http://127.0.0.1:${server.address().port}')});
`)
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(temp, 'data')}`], cwd: root,
    env: { ...process.env, OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_DISABLE_CAPABILITY_CORE: '1' } })
  const page = await app.firstWindow(), errors = []
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  await page.locator('input[type=password]').fill('fixture-no-real-key')
  assert.deepEqual(await page.evaluate(() => window.runninghubFixture.options('image')), [])
  await page.getByRole('button', { name: '解锁', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '已新增 1 个' }).waitFor()
  assert.equal(await app.evaluate(() => global.fixture.calls), 1)
  let options = await page.evaluate(() => window.runninghubFixture.options('image'))
  assert.deepEqual(options, [], 'Newly discovered models start unselected')
  const schema = await page.evaluate(() => window.runninghubFixture.schema('fixture-next'))
  assert.equal(schema.modes[0].params[0].defaultValue, 'high')
  await page.getByRole('button', { name: /图片.*1/ }).click()
  await page.getByRole('button', { name: '新版测试模型', exact: true }).click()
  assert.ok((await page.evaluate(() => window.runninghubFixture.options('image'))).some(m => m.value === 'fixture-next'))
  await app.evaluate(() => { global.fixture.hold = new Promise(resolve => global.release = resolve) })
  await page.getByRole('button', { name: '刷新模型', exact: true }).click()
  await page.getByRole('button', { name: '正在刷新模型…', exact: true }).waitFor()
  assert.equal(await page.getByRole('button', { name: '正在刷新模型…', exact: true }).isDisabled(), true)
  await app.evaluate(() => { global.release(); global.fixture.hold = null })
  await page.getByRole('status').filter({ hasText: '更新 1 个' }).waitFor()
  if (!await page.getByRole('button', { name: '新版测试模型', exact: true }).isVisible()) await page.getByRole('button', { name: /图片.*1/ }).click()
  assert.equal(await page.getByRole('button', { name: '新版测试模型', exact: true }).getAttribute('aria-pressed'), 'true')
  await page.getByRole('button', { name: '新版测试模型', exact: true }).click()
  assert.deepEqual(await page.evaluate(() => window.runninghubFixture.options('image')), [])
  await app.evaluate(() => global.fixture.fail = true)
  await page.getByRole('button', { name: '刷新模型', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '离线测试：保留原列表' }).waitFor()
  await page.getByRole('button', { name: '新版测试模型', exact: true }).waitFor()
  await page.screenshot({ path: path.join(output, 'failure-retained.png') })
  await app.evaluate(() => global.fixture.fail = false)
  // Membership changes are caught by refresh alone, before any generation.
  await page.getByRole('button', { name: '新版测试模型', exact: true }).click()
  assert.equal((await page.evaluate(() => window.runninghubFixture.options('image'))).length, 1)
  const catalogCalls = await app.evaluate(() => global.fixture.calls)
  await app.evaluate(() => global.fixture.apiType = 'NORMAL')
  await page.getByRole('button', { name: '刷新模型', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '更换后会自动检查' }).waitFor()
  assert.equal(await page.getByRole('button', { name: '新版测试模型', exact: true }).count(), 0)
  assert.deepEqual(await page.evaluate(() => window.runninghubFixture.options('image')), [])
  assert.equal(await app.evaluate(() => global.fixture.calls), catalogCalls, 'Denied keys must not fetch the directory')
  await page.screenshot({ path: path.join(output, 'permission-preflight-denied.png') })
  await app.evaluate(() => global.fixture.apiType = 'SHARED')
  await page.getByRole('button', { name: '刷新模型', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '更新 1 个' }).waitFor()
  await page.getByRole('button', { name: /图片.*1/ }).click()
  assert.equal(await page.getByRole('button', { name: '新版测试模型', exact: true }).getAttribute('aria-pressed'), 'true')
  assert.equal((await page.evaluate(() => window.runninghubFixture.options('image'))).length, 1)
  await page.getByRole('button', { name: '新版测试模型', exact: true }).click()
  let officialEndpoints = null
  if (process.env.RH_VERIFY_PUBLIC_REGISTRY === '1') {
    officialEndpoints = await app.evaluate(() => global.loadOfficial())
    await page.getByRole('button', { name: '刷新模型', exact: true }).click()
    await page.getByRole('status').filter({ hasText: /已新增 [1-9]/ }).waitFor()
    options = await page.evaluate(() => window.runninghubFixture.options('image'))
    assert.deepEqual(options, [], 'Official catalog refresh must not select new models')
    const h3 = await page.evaluate(() => window.runninghubFixture.schema('minimax/hailuo-h3'))
    assert.ok(h3.modes.some(m => m.slots.some(s => s.kind === 'video_ref')))
  }
  await page.screenshot({ path: path.join(output, 'refreshed.png') })
  await page.evaluate(() => window.runninghubFixture.locale('en'))
  await page.setViewportSize({ width: 390, height: 780 })
  await page.getByRole('button', { name: 'Refresh models', exact: true }).waitFor()
  if (officialEndpoints) await page.getByRole('status').filter({ hasText: /Added [1-9]/ }).waitFor()
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: path.join(output, 'english-narrow.png') })
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, realElectron: true, realPreloadIpc: true, officialEndpoints, paidGeneration: false }, null, 2))
  console.log('PASS: real Electron/preload/IPC; save auto-sync, manual refresh, permission preflight hides/restores models without generation, busy state, cache invalidation, disabled models retained, offline recovery, dynamic canvas schema, English/narrow layout. No paid generation.', { officialEndpoints })
} catch (error) {
  if (app) { const page = app.windows()[0]; console.log((await page.locator('body').innerText().catch(() => '')).slice(0,4000)); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}) }
  throw error
} finally { if (app) await app.close(); server.close() }
