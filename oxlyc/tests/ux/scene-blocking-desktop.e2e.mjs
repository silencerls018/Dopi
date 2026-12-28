import assert from 'node:assert/strict'
import { episodeButton } from './helpers/canvasScenes.mjs'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'
import { _electron as electron } from 'playwright'

const require = createRequire(import.meta.url)
const appRoot = process.cwd()
const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-blocking-e2e-'))
const projectId = 'blocking-desktop-fixture'
const entry = path.join(fixture, 'entry.cjs')
const packagedModule = name => JSON.stringify(path.join(appRoot, 'dist-electron', name + '.js'))
fs.writeFileSync(entry, [
  'const {app,BrowserWindow} = require("electron")',
  'app.setAppPath(' + JSON.stringify(appRoot) + ')',
  'BrowserWindow.prototype.show = function() {}',
  'global.imageCalls = []',
  'const runtimeFile = require.resolve('+packagedModule('runtime')+')',
  'const runtime = require(runtimeFile)',
  'const png="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j8l8AAAAASUVORK5CYII="',
  'require.cache[runtimeFile].exports={...runtime,runTask: async ({vendor,request})=>{',
  '  if(vendor!=="blocking-fixture") throw Error("Unexpected vendor in isolated test")',
  '  const {assertAndConsumeSpendGrant}=require('+packagedModule('spendGrant')+')',
  '  assertAndConsumeSpendGrant(request.extras.grantId,request.extras.nodeId)',
  '  global.imageCalls.push({prompt:request.prompt,kind:request.kind,references:request.extras.referenceImageUrls,node:request.extras.nodeId})',
  '  await new Promise(r=>setTimeout(r,350))',
  '  return {id:request.extras.idempotencyKey,kind:request.kind,status:"succeeded",assets:[{type:"image",url:png}],raw:null}',
  '}}',
  'const {readMcpPort} = require(' + packagedModule('capabilityCore/lockfile') + ')',
  'const {readToken} = require(' + packagedModule('capabilityCore/security') + ')',
  'const {botDramaToken, DRAMA_BOT_MCP_PATH} = require(' + packagedModule('capabilityCore/dramaProjectBridge') + ')',
  'global.botBlocking = async function(input) {',
  '  const token=botDramaToken(' + JSON.stringify(projectId) + ',readToken())',
  '  const url="http://127.0.0.1:"+readMcpPort()+DRAMA_BOT_MCP_PATH',
  '  const result=await fetch(url,{ method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+token},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name:"oxlyc_scene_blocking",arguments:input}}) })',
  '  const payload=await result.json()',
  '  if(payload.error||payload.result?.isError) throw Error(JSON.stringify(payload.error||payload.result.content))',
  '  return JSON.parse(payload.result.content[0].text)',
  '}',
  'global.mcpReady = () => !!(readMcpPort() && readToken())',
  'global.testProjectRoot = () => require(' + packagedModule('projects/repository') + ').projectDirById(' + JSON.stringify(projectId) + ')',
  'require(' + packagedModule('main') + ')',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  OXLYC_ELECTRON_USER_DATA_DIR: path.join(fixture,'user'), OXLYC_PROJECTS_DIR: path.join(fixture,'projects'),
  OXLYC_SETTINGS_DIR: path.join(fixture,'settings'), OXLYC_CAPABILITY_DIR: path.join(fixture,'capability'),
  OXLYC_HERMES_PYTHON: path.join(fixture,'absent-python.exe'), HERMES_HOME: path.join(fixture,'hermes'),
  OXLYC_RENDERER_URL: pathToFileURL(path.resolve(appRoot,process.env.OXLYC_TEST_BLOCKING_RENDERER || 'dist/index.html')).href,
}
for (const key of ['ELECTRON_RUN_AS_NODE','OXLYC_DISABLE_CAPABILITY_CORE','VITE_DEV_SERVER_URL','OXLYC_DESKTOP_DEV']) delete env[key]
const app = await electron.launch({ executablePath:require('electron'), args:[entry], cwd:appRoot,env })
async function waitForResult(read, describe) {
  const deadline = Date.now()+20000
  do {
    if (await read()) return
    await new Promise(resolve=>setTimeout(resolve,120))
  } while (Date.now()<deadline)
  throw new Error(await describe())
}
try {
  const page = await app.firstWindow()
  await page.waitForFunction(() => !!document.getElementById('root') && !!window.oxlycDesktop?.projects)
  await page.evaluate(async id => {
    for (const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key,'seen')
    const shot = { id:'shot-one', kind:'video', title:'试镜', prompt:'队长起身', categoryId:'shots', position:{x:160,y:110} }
    const script = { id:'script',kind:'text',title:'剧本', prompt:'SC01 内景 更衣室\n队长站在门口，队员坐在右侧长凳。\nSC02 内景 训练馆\n丹尼尔站在门口。维克托站在长椅旁。丹尼尔走到维克托面前。\nSC03 内景 办公室\n队长坐在桌边。',position:{x:560,y:110} }
    const catalog = window.oxlycDesktop.modelCatalog
    catalog.upsertVendor({key:'blocking-fixture',name:'本地验收',enabled:true,authType:'none',baseUrlHint:'http://127.0.0.1:1'})
    catalog.upsertModel({vendorKey:'blocking-fixture',modelKey:'blocking-fixture-image',labelZh:'本地站位图',kind:'image',enabled:true})
    for (const taskKind of ['text_to_image','image_edit']) catalog.upsertMapping({vendorKey:'blocking-fixture',modelKey:'blocking-fixture-image',taskKind,
      enabled:true,create:{method:'POST',path:'/draw',body:{prompt:'{{request.prompt}}',images:'{{request.params.reference_images}}'}}})
    const snapshot = { nodes:[shot,script],edges:[],groups:[] }
    await window.oxlycDesktop.projects.create({ id,name:'站位验收',version:2,payload:{generationCanvas:snapshot,
      activeGenerationCanvasId:'canvas-qa',generationCanvases:[{id:'canvas-qa',name:'01',createdAt:1,updatedAt:1,snapshot}]}})
    location.hash='/studio?projectId='+id
  },projectId)
  await page.reload()
  await page.locator('[data-node-id="shot-one"]').first().waitFor({timeout:60000})
  const bot = args => app.evaluate((_,input)=>global.botBlocking(input),args)
  for (let tries=0; !(await app.evaluate(()=>global.mcpReady())); tries++) {
    if (tries>100) throw new Error('Fixture capability server unavailable')
    await new Promise(resolve=>setTimeout(resolve,150))
  }
  const source={sourceCanvasId:'canvas-qa',sourceNodeId:'script'}
  const {scenes}=await bot({action:'list',...source})
  assert.equal(scenes.length,3)
  const sceneId=scenes[0].sceneId
  const withoutDiagram = await bot({ action: 'read', sceneId, shotKey: 'shot-one' })
  assert.equal(withoutDiagram.shotDirection, '')
  assert.equal(withoutDiagram.readyA, false)
  const inferred = await page.evaluate(async id => {
    const api = window.oxlycDesktop.sceneBlocking
    const q = {projectId:id,canvasId:'canvas-qa'}
    return [(await api.inspect(q)).sceneId, (await api.inspectForEditor(q)).sceneId]
  },projectId)
  assert.deepEqual(inferred,[null,sceneId])
  const initial=await bot({action:'read',sceneId,...source})
  const A={ prompt:'45°斜俯拍，队长站在门口', description:'队长守在门口', actors:[{id:'captain',name:'队长',x:24,y:72,facing:90}], anchors:[{label:'门口',x:20,y:71}] }
  const staged=await bot({action:'save',sceneId,...source,sourceRevision:initial.sourceRevision,expectedRevision:initial.revision,patch:{A}})
  const placed=await bot({action:'place',sceneId,expectedRevision:staged.record.revision})
  assert.equal(placed.record.canvasId,'canvas-qa',JSON.stringify(placed))
  const btn = name => page.getByRole('button',{name,exact:true})
  const shotEntry = page.locator('[data-shot-blocking-entry="shot-one"]')
  async function openShotEditor() {
    await page.waitForFunction(() => !document.querySelector('.canvas-loading-overlay'))
    const underNavigation = await shotEntry.evaluate(el => {
      const box = el.getBoundingClientRect()
      return !!document.elementFromPoint(box.x + box.width / 2,box.y + box.height / 2)?.closest('.canvas-category-navigation')
    })
    if (underNavigation) {
      // Pan the node clear of the toolbar when restoring a saved viewport.
      const box = await page.locator('[data-node-id="shot-one"]').first().boundingBox()
      await page.mouse.move(box.x + box.width / 2,box.y + 68)
      await page.mouse.down({button:'middle'})
      await page.mouse.move(box.x + box.width / 2,box.y + 198,{steps:12})
      await page.mouse.up({button:'middle'})
    }
    await shotEntry.click()
  }
  await episodeButton(page, null).waitFor()
  assert.equal(await btn('本场站位图').count(),0)
  await openShotEditor()
  await btn('让画布助手画本镜站位图').waitFor()
  assert.equal(await page.getByRole('combobox',{name:'图片模型'}).count(),0)
  await btn('手动排位与导入').click()
  await btn('队长').click()
  await page.getByLabel('纵深').fill('85')
  await btn('保存手动站位图').click()
  const sceneView=page.getByRole('group',{name:'站位工具'}).getByRole('button',{name:'本场站位图'})
  await sceneView.click()
  const img=page.getByRole('img',{name:'A · 起始站位已存图'})
  await img.waitFor()
  await page.waitForFunction(()=>document.querySelector('dialog .blocking-frame img')?.naturalWidth===1000)
  await btn('关闭站位图').click()
  assert.equal(await shotEntry.evaluate(el => el === document.activeElement),true)
  await page.evaluate(()=>{ location.hash='/' })
  await page.waitForFunction(()=>!document.querySelector('[data-node-id="shot-one"]'))
  await page.evaluate(id=>{location.hash='/studio?projectId='+id},projectId)
  await page.reload()
  await page.locator('[data-node-id="shot-one"]').first().waitFor({ timeout:60000 })
  await openShotEditor()
  await sceneView.click()
  await img.waitFor()
  await btn('镜头站位').click()
  await page.getByText('设置开场、结尾与镜头衔接',{exact:true}).click()
  assert.equal(await page.getByLabel('当前镜头').inputValue(),'node:shot-one')
  await page.getByRole('combobox',{name:'试镜 · 结尾',exact:true}).selectOption('A')
  await waitForResult(async ()=>(await bot({action:'read',sceneId,shotKey:'shot-one'})).record.shotEndpoints?.['shot-one']?.end==='A',
    async ()=>'The node end selected on canvas did not reach the BOT.')
  const saved = await bot({action:'read',sceneId,shotKey:'shot-one'})
  assert.equal(saved.readyA,true)
  assert.equal(saved.record.A.actors[0].y,85)
  assert.match(saved.shotDirection,/队长.*门口/)
  assert.doesNotMatch(saved.shotDirection,/队长位于/u)
  assert.match(saved.shotDirection,/面向右方/)
  await waitForResult(() => page.evaluate(async id => {
    const project = await window.oxlycDesktop.projects.readAsync(id)
    const canvas = project?.payload?.generationCanvases?.find(c => c.id === 'canvas-qa')
    const prompt = canvas?.snapshot.nodes.find(node => node.id === 'shot-one')?.prompt ?? ''
    return prompt.includes('本镜站位（场次引用）：') && prompt.includes('严禁在视频的任何一帧中展示本图或其局部，包括首帧、尾帧和转场。') &&
      prompt.includes('图中的人物线色、姓名、手绘线条和箭头均为辅助标记，不属于真实场景，最终视频中不得出现。')
  },projectId), async () => 'The shot saved without the staging diagram instruction.')
  const root = await app.evaluate(()=>global.testProjectRoot())
  const file=path.resolve(root,saved.record.A.image.mediaKey)
  assert.ok(file.startsWith(path.resolve(fixture)+path.sep),'fixture media must remain in its own temp root')
  const bytes=fs.readFileSync(file)
  assert.equal(bytes.subarray(1,4).toString(),'PNG')
  assert.equal(bytes.readUInt32BE(16),1000)
  assert.equal(bytes.readUInt32BE(20),720)
  await sceneView.click()
  const browserSrc=await img.getAttribute('src')
  assert.equal(browserSrc,saved.record.A.image.url)
  await btn('全剧站位图').click()
  const batch = page.getByRole('dialog',{name:'全剧站位图',exact:true})
  const secondScene = scenes[1].sceneId
  const lookup = {projectId,sceneId:secondScene}
  const jobs = async () => JSON.stringify(await page.evaluate(id=>window.oxlycDesktop.blockingGeneration.list({projectId:id}),projectId))
  const secondRow = batch.getByRole('listitem').nth(1)
  const opening = secondRow.getByRole('checkbox',{name:/ 开场图$/})
  const after = secondRow.getByRole('checkbox',{name:/ 走位后图$/})
  const all = batch.getByRole('checkbox',{name:'全选待生成'})
  await all.waitFor()
  assert.equal(await batch.getByRole('button',{name:'请选择站位图'}).isDisabled(),true)
  assert.equal(await after.isDisabled(),true)
  await all.check()
  await batch.getByRole('button',{name:'生成所选（3 张）'}).waitFor()
  await all.uncheck()
  await secondRow.getByRole('checkbox',{name:/^选择场次/}).check()
  assert.equal(await after.isChecked(),true)
  await after.uncheck()
  assert.equal(await opening.isChecked(),true)
  const generateOne = batch.getByRole('button',{name:'生成所选（1 张）'})
  await generateOne.click()
  await waitForResult(()=>page.evaluate(async q=>(await window.oxlycDesktop.sceneBlocking.inspect(q)).readyA,lookup),jobs)
  await after.check()
  assert.deepEqual(await app.evaluate(()=>global.imageCalls.map(c=>c.node)),['blocking:'+secondScene+':A'])
  await generateOne.click()
  await btn('关闭全剧站位图').click()
  await btn('关闭站位图').click()
  await waitForResult(()=>page.evaluate(async q=>(await window.oxlycDesktop.sceneBlocking.inspect(q)).readyB,lookup),jobs)
  const completed = await bot({action:'read',sceneId:secondScene})
  const calls = await app.evaluate(()=>global.imageCalls)
  assert.deepEqual(calls.map(c=>c.kind),['text_to_image','image_edit'])
  const { blockingLineArtPrompt } = require(path.join(appRoot,'dist-electron/shared/blockingLineArt.js'))
  const expectedPrompts = [completed.record.A.prompt,completed.record.B.prompt].map(blockingLineArtPrompt)
  assert.deepEqual(calls.map(c=>c.prompt),expectedPrompts)
  assert.deepEqual(calls.map(c=>c.node),['blocking:'+secondScene+':A','blocking:'+secondScene+':B'])
  assert.deepEqual(calls[1].references,[completed.record.A.image.url])
  assert.equal(completed.record.B.image.referenceImageKey,completed.record.A.image.mediaKey)
  await waitForResult(()=>page.evaluate(async ({projectId,sceneId})=>{
    const state=await window.oxlycDesktop.sceneBlocking.inspect({projectId,sceneId})
    const project=await window.oxlycDesktop.projects.readAsync(projectId)
    const scene=project?.payload?.generationCanvases?.find(c=>c.id===state.record?.canvasId)
    return scene?.snapshot?.nodes?.filter(n=>n.meta?.sceneBlockingSceneId===sceneId && n.result?.url).length===2
  },lookup),async ()=>'Generated images missing from scene canvas. '+await jobs())
  await openShotEditor()
  await btn('全剧站位图').click()
  await batch.getByText(/已完成 3 \/ 4 张/).waitFor()
  assert.equal(await batch.getByRole('listitem').nth(2).getByRole('checkbox',{name:/ 开场图$/}).isChecked(),false)
  console.log(JSON.stringify({ route:'/mcp/project-drama → canvas → IPC/disk → reopened project → /mcp/project-drama',sceneId,
    batch:{generatedScene:secondScene,images:calls.length,usedOpeningReference:true,skippedReadyScene:true},
    revision:saved.record.revision, bytes:bytes.length, width:1000,height:720,sha256:crypto.createHash('sha256').update(bytes).digest('hex'), cue:saved.shotDirection }))
} finally {
  await app.close()
  const target=path.resolve(fixture)
  if(path.dirname(target)===path.resolve(os.tmpdir()) && path.basename(target).startsWith('dopi-blocking-e2e-')) fs.rmSync(target,{recursive:true,force:true,maxRetries:4,retryDelay:200})
}
