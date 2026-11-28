// Isolated real-Electron upload/download exercise. No user files or CNB writes.
const { app, BrowserWindow, ipcMain } = require('electron')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'prompt-sync-electron-'))
const settings = path.join(root, 'settings')
const remote = path.join(root, 'remote.git')
const seed = path.join(root, 'seed')
const build = path.resolve(process.env.OXLYC_PROMPT_TEST_BUILD || 'dist-electron')
process.env.OXLYC_SETTINGS_DIR = settings
app.setPath('userData', path.join(root, 'user-data'))
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
let win, failed = false, unresponsive = false
app.whenReady().then(async () => {
  fs.mkdirSync(seed); fs.mkdirSync(settings)
  git(root, 'init', '--bare', '-q', remote)
  git(seed, 'init', '-q'); git(seed, 'config', 'user.name', 'Isolated test'); git(seed, 'config', 'user.email', 'test@example.invalid')
  const bundleDir = path.join(seed, 'oxlyc/resources/prompt-library')
  fs.mkdirSync(bundleDir, { recursive: true })
  fs.writeFileSync(path.join(bundleDir, 'prompts.json'), JSON.stringify({ schema: 'oxlyc-prompt-bundle/v2', prompts: [] }))
  git(seed, 'add', '.'); git(seed, 'commit', '-q', '-m', 'seed'); git(seed, 'branch', '-M', 'prompt-library')
  git(seed, 'remote', 'add', 'origin', remote); git(seed, 'push', '-q', '-u', 'origin', 'prompt-library')
  const covers = path.join(settings, 'prompt-library-covers'); fs.mkdirSync(covers)
  const fd = fs.openSync(path.join(covers, 'fixture.mp4'), 'w')
  try { const block = Buffer.alloc(1024 * 1024, 0x5a); for (let i = 0; i < 128; i++) fs.writeSync(fd, block) } finally { fs.closeSync(fd) }
  fs.writeFileSync(path.join(settings, 'prompt-library-user.json'), JSON.stringify([{
    id: 'user-native-fixture', title: 'Synthetic video', prompt: 'Isolated test', promptType: 'video', mediaType: 'video',
    mediaUrl: 'oxlyc-local://prompt-cover/fixture.mp4', origin: 'user', source: 'Mine', sourceId: 'user', sourceUrl: '', tags: [],
  }]))
  const { syncOnce } = require(path.join(build, 'promptLibrary/remotePromptSync.js'))
  const { resetUserPromptCache } = require(path.join(build, 'promptLibrary/userPromptStore.js'))
  const runs = []
  ipcMain.handle('probe', () => true)
  ipcMain.handle('sync', async (event, download) => {
    if (download) { process.env.OXLYC_SETTINGS_DIR = path.join(root, 'download-settings'); resetUserPromptCache() }
    let ticks = 0, maxGap = 0, previous = performance.now()
    const phases = []
    const timer = setInterval(() => { const now = performance.now(); maxGap = Math.max(maxGap, now - previous); previous = now; ticks++ }, 5)
    try {
      const result = await syncOnce({ remote, branch: 'prompt-library' }, undefined, progress => {
        phases.push(progress.phase); event.sender.send('progress', progress)
      })
      runs.push({ direction: download ? 'download' : 'upload', ticks, maxMainGapMs: Math.round(maxGap), phases: [...new Set(phases)],
        pushed: result.pushed, added: result.added })
      return { pushed: result.pushed, added: result.added }
    } finally { clearInterval(timer) }
  })
  const preload = path.join(root, 'preload.cjs')
  fs.writeFileSync(preload, `const {contextBridge,ipcRenderer}=require('electron');contextBridge.exposeInMainWorld('probeApi',{
    ping:()=>ipcRenderer.invoke('probe'),sync:download=>ipcRenderer.invoke('sync',download),
    progress:listener=>ipcRenderer.on('progress',(_e,value)=>listener(value))});`)
  win = new BrowserWindow({ show: false, webPreferences: { preload, sandbox: false, contextIsolation: true, backgroundThrottling: false } })
  win.on('unresponsive', () => { unresponsive = true })
  await win.loadURL('data:text/html,<html><body><input id="input"><p id="progress"></p></body></html>')
  const renderer = await win.webContents.executeJavaScript(`(async()=>{
    const results=[]; window.probeApi.progress(p=>document.getElementById('progress').textContent=p.phase);
    for(const download of [false,true]){
      let ticks=0,maxPing=0,active=true,inflight=false;
      const timer=setInterval(async()=>{if(inflight)return;inflight=true;const start=performance.now();await window.probeApi.ping();
        if(active){ticks++;maxPing=Math.max(maxPing,performance.now()-start);document.getElementById('input').value=String(ticks)}inflight=false},10);
      try {const result=await window.probeApi.sync(download);results.push({ticks,maxPingMs:Math.round(maxPing),...result})}
      finally {active=false;clearInterval(timer)}
    } return results;
  })()`)
  assert.equal(runs[0].pushed, 1); assert.equal(runs[1].added, 1)
  for (const run of runs) { assert.ok(run.ticks > 10); assert.ok(run.maxMainGapMs < 250, JSON.stringify(run)) }
  for (const result of renderer) { assert.ok(result.ticks > 5); assert.ok(result.maxPingMs < 500, JSON.stringify(result)) }
  assert.equal(unresponsive, false)
  const report = { passed: true, realElectron: true, syntheticMediaMiB: 128, runs, renderer, unresponsive, remoteWasLocal: true }
  const output = path.resolve('.artifacts/prompt-sync-responsive'); fs.mkdirSync(output, { recursive: true })
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report))
}).catch(error => { failed = true; console.error(error) }).finally(async () => {
  win?.destroy()
  if (path.dirname(root) !== path.resolve(os.tmpdir()) || !path.basename(root).startsWith('prompt-sync-electron-')) throw new Error('Invalid cleanup directory')
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {})
  app.exit(failed ? 1 : 0)
})
