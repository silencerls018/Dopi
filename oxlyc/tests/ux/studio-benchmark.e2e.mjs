// Run from oxlyc after building the renderer and Electron main process.
// node tests/ux/studio-benchmark.e2e.mjs <output-directory> [samples] [light|dark] [node-count] [--direct | --verify-loading]
import { _electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  checkInitialScripts, checkLanguageSwitch, checkTaskDetails, checkTextCanvasScripts, privateMemoryMiB,
} from './helpers/studioStartup.mjs'
const require = createRequire(import.meta.url)
const repo = process.cwd()
const output = path.resolve(process.argv[2] || '.tmp/studio-benchmark-' + Date.now())
// Keep the historical benchmark comparable. The direct route skips settings and ten reads
// of the same project, which otherwise hide the first cost of reaching the canvas.
const direct = process.argv.includes('--direct')
const verify = process.argv.includes('--verify-loading')
assert.ok(!direct || !verify, 'Use --direct for timing or --verify-loading for interaction checks')
const count = Number(process.argv[3] || 3), theme = process.argv[4] || 'dark', total = Number(process.argv[5] || 240)
assert.ok(['light','dark'].includes(theme) && Number.isInteger(total) && total > 0 && Number.isInteger(count) && count > 0)
fs.mkdirSync(output, { recursive: true })
const samples = []
const bench = { date: new Date(), platform: os.platform(), os: os.release(), arch: os.arch(), cpu: os.cpus()[0].model,
  ram: os.totalmem(), node: process.version, head: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  theme, total, direct, verify, samples }
