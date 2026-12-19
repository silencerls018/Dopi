// Real isolated Electron and authenticated host pipe; native providers and Hermes responses are fixtures.
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url), root = path.resolve('.'), temp = mkdtempSync(path.join(os.tmpdir(), 'oxlyc-music-models-'))
const entry = path.join(temp, 'entry.cjs')
const analysis = { title: 'Fixture music plan', story_summary: '安静重逢', beat_map: [{ start_second: 0, end_second: 15 }],
  concept_options: [1, 2, 3].map(id => ({ name: `方向 ${id}`, fit_reason: '克制的音乐', audio_direction: { mood: '温柔' }, search_queries: ['gentle piano'],
    search_constraints: { instrumental: true, exclude: ['drums'] }, generation_prompt: 'Gentle instrumental piano.' })) }
writeFileSync(entry, `
const {app,ipcMain}=require('electron'),fs=require('node:fs'),path=require('node:path');
const root=${JSON.stringify(root)},temp=${JSON.stringify(temp)};
app.on('browser-window-created',(_e,w)=>{w.show=()=>{};w.maximize=()=>{};w.focus=()=>{};w.hide()});
app.setPath('userData',temp);app.setPath('sessionData',temp);app.setPath('music',temp);process.env.OXLYC_SETTINGS_DIR=temp;
const mock=(file,exports)=>{const id=require.resolve(path.join(root,'dist-electron',file));require.cache[id]={id,filename:id,loaded:true,exports}};
globalThis.audit={requests:[],refreshes:[],main:'main-a'};
mock('music/musicCrypto.js',{syncMusicCryptoState:()=>{}});
mock('roles/roleProfileStore.js',{resolveGeneralApiRuntime:()=>({model:audit.main,apiKey:'private-main-key'})});
mock('ai/nativeCanvas/modelInventory.js',{createNativeCanvasModelInventory:()=>async(force,agent)=>{
if(force)audit.refreshes.push(agent);return {installed:true,loggedIn:true,message:'',models:[{id:'default',name:'Default',isDefault:true},{id:'chosen',name:'Chosen'}]}}});
mock('ai/nativeCanvas/runtimes.js',{nativeRuntimes:Object.fromEntries(['codex','workbuddy','qoder','gemini','doubao','trae','minimax'].map(agent=>[agent,async input=>{
if(input.scope!=='music'||(await input.execution.mcpClient.listTools()).length)throw Error('Wrong music scope');
audit.requests.push({agent,model:input.model,scope:input.scope});input.onEvent({type:'runtime-status',label:'fixture native connected'});return {text:JSON.stringify(${JSON.stringify(analysis)})}}]))});
const settings=require(path.join(root,'dist-electron/music/musicSettings.js'));
mock('music/musicCatalogBridge.js',{musicCatalogSettingsView:()=>({...settings.musicSettingsView(),musicModels:[{value:'music_v2',label:'music_v2'}]})});
const transport=require(path.join(root,'dist-electron/music/musicTransport.js')),models=require(path.join(root,'dist-electron/music/musicAnalysisModels.js'));
// Encryption is async and safeStorage is available only after Electron is ready.
globalThis.seedMusicSettings=()=>settings.saveMusicSettings({...settings.readMusicSettings(),analysisApiKey:'saved-private-key',analysisBaseUrl:'https://saved.invalid/v1',elevenLabsApiKey:'music-private-key'});
globalThis.fetch=async()=>{throw Error('HTTP completion calls forbidden')};
(async()=>{await transport.serveMusicPipe('host',async(payload,context)=>{
if(payload.action==='analysis-settings')return models.musicAnalysisSettingsView(payload.refreshSource);
if(payload.action==='analysis-save')return models.saveMusicAnalysisSelection(payload.input);
if(payload.action==='analysis-runtime')return models.musicAnalysisCredentials();
if(payload.action==='analysis-hermes'){audit.requests.push({agent:'hermes',model:audit.main});context.emit({type:'runtime-status',label:'fixture Hermes connected'});return {text:JSON.stringify(${JSON.stringify(analysis)})}};
if(payload.action==='host-status')return {active:true};if(payload.action==='target')throw Error('No canvas');throw Error('Unexpected action');
});require(path.join(root,'dist-electron/music/musicProcess.js'))})().catch(error=>{console.error(error);app.exit(1)});
`)
const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE
let app
try {
  app = await _electron.launch({ executablePath: require('electron'), args: [entry], env })
  const page = await app.firstWindow(), errors = []; page.on('pageerror', error => errors.push(error.message))
  await app.evaluate(() => globalThis.seedMusicSettings())
  await page.waitForFunction(() => document.querySelector('#analysisSourceSelect option[value="codex"]'))
  await page.locator('#modelSettingsButton').click()
  assert.equal(await page.locator('#analysisSourceSelect').inputValue(), 'hermes')
  assert.equal(await page.locator('#analysisModelField').isVisible(), false)
  assert.equal(await page.locator('#customAnalysisFields').count(), 0)
  const before = JSON.parse(readFileSync(path.join(temp, 'music-settings.json'), 'utf8'))
  for (const agent of ['codex', 'workbuddy', 'qoder', 'gemini', 'doubao', 'trae', 'minimax']) {
    await page.locator('#analysisSourceSelect').selectOption(agent)
    await page.waitForFunction(() => !document.querySelector('#analysisSourceSelect').disabled)
    await page.locator('#analysisModelSelect').selectOption('chosen')
    await page.waitForFunction(() => !document.querySelector('#analysisModelSelect').disabled)
    const result = await page.evaluate(() => window.musicApp.analyzeScript({ script: '安静重逢，不要鼓', targetDurationSeconds: 15, inputMode: 'auto' }))
    assert.equal(result.ok, true, JSON.stringify(result)); assert.equal(result.analysis.concept_options.length, 3)
    assert.deepEqual(await app.evaluate(() => audit.requests.at(-1)), { agent, model: 'chosen', scope: 'music' })
    assert.equal(result.trace.filter(step => step.status === 'requesting' || step.execution === 'native' && step.stage === '音乐方向').length, 1)
  }
  await page.locator('#analysisSourceSelect').selectOption('hermes'); await page.waitForFunction(() => !document.querySelector('#analysisSourceSelect').disabled)
  await app.evaluate(() => { audit.main = 'main-b' })
  const result = await page.evaluate(() => window.musicApp.analyzeScript({ script: '克制钢琴', targetDurationSeconds: 15, inputMode: 'auto' }))
  assert.equal(result.ok, true, JSON.stringify(result)); assert.deepEqual(await app.evaluate(() => audit.requests.at(-1)), { agent: 'hermes', model: 'main-b' })
  const after = JSON.parse(readFileSync(path.join(temp, 'music-settings.json'), 'utf8'))
  assert.equal(after.analysisKeyRecord.apiKey, before.analysisKeyRecord.apiKey); assert.equal(after.elevenLabsKeyRecord.apiKey, before.elevenLabsKeyRecord.apiKey)
  assert.equal(after.analysisBaseUrl, before.analysisBaseUrl); assert.deepEqual(errors, [])
  console.log(JSON.stringify({ ok: true, temp, calls: await app.evaluate(() => audit.requests) }))
} finally { await app?.close() }
