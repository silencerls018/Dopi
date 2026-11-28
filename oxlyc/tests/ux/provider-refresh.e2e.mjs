// Real renderer + preload + IPC + catalog/adapter, with read-only fixture responses and isolated settings.
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import http from 'node:http'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = process.cwd()
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild')
const output = path.join(root, '.artifacts/provider-refresh'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-refresh-'))
fs.mkdirSync(output, { recursive: true })
await build({ entryPoints: ['tests/ux/provider-refresh.fixture.tsx'], outfile: path.join(output, 'bundle.js'), bundle: true, format: 'esm', minify: true,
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
global.fixture={calls:[],fail:false,hold:null};
global.fetch=async(url,options)=>{
  global.fixture.calls.push({url,method:options?.method});
  if(options?.method!=='GET')throw new Error('Generation must never run');
  if(global.fixture.fail)throw new Error('离线测试：保留原列表');
  if(global.fixture.hold)await global.fixture.hold;
  const u=new URL(url);let result;
  if(u.hostname==='api.kie.ai')result={code:200,data:['image-v2/text-to-image','gpt-native-next']};
  else if(u.hostname==='api.replicate.com')result={results:[{owner:'owner',name:u.search?'video-next':'image-next'}],next:u.search?null:'https://api.replicate.com/v1/models?cursor=next'};
  else if(u.hostname==='api.anthropic.com')result={data:[{id:u.search?'claude-second':'claude-first'}],has_more:!u.search,last_id:'claude-first'};
  else if(u.hostname==='dashscope.aliyuncs.com')result={success:true,code:null,output:{page_no:1,page_size:100,total:1,models:[{model:'qwen-next',inference_metadata:{response_modality:['Text']}}]}};
  else if(u.hostname==='relay.example'&&u.pathname==='/models')return new Response('<html>Gateway</html>');
  else result={data:[{id:'gpt-next',category:'text'},{id:'image-next',category:'image'}]};
  return new Response(JSON.stringify(result));
};
require(${JSON.stringify(path.join(root, 'dist-electron/catalog/settingsIpc.js'))}).registerModelSettingsIpc(()=>{});
require(${JSON.stringify(path.join(root, 'dist-electron/ai/onboarding/onboardingIpc.js'))}).registerOnboardingIpc();
require(${JSON.stringify(path.join(root, 'dist-electron/providerAdapter/ipc.js'))}).registerProviderAdapterIpc();
for(const [channel,method] of Object.entries({'vendors:list':'listModelCatalogVendors','models:list':'listModelCatalogModels','mappings:list':'listModelCatalogMappings','health':'getModelCatalogHealth','model:upsert':'upsertModelCatalogModel'}))ipcMain.on('oxlyc:model-catalog:'+channel,(event,...args)=>{try{event.returnValue={ok:true,value:catalog[method](...args)}}catch(e){event.returnValue={ok:false,error:e.message}}});
const vendors=[['apimart','https://api.apimart.ai/v1'],['agnes','https://api.agnes-ai.com/v1'],['modelscope','https://api-inference.modelscope.cn/v1'],['kie','https://api.kie.ai'],['replicate','https://api.replicate.com/v1'],['runninghub','https://www.runninghub.cn/openapi/v2'],['elevenlabs','https://api.elevenlabs.io'],['volcengine','https://ark.cn-beijing.volces.com'],['volcengine-speech','https://openspeech.bytedance.com'],['relay','https://relay.example'],['claude','https://api.anthropic.com/v1'],['dashscope','https://dashscope.aliyuncs.com/compatible-mode/v1'],['local','http://127.0.0.1:9999/v1'],['unconfigured','https://unconfigured.example/v1']];
app.whenReady().then(()=>{
  for(const [key,baseUrl]of vendors){catalog.upsertModelCatalogVendor({key,name:key,enabled:true,baseUrlHint:baseUrl,authType:key==='local'?'none':key==='claude'?'x-api-key':'bearer',providerKind:key==='claude'?'anthropic':'openai-compatible'});if(!['local','unconfigured'].includes(key))catalog.upsertModelCatalogVendorApiKey(key,{apiKey:'fixture-no-real-key',enabled:true})}
  catalog.upsertModelCatalogModel({vendorKey:'relay',modelKey:'keep-old',kind:'text',enabled:false,meta:{customCalls:{fixture:'preserved'}}});
  const win=new BrowserWindow({show:false,width:1000,height:850,webPreferences:{preload:${JSON.stringify(path.join(root, 'dist-electron/preload.js'))},contextIsolation:true,nodeIntegration:false,sandbox:false}});win.loadURL('http://127.0.0.1:${server.address().port}');
});
`)
let app
try {
  app = await electron.launch({ executablePath: require('electron'), args: [entry, `--user-data-dir=${path.join(temp, 'data')}`], cwd: root,
    env: { ...process.env, OXLYC_SETTINGS_DIR: path.join(temp, 'settings'), OXLYC_PROJECTS_DIR: path.join(temp, 'projects'), OXLYC_DISABLE_CAPABILITY_CORE: '1' } })
  const page = await app.firstWindow(), errors = []
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].showInactive())
  page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  const select = key => page.getByLabel('测试供应商').selectOption(key)
  const refresh = () => page.getByRole('button', { name: '刷新模型', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const findModel = async id => {
    await dialog.getByPlaceholder('搜索模型 id…').fill(id)
    await dialog.getByRole('button', { name: id, exact: true }).waitFor()
  }
  const snapshot = () => page.evaluate(() => window.providerFixture.snapshot())
  await page.getByLabel('测试供应商').waitFor()
  const before = await snapshot()
  for (const key of ['apimart', 'agnes', 'modelscope', 'kie', 'replicate', 'relay', 'claude', 'dashscope', 'local']) {
    await select(key); await refresh(); await dialog.waitFor()
    await dialog.getByText('已选 0', { exact: false }).waitFor()
    const id = { kie: 'gpt-native-next', replicate: 'owner/image-next', claude: 'claude-first', dashscope: 'qwen-next' }[key] || 'gpt-next'
    await findModel(id)
    if (key === 'replicate' || key === 'claude') {
      await dialog.getByRole('button', { name: id, exact: true }).click()
      await dialog.getByRole('button', { name: '加载更多模型', exact: true }).click()
      await findModel(key === 'replicate' ? 'owner/video-next' : 'claude-second')
      await dialog.getByText('已选 1', { exact: false }).waitFor()
    }
    await dialog.getByRole('button', { name: '取消', exact: true }).click(); await dialog.waitFor({ state: 'hidden' })
  }
  assert.deepEqual(await snapshot(), before, 'Refreshing must not mutate stored models, credentials or selections')
  for (const key of ['volcengine', 'volcengine-speech', 'unconfigured']) {
    await select(key); assert.equal(await page.getByRole('button', { name: '刷新模型', exact: true }).count(), 0)
  }
  await select('volcengine'); await page.getByText(/模型目录需要 Access Key/).waitFor()
  await select('elevenlabs'); await page.getByRole('button', { name: '刷新模型与音色', exact: true }).waitFor()
  await select('runninghub'); await page.getByRole('button', { name: '刷新模型', exact: true }).waitFor()
  await select('relay'); await refresh(); await findModel('gpt-next')
  await app.evaluate(() => { global.fixture.hold = new Promise(resolve => global.release = resolve) })
  await dialog.getByRole('button', { name: '重新拉取', exact: true }).click()
  assert.equal(await dialog.locator('button').filter({ hasText: '重新拉取' }).isDisabled(), true)
  await app.evaluate(() => { global.release(); global.fixture.hold = null })
  await dialog.getByRole('button', { name: '重新拉取', exact: true }).waitFor()
  await app.evaluate(() => global.fixture.fail = true)
  await dialog.getByRole('button', { name: '重新拉取', exact: true }).click()
  await dialog.getByRole('status').filter({ hasText: '离线测试' }).waitFor()
  await dialog.getByRole('button', { name: 'gpt-next', exact: true }).waitFor()
  assert.deepEqual(await snapshot(), before)
  await page.screenshot({ path: path.join(output, 'offline-retained.png') })
  await app.evaluate(() => global.fixture.fail = false)
  await dialog.getByRole('button', { name: '取消', exact: true }).click()
  await page.evaluate(() => window.providerFixture.options()) // prime canvas cache before adding
  await refresh(); await findModel('gpt-next')
  await dialog.getByRole('button', { name: 'gpt-next', exact: true }).click()
  await dialog.getByRole('button', { name: '接入 1 个模型', exact: true }).click()
  await dialog.getByText('已配置 · 待实测', { exact: true }).waitFor()
  const after = await snapshot(), added = after.models.find(m => m.vendorKey === 'relay' && m.modelKey === 'gpt-next')
  assert.equal(added.enabled, true)
  assert.deepEqual(after.models.find(m => m.modelKey === 'keep-old'), before.models.find(m => m.modelKey === 'keep-old'))
  assert.ok((await page.evaluate(() => window.providerFixture.options())).some(m => m.value === 'gpt-next'))
  await page.screenshot({ path: path.join(output, 'configured.png') })
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await select('kie'); await refresh(); await findModel('gpt-native-next')
  await dialog.getByRole('button', { name: 'gpt-native-next', exact: true }).click()
  await dialog.getByRole('button', { name: '接入 1 个模型', exact: true }).click()
  await dialog.getByText(/尚未配置此模型的调用协议/).first().waitFor()
  assert.equal((await snapshot()).models.find(m => m.modelKey === 'gpt-native-next').enabled, false)
  await dialog.getByRole('button', { name: '完成', exact: true }).click()
  await select('relay'); await page.evaluate(() => window.providerFixture.locale('en'))
  await page.setViewportSize({ width: 390, height: 780 })
  await page.getByRole('button', { name: 'Refresh models', exact: true }).click()
  await dialog.getByText('Choose models to add', { exact: true }).waitFor()
  await page.waitForFunction(() => [...document.querySelectorAll('.mantine-Modal-content')].every(el => getComputedStyle(el).opacity === '1'))
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  await page.screenshot({ path: path.join(output, 'english-narrow.png'), animations: 'disabled' })
  assert.deepEqual(errors, [])
  const calls = await app.evaluate(() => global.fixture.calls)
  assert.ok(calls.length > 10 && calls.every(call => call.method === 'GET'))
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ passed: true, realElectron: true, realPreloadIpc: true, checkedVendors: 14, metadataRequests: calls.length, paidGeneration: false }, null, 2))
  console.log('PASS: 14 provider surfaces, native + generic catalogs, pagination, busy/offline, existing configuration preserved, opt-in import, canvas cache, unsupported native models disabled, English/narrow. No paid generation.')
} catch (error) {
  if (app) { const page = app.windows()[0]; console.log((await page.locator('body').innerText().catch(() => '')).slice(0,5000)); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}) }
  throw error
} finally { if (app) await app.close(); server.close() }