const scriptBytes = files => files.reduce((sum, file) => sum + fs.statSync(path.join(repo, 'dist/assets', file)).size, 0)
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
for (let run = 1; run <= count; run++) {
  const root = fs.mkdtempSync(path.join(output, 'profile-'))
  const entry = path.join(root, 'bench.cjs')
  fs.writeFileSync(entry, [
    "const {app,BrowserWindow,ipcMain}=require('electron')",
    "app.setAppPath(" + JSON.stringify(repo) + ")",
    "for (const flag of ['disable-background-timer-throttling','disable-renderer-backgrounding','disable-backgrounding-occluded-windows']) app.commandLine.appendSwitch(flag)",
    "BrowserWindow.prototype.show=function(){};BrowserWindow.prototype.maximize=function(){}",
    // file: scripts can be absent from PerformanceResourceTiming on desktop.
    "global.__rendererScripts = new Set()",
    "app.once('browser-window-created',(_,w)=>w.webContents.session.webRequest.onCompleted({urls:['file://*/*']},d=>{",
    "const file=new URL(d.url).pathname.split('/').pop()",
    "if(d.webContentsId===w.webContents.id && file.endsWith('.js'))global.__rendererScripts.add(file)}))",
    "app.on('browser-window-created',(_,w)=>{w.hide();w.setContentSize(1440,900);w.webContents.setBackgroundThrottling(false)})",
    "const handle=ipcMain.handle.bind(ipcMain)",
    "ipcMain.handle=(c,fn)=>handle(c,(...args)=>{",
    "if(c==='oxlyc:dreamina:status'||c==='oxlyc:libtv:status')return {installed:false,loggedIn:false}",
    "if(c==='oxlyc:bots:desktop'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return {profiles:[],bot_mode_protocol:true};return {sessions:[]}}",
    "return fn(...args)})",
    "global.__benchModules=()=>Object.keys(require.cache).map(f=>f.split('\\\\').join('/'))",
    'require(' + JSON.stringify(path.join(repo,'dist-electron/entry.js')) + ')',
  ].join('\n'))
  const env = { ...process.env, OXLYC_E2E:'1', OXLYC_E2E_ALLOW_MULTI_INSTANCE:'1', OXLYC_DISABLE_CAPABILITY_CORE:'1',
    OXLYC_ELECTRON_USER_DATA_DIR:path.join(root,'user'), OXLYC_SETTINGS_DIR:path.join(root,'settings'),
    OXLYC_PROJECTS_DIR:path.join(root,'projects'), OXLYC_CAPABILITY_DIR:path.join(root,'capability'),
    HERMES_HOME:path.join(root,'hermes'), OXLYC_HERMES_PYTHON:path.join(root,'unconfigured-python.exe'),
    OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT:'0' }
  for(const k of ['VITE_DEV_SERVER_URL','OXLYC_RENDERER_URL','ELECTRON_RUN_AS_NODE','OXLYC_DESKTOP_DEV','OXLYC_MUSIC_PROCESS']) delete env[k]
  const start = performance.now()
  const app = await _electron.launch({ executablePath:require('electron'), args:[entry], cwd:repo, env, timeout:60000 })
  const s = {run, errors:[]}
  let page
  const snapshot = async kind => {
    if (run === 1) await page.screenshot({path:path.join(output,kind+'.png'),scale:'css'})
  }
  const memory = async kind => {
    const list = await app.evaluate(({ app, BrowserWindow }) => {
      const pid = BrowserWindow.getAllWindows()[0].webContents.getOSProcessId()
      return app.getAppMetrics().map(({ pid: id, type, serviceName, memory }) => ({
        pid: id, type, serviceName, mainRenderer: id === pid, ...memory,
      }))
    })
    s[kind+'Processes'] = list
    s[kind+'PrivateMiB'] = privateMemoryMiB(list)
    for (const k of ['workingSetSize','privateBytes']) s[kind+'_'+k] = list.every(item => Number.isFinite(item[k])) ?
      list.reduce((sum,x) => sum+x[k],0)/1024 : null
  }
  const nextPaint = () => page.evaluate(() => new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(null)))))
  const wait = async selector => {
    await page.waitForFunction(sel => document.querySelector(sel)?.getBoundingClientRect().width > 0, selector)
    await nextPaint()
  }
  try {
    page = await app.firstWindow()
    page.setDefaultTimeout(60000)
    page.on('pageerror',e=>s.errors.push(e.message))
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1440,900))
    await page.waitForLoadState('domcontentloaded')
    await wait('.oxlyc-library-heading__title')
    s.launchMs = performance.now()-start
    bench.electron = await app.evaluate(()=>process.versions.electron)
    await sleep(900)
    await memory('empty')
    s.modules = await app.evaluate(()=>{
      const names=global.__benchModules()
      return {main:names.filter(n=>n.includes('/dist-electron/')).length, dependencies:names.filter(n=>n.includes('/node_modules/')).length}
    })
    s.firstLoad = await page.evaluate(()=>({
      dom:document.querySelectorAll('*').length, size:[innerWidth,innerHeight,devicePixelRatio],
      resources:performance.getEntriesByType('resource').filter(e=>e.name.endsWith('.js')).map(e=>e.name.split('/').pop()),
      paint:performance.getEntriesByType('paint').map(e=>[e.name,e.startTime])
    }))
    const scripts = () => app.evaluate(() => Array.from(global.__rendererScripts))
    s.firstLoad.resources = [...new Set([...s.firstLoad.resources, ...await scripts()])]
    s.firstLoad.jsBytes = scriptBytes(s.firstLoad.resources)
    assert.ok(s.firstLoad.jsBytes > 0, 'No startup scripts observed')
    console.log('start',run,s.launchMs,s.firstLoad.size,s.modules,s.firstLoad.jsBytes)
    if (verify) checkInitialScripts(s.firstLoad)
    await snapshot('empty')
    if (await page.locator('[data-interface-scale-skip]').count()) await page.locator('[data-interface-scale-skip]').click()
    if (verify) {
      const input = page.locator('[data-new-project-dialog] input[data-autofocus]')
      const name = '首次启动检查'
      const click = performance.now()
      await page.locator('.library-start-card--primary').click()
      await input.fill(name)
      assert.equal(await input.inputValue(), name)
      s.firstInputMs = performance.now() - click
      await page.keyboard.press('Escape')
      await input.waitFor({ state: 'hidden' })
      assert.ok(!(await scripts()).some(file => file.startsWith('ProjectWorkbench-')))
    }
    await page.evaluate(async ({theme,total})=>{
      localStorage.setItem('oxlyc:locale:v1','zh-CN')
      localStorage.setItem('oxlyc-color-scheme',theme)
      localStorage.setItem('oxlyc.canvasGesture.scheme','modifier-zoom')
      for(const key of ['oxlyc:splash:v1','oxlyc:journey-tour:v1','oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key,'seen')
      const titles = ['折光来信','漂流的岛','春日记录','山下的夏天','冬夜列车','声音手记','下一站，海边','雾港纪事']
      const chapters=['渡轮靠岸','候船室','窗外的雨','海风吹来的信','返航','散场之后']
      const doc = text => ({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]})
      for (const [idx,name] of titles.entries()) {
        const n = idx===7?total:4
        const nodes = Array.from({length:n},(_,i)=>({id:'shot-'+i,kind:'text',categoryId:'shots',status:'idle',
          title: String(i+1).padStart(2,'0')+'  '+chapters[i%chapters.length],prompt:'',
          position:{x:(i%16)*410,y:Math.floor(i/16)*290},size:{width:360,height:220},
          contentJson:doc('薄雾散去，渡轮缓缓靠岸。远处的汽笛声响起，岸边的人向前走了几步。')}))
        const snapshot={nodes,edges:nodes.slice(1).map((node,i)=>({id:'e-'+i,source:nodes[i].id,target:node.id,mode:'reference'})),groups:[],selectedNodeIds:[]}
        await window.oxlycDesktop.projects.create({id:'study-'+idx,name,payload:{generationCanvas:snapshot,
          generationCanvases:[{id:'scene-1',name:'1-1',snapshot,createdAt:1,updatedAt:1}],activeGenerationCanvasId:'scene-1',
          workbenchDocument:{version:1,title:name,contentJson:doc('场景一 · 海港，清晨。'),updatedAt:1}}})
      }
      location.hash='/studio'
    },{theme,total})
    const reload = performance.now()
    await page.reload({waitUntil:'domcontentloaded'})
    await wait('[data-project-card]:nth-child(8)')
    s.libraryMs=performance.now()-reload
    await sleep(700); await memory('library'); await snapshot('library')
    if (!direct) {
      const open = page.getByRole('button',{name:'设置',exact:true})
      const a=performance.now()
      await open.evaluate(el=>el.click()); await wait('[data-settings-tab="general"]')
      s.settingsMs=performance.now()-a
      await page.locator('[data-settings-tab="general"]').evaluate(el=>el.click())
      await wait('[data-settings-panel="general"]')
      await sleep(500); await snapshot('settings')
      if (verify) await checkLanguageSwitch(page, scripts)
      await page.keyboard.press('Escape')
      await page.locator('.settings-frame').waitFor({state:'hidden'})
      await sleep(350)
      s.read10Ms=await page.evaluate(async ()=>{
        const t=performance.now()
        for(let i=0;i<10;i++) if(!await window.oxlycDesktop.projects.readAsync('study-7')) throw Error('Project missing')
        return performance.now()-t
      })
    }
    const p=performance.now()
    await page.locator('[data-project-card]').filter({hasText:'雾港纪事'}).evaluate(el=>el.click())
    await wait('.workbench-shell__body[aria-busy="false"]')
    s.projectMs=performance.now()-p
    const canvas = page.getByRole('button',{name:'画布',exact:true})
    await canvas.waitFor()
    const c=performance.now()
    await canvas.evaluate(el=>el.click())
    await page.waitForFunction(n=> document.querySelector('.generation-canvas-v2[data-viewport-ready="true"]') &&
      !document.querySelector('.canvas-loading-overlay') && !!document.querySelector('.generation-canvas-v2__canvas [data-node-id]') &&
      +document.querySelector('[data-minimap-node-count]')?.dataset.minimapNodeCount===n, total)
    await nextPaint()
    s.canvasMs=performance.now()-c; console.log('canvas',run,s.canvasMs)
    s.toCanvasMs=performance.now()-p
    s.canvasScripts = await scripts()
    s.canvasJsBytes = scriptBytes(s.canvasScripts)
    if (total === 240 && (verify || direct)) checkTextCanvasScripts(s, direct)
    await sleep(1200); await memory('canvas'); await snapshot('canvas')
    const cdp=await page.context().newCDPSession(page)
    await cdp.send('Performance.enable')
    const metrics=async()=>Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m=>[m.name,m.value]))
    const prev=await metrics()
    Object.assign(s,await page.evaluate(async()=>{
      const stage=document.querySelector('.generation-canvas-v2__stage'),layer=stage.querySelector('.generation-canvas-v2__canvas')
      const rect=stage.getBoundingClientRect(),frames=[],moves=new Set()
      let last=performance.now()
      for(let i=0;i<120;i++) {
        stage.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.x+rect.width*.5,clientY:rect.y+rect.height*.5,
          deltaY:i%40<20?6:-6}))
        await new Promise(requestAnimationFrame)
        const now=performance.now();frames.push(now-last);last=now
        moves.add(layer.style.transform)
      }
      const sorted=[...frames].sort((a,b)=>a-b)
      return {panMs:frames.reduce((s,x)=>s+x,0),panP95:sorted[Math.ceil(sorted.length*.95)-1],panFrames:frames,
        transforms:moves.size,dom:document.querySelectorAll('*').length,rendered:layer.querySelectorAll('[data-node-id]').length}
    }))
    const post=await metrics()
    s.panTaskMs=(post.TaskDuration-prev.TaskDuration)*1000
    s.panScriptMs=(post.ScriptDuration-prev.ScriptDuration)*1000
    s.jsHeapMiB=post.JSHeapUsedSize/1048576
    assert.ok(s.transforms>5)
    await sleep(800); await memory('settled')
    if (verify) await checkTaskDetails(page, scripts)
    assert.deepEqual(s.errors,[])
    samples.push(s)
    fs.writeFileSync(path.join(output,'results.json'),JSON.stringify(bench,null,2))
    console.log(JSON.stringify(Object.fromEntries(Object.entries(s).filter(([,v])=>typeof v==='number'))))
  } catch(e) {
    console.error(s.errors,await page?.evaluate(()=>document.body.innerText.slice(0,460)).catch(()=>null))
    await page?.screenshot({path:path.join(output,'failure.png')}).catch(()=>{})
    throw e
  } finally {await app.close()}
}
