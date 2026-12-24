// Production Electron acceptance: native file routing and real local image editing, isolated from user projects.
import assert from 'node:assert/strict'
import { openSceneMenu } from './helpers/canvasScenes.mjs'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-orb-'))
const userData = path.join(temp, 'user-data'), output = path.join(root, '.artifacts/canvas-results-20261017')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,shell,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'global.__revealed=[];shell.showItemInFolder=(file)=>global.__revealed.push(file);',
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow(); page.setDefaultTimeout(20000)
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1440, 1000))
  const seeded = await page.evaluate(async () => { localStorage.setItem('oxlyc:locale:v1', 'zh-CN'); localStorage.setItem('oxlyc-color-scheme', 'dark')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    const url = (name) => `oxlyc-local://asset/orb-desktop/assets/${name}`
    const nodes = [{ id: 'image', kind: 'image', categoryId: 'shots', title: '海岸构图', position: { x: 180, y: 180 }, size: { width: 320, height: 200 },
      status: 'success', meta: { visualTag: 'scene' }, result: { id: 'new', type: 'image', url: url('new.png'), createdAt: 200, model: 'fixture' },
      history: [{ id: 'old', type: 'image', url: url('old.png'), createdAt: 100, model: 'fixture' }] },
    { id: 'video', kind: 'video', categoryId: 'custom-test', title: '海岸镜头', position: { x: 650, y: 180 }, status: 'success',
      result: { id: 'v', type: 'video', url: url('clip.mp4'), createdAt: 200, model: 'fixture' } },
    { id: 'audio', kind: 'audio', categoryId: 'audio', title: '环境声音', position: { x: 200, y: 180 }, status: 'success',
      result: { id: 'a', type: 'audio', url: url('sound.wav'), createdAt: 200, model: 'fixture' } }]
    const record = await window.oxlycDesktop.projects.create({ id: 'orb-desktop', name: '成果与分组管理验收', version: 2,
      payload: { categories: [{id:'custom-test', name:'测试素材组', icon:'', iconName:'IconTag', defaultNodeRenderKind:'shot-frame', order:6, isBuiltin:false}], generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#316879'; ctx.fillRect(0, 0, 320, 200)
    ctx.fillStyle = '#f3ad72'; ctx.fillRect(0, 0, 160, 200)
    return { root: record.lastKnownRootPath, png: canvas.toDataURL('image/png').split(',')[1] }
  })
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  for (const name of ['old.png', 'new.png', 'unclassified.png']) fs.writeFileSync(path.join(seeded.root, 'assets', name), Buffer.from(seeded.png, 'base64'))
  // Valid local files allow the real reveal IPC to validate path ownership/existence.
  execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-y','-loop','1','-i',path.join(seeded.root,'assets/new.png'),'-t','1','-an','-c:v','libx264','-pix_fmt','yuv420p',path.join(seeded.root,'assets/clip.mp4')], {windowsHide:true,stdio:'ignore'})
  execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-y','-f','lavfi','-i','sine=frequency=220:duration=1',path.join(seeded.root,'assets/sound.wav')], {windowsHide:true,stdio:'ignore'})
  await page.evaluate(() => { location.hash = '/studio?projectId=orb-desktop' }); await page.reload()
  await page.locator('[data-node-id="image"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  const nav = page.locator('.canvas-category-strip')
  assert.equal(await page.locator('.canvas-orb-navigation, .workbench-generation__timeline, .workbench-generation__timeline-handle, .generation-node-timeline-notch').count(), 0)
  assert.deepEqual((await nav.locator('.canvas-category-label').allTextContents()).slice(0, 6), ['分镜','角色','场景','道具','声音','成果'])
  await nav.getByRole('button', {name:'管理分组', exact:true}).click()
  const manager = page.locator('.canvas-category-manager')
  assert.equal(await manager.locator('.category-delete-button').count(), 1)
  for (const id of ['shots','cast','scene','prop','audio']) assert.equal(await manager.locator('[data-category-row="'+id+'"] .category-delete-button').count(), 0)
  await page.screenshot({path:path.join(output,'group-manager.png')})
  await manager.getByRole('button',{name:'删除分组「测试素材组」',exact:true}).click()
  await page.locator('[data-confirm-dialog-cancel]').click()
  assert.equal(await manager.getByRole('button',{name:'删除分组「测试素材组」',exact:true}).count(),1)
  await manager.getByRole('button',{name:'删除分组「测试素材组」',exact:true}).click()
  await page.locator('[data-confirm-dialog-confirm]').click()
  await page.waitForFunction(async()=>{const r=await window.oxlycDesktop.projects.read('orb-desktop'); return !r.payload.categories.some(c=>c.id==='custom-test') && r.payload.generationCanvas.nodes.find(n=>n.id==='video').categoryId==='shots'})
  await nav.getByRole('button',{name:'新建分组',exact:true}).click()
  await page.locator('[data-confirm-dialog-input]').fill('临时分组')
  await page.locator('[data-confirm-dialog-confirm]').click()
  // The open manager lists the same group. Verify the new navigation button itself.
  await nav.locator('.canvas-category-items').getByRole('button',{name:'临时分组',exact:true}).waitFor()
  if (!(await manager.isVisible())) await nav.getByRole('button',{name:'管理分组',exact:true}).click()
  await manager.getByRole('button',{name:'删除分组「临时分组」',exact:true}).click()
  await page.locator('[data-confirm-dialog-confirm]').click()
  await page.waitForFunction(async()=>{const r=await window.oxlycDesktop.projects.read('orb-desktop');return !r.payload.categories.some(c=>!c.isBuiltin)})
  await page.reload()
  await page.locator('.canvas-loading-overlay').waitFor({state:'hidden'})
  assert.equal(await nav.getByRole('button',{name:'临时分组',exact:true}).count(),0)
  async function assertCanvasCoverage() {
    for (const selector of ['[data-canvas-orb-board]', '.orb-board-viewport']) {
      const bounds = await page.locator(selector).evaluate((element) => {
        const frame = element.closest('.generation-canvas-v2__main').getBoundingClientRect(), rect = element.getBoundingClientRect()
        return { top: rect.top - frame.top, left: rect.left - frame.left,
          width: rect.width - frame.width, height: rect.height - frame.height }
      })
      for (const [edge, delta] of Object.entries(bounds)) assert.ok(Math.abs(delta) < 1, `${selector} must cover canvas ${edge}: ${delta}`)
    }
  }
  async function openBoard() {
    await nav.getByRole('button',{name:'成果',exact:true}).click()
    await page.locator('[data-canvas-orb-board] h2').waitFor()
    assert.equal(await page.locator('[data-canvas-orb-board] h2').innerText(),'成果')
    assert.equal(await nav.isVisible(),true)
    await assertCanvasCoverage()
    const menu = await openSceneMenu(page, 1)
    await menu.locator('[data-scene-action="create"]').click({ trial: true })
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'hidden' })
  }
  async function assertFilterRail() {
    const rail = page.locator('.orb-board-header'), tabs = rail.getByRole('tab')
    assert.equal(await rail.getByRole('tablist').getAttribute('aria-orientation'), 'vertical')
    assert.equal(await tabs.locator('.dot-matrix-icon').count(), await tabs.count())
    const frame = await page.locator('[data-canvas-orb-board]').boundingBox(), railBox = await rail.boundingBox()
    assert.ok(railBox.x - frame.x <= 16 && railBox.width <= 132, 'compact filters hug the canvas left edge')
    const boxes = await tabs.evaluateAll(items => items.map(item => { const r = item.getBoundingClientRect(); return { x:r.x, y:r.y, height:r.height, overflow:item.scrollWidth-item.clientWidth } }))
    for (let i = 1; i < boxes.length; i++) assert.ok(boxes[i].y >= boxes[i-1].y + boxes[i-1].height, 'filters stack vertically')
    for (const box of boxes) assert.ok(box.overflow <= 1, 'filter icon, label and count fit inside the rail')
  }
  const world = page.locator('[data-orb-board-world]')
  const camera = () => world.evaluate(el => { const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); return { x:m.e, y:m.f, zoom:m.a } })
  const positions = () => page.locator('[data-orb-node]').evaluateAll(items => Object.fromEntries(items.map(el => [el.dataset.orbNode, { x:el.style.left, y:el.style.top }])))
  await openBoard()
  await assertFilterRail()
  await page.getByRole('tab', {name:/^全部/}).focus()
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.getByRole('tab', {name:/^图片/}).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('End')
  assert.equal(await page.getByRole('tab', {name:/^声音/}).getAttribute('aria-selected'), 'true')
  await page.keyboard.press('Home')
  assert.equal(await page.getByRole('tab', {name:/^全部/}).getAttribute('aria-selected'), 'true')
  await page.getByRole('tab', { name: /^视频/ }).click()
  const video = page.locator('[data-orb-node][data-kind=video]')
  const initialVideo = await video.boundingBox(), frame = await page.locator('[data-canvas-orb-board]').boundingBox()
  await page.getByText('部分首屏内容暂未就绪，已进入画布；预览会继续加载，失败的素材可在节点中检查。', {exact:true}).waitFor({state:'hidden',timeout:15000})
  const target = { x:frame.x+frame.width-initialVideo.width-24, y:frame.y+24 }
  await page.mouse.move(initialVideo.x+20,initialVideo.y+12); await page.mouse.down()
  await page.mouse.move(target.x+20,target.y+12,{steps:8}); await page.mouse.up()
  await page.waitForTimeout(100)
  const topVideo = await video.boundingBox()
  assert.ok(Math.abs(topVideo.y-target.y)<2, 'video can move into the former clipped top strip')
  assert.equal(await video.evaluate(el => { const r=el.getBoundingClientRect(); return document.elementFromPoint(r.x+12,r.y+12)?.closest('[data-orb-node]')===el }), true, 'top of video remains visible and hit-testable')
  await page.screenshot({path:path.join(output,'top-edge-video.png')})
  await page.getByRole('button',{name:'整理画布',exact:true}).click()
  await page.waitForTimeout(100)
  assert.deepEqual(await positions(), { [await video.getAttribute('data-orb-node')]: { x:'0px', y:'40px' } })
  await page.getByRole('button',{name:'撤销位置调整',exact:true}).click()
  await page.waitForTimeout(100)
  assert.ok(Math.abs((await video.boundingBox()).y-target.y)<2, 'undo restores the previous layout and camera')
  await page.getByRole('button',{name:'重做位置调整',exact:true}).click()
  await page.waitForTimeout(100)
  const tidyVideo = await video.boundingBox(), railBox = await page.locator('.orb-board-header').boundingBox()
  assert.ok(tidyVideo.x >= railBox.x+railBox.width && tidyVideo.y > frame.y+90, 'tidy fits content clear of floating controls')
  await video.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在文件资源管理器中打开', exact: true }).click()
  assert.deepEqual(await app.evaluate(() => global.__revealed), [path.join(seeded.root, 'assets/clip.mp4')])
  await page.getByRole('tab', { name: /^图片/ }).click()
  await page.getByRole('button',{name:'适应画布',exact:true}).click()
  await page.waitForTimeout(100)
  const images = page.locator('[data-orb-node][data-kind=image]'), beforeGroup = await positions()
  const boxes = await images.evaluateAll(items=>items.map(el=>{const r=el.getBoundingClientRect();return{x:r.x,y:r.y,right:r.right,bottom:r.bottom}}))
  await page.mouse.move(Math.min(...boxes.map(b=>b.x))-12,Math.min(...boxes.map(b=>b.y))-12); await page.mouse.down()
  await page.mouse.move(Math.max(...boxes.map(b=>b.right))+12,Math.max(...boxes.map(b=>b.bottom))+12,{steps:8}); await page.mouse.up()
  assert.equal(await page.locator('[data-orb-node][data-selected=true]').count(),2,'left-drag marquee selects both image nodes')
  const firstImage = await images.first().boundingBox()
  await page.mouse.move(firstImage.x+20,firstImage.y+12); await page.mouse.down()
  await page.mouse.move(firstImage.x+70,firstImage.y+52,{steps:6}); await page.mouse.up()
  await page.waitForTimeout(80)
  const movedGroup = await positions()
  for (const id of Object.keys(beforeGroup)) assert.notDeepEqual(movedGroup[id],beforeGroup[id],'selected nodes move together')
  await page.keyboard.press('Control+z'); await page.waitForTimeout(80)
  assert.deepEqual(await positions(),beforeGroup,'undo restores group drag')
  await page.keyboard.press('Control+Shift+z'); await page.waitForTimeout(80)
  assert.deepEqual(await positions(),movedGroup,'redo restores group drag')
  await page.getByRole('button',{name:'整理画布',exact:true}).click()
  await page.waitForTimeout(100)
  const blank = {x:frame.x+frame.width-50,y:frame.y+frame.height/2}
  await page.mouse.move(blank.x,blank.y)
  const beforeWheel = await camera()
  await page.mouse.wheel(0,80); await page.waitForTimeout(120)
  const afterWheel = await camera()
  assert.equal(afterWheel.zoom,beforeWheel.zoom); assert.ok(afterWheel.y<beforeWheel.y,'plain wheel pans vertically')
  await page.keyboard.down('Shift'); await page.mouse.wheel(0,80); await page.keyboard.up('Shift'); await page.waitForTimeout(120)
  const afterShift = await camera()
  assert.equal(afterShift.zoom,afterWheel.zoom); assert.ok(afterShift.x<afterWheel.x,'Shift+wheel pans horizontally')
  await page.keyboard.down('Control'); await page.mouse.wheel(0,-80); await page.keyboard.up('Control'); await page.waitForTimeout(120)
  assert.ok((await camera()).zoom>afterShift.zoom,'Ctrl+wheel zooms')
  const beforePan = await camera()
  await page.mouse.down({button:'right'}); await page.mouse.move(blank.x-40,blank.y+30,{steps:6}); await page.mouse.up({button:'right'}); await page.waitForTimeout(100)
  assert.ok((await camera()).x<beforePan.x,'right drag pans'); assert.equal(await page.getByRole('menu').count(),0)
  await page.locator('.orb-board-viewport').focus()
  const beforeSpace = await camera()
  await page.keyboard.down('Space'); await page.mouse.move(blank.x-80,blank.y+60,{steps:6}); await page.keyboard.up('Space'); await page.waitForTimeout(100)
  assert.notDeepEqual(await camera(),beforeSpace,'Space+pointer movement pans like the main canvas')
  await page.getByRole('button',{name:'整理画布',exact:true}).click()
  await page.waitForTimeout(100)
  const savedPositions = await positions(), savedCamera = await camera()
  await nav.getByRole('button',{name:'角色',exact:true}).click(); await openBoard()
  await page.getByRole('tab',{name:/^图片/}).click()
  assert.deepEqual(await positions(),savedPositions); assert.deepEqual(await camera(),savedCamera,'layout and camera survive leaving the board')
  await page.waitForTimeout(1800)
  console.log('thumbnail state', await page.locator('[data-canvas-orb-board]').evaluate(el => ({ images: el.querySelectorAll('img').length, hidden: document.hidden })))
  const old = page.locator('[data-orb-node$=":image:old"]'); await old.click({ button: 'right' })
  await page.getByRole('menuitem', { name: '在文件资源管理器中打开', exact: true }).click()
  assert.equal((await app.evaluate(() => global.__revealed)).at(-1), path.join(seeded.root, 'assets/old.png'))
  await old.click({ button: 'right' })
  await page.screenshot({ path: path.join(output, 'generated-image-menu.png') })
  await page.getByRole('menuitem', { name: '编辑图片', exact: true }).click()
  const toolbar = page.getByRole('toolbar', { name: '图片操作', exact: true })
  await toolbar.waitFor()
  await toolbar.getByRole('button', { name: '变换', exact: true }).click()
  await page.getByRole('menuitem', { name: '水平翻转', exact: true }).click()
  await page.waitForFunction(async () => {
    const record = await window.oxlycDesktop.projects.read('orb-desktop')
    return record.payload.generationCanvas.nodes.some(n => n.meta?.source === 'image-flip-h' && n.result?.url?.startsWith('oxlyc-local://'))
  }, undefined, { timeout: 20000 })
  // Read the durable project after the debounced snapshot has caught up with its event log.
  await page.waitForTimeout(1200)
  const record = JSON.parse(fs.readFileSync(path.join(seeded.root, '.oxlyc/project.json'), 'utf8'))
  const original = record.payload.generationCanvas.nodes.find(n => n.id === 'image')
  const edited = record.payload.generationCanvas.nodes.find(n => n.meta?.source === 'image-flip-h')
  assert.equal(original.result.id, 'new'); assert.equal(original.history[0].id, 'old')
  assert.ok(edited.history.some(r => r.url.endsWith('/old.png')))
  const relative = decodeURIComponent(new URL(edited.result.url).pathname).split('/').slice(2).join('/')
  assert.ok(fs.existsSync(path.join(seeded.root, relative)))
  await openBoard()
  await page.getByRole('tab', { name: /^声音/ }).click()
  assert.equal(await page.locator('[data-orb-node][data-kind=audio]').count(),1)
  await nav.getByRole('button',{name:'角色',exact:true}).click()
  assert.equal(await page.locator('[data-canvas-orb-board]').count(),0)
  await openBoard()
  await page.getByRole('tab', { name: /^图片/ }).click()
  await page.screenshot({path:path.join(output,'results.png')})
  await page.setViewportSize({ width: 650, height: 800 })
  await assertFilterRail()
  await page.screenshot({ path: path.join(output, 'narrow-tabs.png') })
  assert.equal(await nav.isVisible(), true)
  const navBox=await nav.boundingBox(), headerBox=await page.locator('.orb-board-header').boundingBox()
  assert.ok(headerBox.y>=navBox.y+navBox.height,'results header stays below category navigation')
  await assertCanvasCoverage()
  await page.setViewportSize({width:360,height:760})
  await assertFilterRail(); await assertCanvasCoverage()
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=360),'narrow screen has no horizontal page overflow')
  const controlsBox = await page.locator('.orb-board-controls').boundingBox(), appearanceBox = await page.locator('.generation-canvas-v2__background-controls').boundingBox()
  assert.ok(appearanceBox.y+appearanceBox.height<=controlsBox.y,'narrow appearance controls stay clear of results actions')
  await page.screenshot({path:path.join(output,'phone-width-filters.png')})
  await page.setViewportSize({width:1440,height:1000})
  await nav.getByRole('button',{name:'声音',exact:true}).click()
  await page.locator('[data-canvas-orb-board=audio]').waitFor()
  await assertFilterRail(); await assertCanvasCoverage()
  await page.screenshot({path:path.join(output,'audio-filters.png')})
  await openBoard()
  await page.evaluate(()=>document.documentElement.setAttribute('data-mantine-color-scheme','light'))
  await page.screenshot({path:path.join(output,'light-results.png')})
  await page.evaluate(()=>document.documentElement.setAttribute('data-mantine-color-scheme','dark'))
  const saved=await page.evaluate(()=>window.oxlycDesktop.projects.read('orb-desktop'))
  assert.equal(saved.payload.generationCanvas.nodes.find(n=>n.id==='video').categoryId,'shots')
  assert.equal(saved.payload.categories.filter(c=>c.isBuiltin).length,5)
  assert.equal(saved.payload.categories.some(c=>!c.isBuiltin),false)
  await page.evaluate(async()=>{
    localStorage.setItem('oxlyc.canvas-appearance.v1', JSON.stringify({style:'solid',color:'default',starfield:true,starfieldStyle:'space'}))
    await window.oxlycDesktop.projects.create({id:'empty-results',name:'空项目验收',version:2,payload:{}})
    location.hash='/studio?projectId=empty-results'
  })
  await page.reload()
  await nav.getByRole('button',{name:'成果',exact:true}).waitFor()
  assert.equal(await page.locator('[data-canvas-orb-board]').count(),0)
  await openBoard()
  assert.equal(await page.locator('[data-orb-node]').count(),0)
  const sky = page.locator('[data-canvas-orb-board] > canvas').first()
  await sky.waitFor()
  assert.deepEqual(await sky.boundingBox(), await page.locator('[data-canvas-orb-board]').boundingBox(), 'starfield also fills the background behind navigation')
  await page.screenshot({path:path.join(output,'empty-results-full-background.png')})
  await page.setViewportSize({width:1440,height:1000})
  await assertCanvasCoverage()
  await page.screenshot({path:path.join(output,'wide-empty-results-full-background.png')})
  await page.evaluate(()=>{location.hash='/studio?projectId=orb-desktop&step=preview'})
  await page.reload()
  await nav.getByRole('button',{name:'成果',exact:true}).waitFor()
  assert.equal(await page.locator('.workbench-generation__timeline-handle').count(),0)
  assert.deepEqual(errors, [])
  fs.writeFileSync(path.join(output, 'evidence.json'), JSON.stringify({ nativeRevealPaths: await app.evaluate(() => global.__revealed),
    originalResult: original.result.id, editedFileExists: true, editedNodeId: edited.id, rendererErrors: errors }, null, 2))
  console.log('PASS: production Electron full-viewport node drag, dot-matrix vertical filters, marquee and group drag, tidy + undo/redo, shared pan/zoom, layout persistence, narrow controls, audio filters, native file reveal, historical image flip and original preservation, group deletion, project isolation')
} catch (error) {
  if (page) { console.error((await page.locator('body').innerText()).slice(-3000)); await page.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {}) }
  throw error
} finally { await app.close() }
