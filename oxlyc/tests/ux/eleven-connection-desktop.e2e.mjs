// Real desktop/preload IPC and separate music process. Both remote transports are isolated.
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const root = process.cwd()
const temp = mkdtempSync(path.join(os.tmpdir(), 'dopi-eleven-dual-'))
const settings = path.join(temp, 'settings')
const musicRoot = path.join(temp, 'music')
mkdirSync(musicRoot)
mkdirSync(settings)
const entry = path.join(temp, 'entry.cjs')
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_SMOKE: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: settings, OXLYC_SETTINGS_DIR: settings, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'missing.exe'),
  OXLYC_DISABLE_CAPABILITY_CORE: '1', OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
for (const name of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV', 'OXLYC_RENDERER_URL', 'OXLYC_MUSIC_PROCESS']) delete env[name]
writeFileSync(entry, [
  "const {app,BrowserWindow}=require('electron')",
  'app.setAppPath(' + JSON.stringify(root) + ')',
  'app.setPath("music",' + JSON.stringify(musicRoot) + ')',
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide())",
  "global.dual={calls:[],identity:{id:'only-in-main-process',label:'test***@example.com'}}",
  "const reply=(url,init,mode)=>{",
  "if(url.includes('/openapi.json'))return Response.json({})",
  "if(url.includes('/v1/models'))return Response.json([{model_id:'eleven_v4',name:'TTS',can_do_text_to_speech:true}])",
  "if(url.includes('/v2/voices'))return Response.json({voices:[{voice_id:mode+'-voice',name:'voice',category:'cloned'}]})",
  "if(url.includes('/v1/music?')){",
  "const key=new Headers(init.headers).get('xi-api-key')",
  "if(mode==='cli'?!!key:key!=='isolated-eleven-key')throw new Error('wrong credentials')",
  "dual.calls.push(mode);return new Response(Buffer.alloc(4096),{headers:{'content-type':'audio/mpeg','song-id':mode}})}",
  "throw new Error('unexpected request')}",
  "global.fetch=async(url,init)=>reply(String(url),init,'api')",
  'const runtime=require.resolve(' + JSON.stringify(path.join(root,'dist-electron/catalog/elevenCliRuntime.js')) + ')',
  "require.cache[runtime]={loaded:true,exports:{elevenCliIdentity:async()=>dual.identity,elevenCliInstalled:()=>true,ensureElevenCli:async()=>{},elevenCliLogin:async()=>{},elevenCliCancelLogin:()=>{}}}",
  'const transport=require.resolve(' + JSON.stringify(path.join(root,'dist-electron/catalog/elevenCliTransport.js')) + ')',
  "require.cache[transport]={loaded:true,exports:{elevenCliFetch:async(url,init,check)=>{await check();return reply(url,init,'cli')}}}",
  'require(' + JSON.stringify(path.join(root,'dist-electron/entry.js')) + ')',
].join('\n'))
const launch = environment => _electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env: environment })
let host, companion
try {
  host = await launch(env)
  const page = await host.firstWindow()
  await page.waitForLoadState('domcontentloaded')
  const toggle = action => page.evaluate(value => window.oxlycDesktop.music.elevenConnection(value), action)
  assert.equal((await toggle('status')).connected, false)
  await page.evaluate(async () => {
    const music = window.oxlycDesktop.music
    await music.setSettings({ ...(await music.getSettings()).settings, musicModel: 'music_v2', elevenLabsApiKey: 'isolated-eleven-key' })
  })
  const both = await toggle('login')
  assert.equal(both.mode, 'api')
  assert.equal(both.connected && both.hasApiKey, true)
  assert.doesNotMatch(JSON.stringify(both), /only-in-main-process|isolated-eleven-key/)
  if (process.platform === 'win32') {
    const local = path.join(settings, 'Local State')
    for (let i = 0; i < 150; i++) {
      try { if (JSON.parse(readFileSync(local,'utf8')).os_crypt?.encrypted_key) break } catch { /* startup */ }
      await page.waitForTimeout(100)
    }
  }
  companion = await launch({ ...env, OXLYC_MUSIC_PROCESS: '1' })
  const workbench = await companion.firstWindow()
  await workbench.waitForLoadState('load')
  const compose = () => workbench.evaluate(() => window.musicApp.generate({ prompt: 'test', durationSeconds: 10, title: 'offline' }))
  async function checkChannel(channel) {
    const settings = await workbench.evaluate(() => window.musicApp.sharedSettings())
    assert.equal(settings.musicConnection, channel)
    assert.doesNotMatch(JSON.stringify(settings), /only-in-main-process|isolated-eleven-key/)
    const result = await compose()
    assert.ok(result.ok, result.error)
    assert.equal(result.songId, channel)
    assert.ok(path.resolve(result.filePath).startsWith(musicRoot + path.sep))
  }
  await checkChannel('api')
  assert.equal((await toggle('cli')).mode, 'cli')
  await checkChannel('cli')
  await companion.evaluate(() => { global.dual.identity = null })
  assert.match((await compose()).error, /失效/)
  assert.equal((await toggle('disconnect')).mode, 'cli')
  assert.match((await compose()).error, /登录/)
  await toggle('api')
  await checkChannel('api')
  assert.deepEqual(await companion.evaluate(() => global.dual.calls), ['api', 'cli', 'api'])
  assert.deepEqual(await host.evaluate(() => global.dual.calls), [])
  console.log('PASS: desktop dual login and independent music process route API → CLI → blocked on expiry/disconnect → API.')
} finally {
  await companion?.close()
  await host?.close()
  rmSync(temp, { recursive: true, force: true, maxRetries: 5 })
}
