// Production Electron acceptance with disposable projects and real local media.
/* global window, document, location, DOMMatrixReadOnly, getComputedStyle, requestAnimationFrame */
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
const require = createRequire(import.meta.url)
const root = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-space-'))
const userData = path.join(temp, 'user-data'), output = path.join(root, '.artifacts/canvas-space-gesture-20261017')
fs.mkdirSync(output, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,shell,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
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
    const url = (name) => `oxlyc-local://asset/space-gesture/assets/${name}`
    const nodes = [{ id: 'image', kind: 'image', categoryId: 'shots', title: '海岸构图', position: { x: 180, y: 180 }, size: { width: 320, height: 200 },
      status: 'success', meta: { visualTag: 'scene' }, result: { id: 'new', type: 'image', url: url('new.png'), createdAt: 200, model: 'fixture' },
      history: [{ id: 'old', type: 'image', url: url('old.png'), createdAt: 100, model: 'fixture' }] },
    { id: 'video', kind: 'video', categoryId: 'shots', title: '海岸镜头', position: { x: 650, y: 180 }, status: 'success',
      result: { id: 'v', type: 'video', url: url('clip.mp4'), createdAt: 200, model: 'fixture' } },
    { id: 'audio', kind: 'audio', categoryId: 'shots', title: '环境声音', position: { x: 200, y: 480 }, status: 'success',
      result: { id: 'a', type: 'audio', url: url('sound.wav'), createdAt: 200, model: 'fixture' } }]
    for (const [id, kind, categoryId, renderKind, x] of [
      ['cast-image', 'image', 'cast', 'character-card', 180], ['cast-legacy', 'character', 'cast', 'character-card', 650],
      ['scene-image', 'image', 'scene', 'scene-card', 180], ['scene-legacy', 'scene', 'scene', 'scene-card', 650],
      ['prop-image', 'image', 'prop', 'prop-card', 180], ['custom-image', 'image', 'custom-test', 'prop-card', 180],
    ]) nodes.push({ id, kind, categoryId, renderKind, title: id, position: { x, y: 180 }, size: { width: 320, height: 200 },
      prompt: '分类素材空格预览验收', status: 'success', result: { id, type: 'image', url: url('new.png'), createdAt: 200 } })
    const record = await window.oxlycDesktop.projects.create({ id: 'space-gesture', name: '画布空格手势验收', version: 2,
      payload: { categories: [{id:'custom-test', name:'测试素材组', icon:'', iconName:'IconTag', defaultNodeRenderKind:'shot-frame', order:6, isBuiltin:false}], generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } } })
    const canvas = document.createElement('canvas'); canvas.width = 320; canvas.height = 200
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#316879'; ctx.fillRect(0, 0, 320, 200)
    ctx.fillStyle = '#f3ad72'; ctx.fillRect(0, 0, 160, 200)
    return { root: record.lastKnownRootPath, png: canvas.toDataURL('image/png').split(',')[1] }
  })
  fs.mkdirSync(path.join(seeded.root, 'assets'), { recursive: true })
  for (const name of ['old.png', 'new.png', 'unclassified.png']) fs.writeFileSync(path.join(seeded.root, 'assets', name), Buffer.from(seeded.png, 'base64'))
  // Valid local files allow the real reveal IPC to validate path ownership/existence.
  execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-y','-loop','1','-i',path.join(seeded.root,'assets/new.png'),'-t','8','-an','-c:v','libx264','-pix_fmt','yuv420p',path.join(seeded.root,'assets/clip.mp4')], {windowsHide:true,stdio:'ignore'})
  execFileSync(require('@ffmpeg-installer/ffmpeg').path, ['-y','-f','lavfi','-i','sine=frequency=220:duration=8',path.join(seeded.root,'assets/sound.wav')], {windowsHide:true,stdio:'ignore'})
  await page.evaluate(() => { location.hash = '/studio?projectId=space-gesture' }); await page.reload()
  await page.locator('[data-node-id="image"]').waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
  const errors = []; page.on('pageerror', error => errors.push(error.message))
  const nav = page.locator('.canvas-category-strip')
  const dialog = page.locator('[role="dialog"][aria-modal="true"]')
  const mainStage = page.locator('.generation-canvas-v2__stage')
  const mainWorld = page.locator('.generation-canvas-v2__canvas')
  const camera = world => world.evaluate(el => { const m = new DOMMatrixReadOnly(getComputedStyle(el).transform); return { x:m.e, y:m.f, zoom:m.a } })
  const nodePosition = node => node.evaluate(el => ({ x:el.style.left, y:el.style.top }))
  const center = async node => {
    const media = node.locator('.generation-canvas-v2-node__preview:visible, canvas:visible, img:visible').first()
    const target = await node.getAttribute('data-node-id') && await media.count() ? media : node
    const r = await target.boundingBox()
    assert.ok(r, 'media node is visible')
    const point = { x:r.x+r.width/2, y:r.y+r.height/2 }
    await page.mouse.move(point.x, point.y)
    return point
  }
  const noDialog = async () => assert.equal(await dialog.count(), 0, 'pan/hold must never open media')
  const waitForStillCanvas = async stage =>
    page.waitForFunction(el => !el.hasAttribute('data-viewport-moving'), await stage.elementHandle())
  async function holdAndPan(node, stage, world, label) {
    await waitForStillCanvas(stage)
    const position = await nodePosition(node)
    const start = await center(node), before = await camera(world)
    await page.keyboard.down('Space')
    assert.equal(await stage.getAttribute('data-space-pan'), 'true', label+' enters pan immediately')
    await noDialog()
    await page.waitForTimeout(360)
    await page.mouse.move(start.x+35,start.y+22,{steps:4})
    await page.keyboard.up('Space')
    await page.waitForTimeout(80)
    const after = await camera(world)
    assert.ok(Math.abs(after.x-before.x-35)<2 && Math.abs(after.y-before.y-22)<2, label+' pans without a mouse button')
    assert.deepEqual(await nodePosition(node), position, label+' leaves the node position unchanged')
    assert.equal(await stage.getAttribute('data-space-pan'), null)
    assert.equal(await stage.getAttribute('data-panning'), null)
    await noDialog()
    await center(node)
    await page.keyboard.down('Space')
    await page.waitForTimeout(360)
    await page.keyboard.up('Space')
    await noDialog()
    // Moving within the tap interval still owns the gesture, even if returning.
    const quick = await center(node)
    await page.keyboard.down('Space')
    await page.mouse.move(quick.x+12,quick.y)
    await page.mouse.move(quick.x,quick.y)
    await page.keyboard.up('Space')
    await noDialog()
  }
  async function tapPreview(node, kind) {
    await center(node)
    await page.keyboard.down('Space')
    await noDialog()
    await page.keyboard.up('Space')
    await dialog.waitFor({state:'visible'})
    if (kind === 'video') await page.waitForFunction(() => {
      const video = document.querySelector('[role="dialog"] video')
      return video && !video.paused && video.currentTime > 0
    })
    else assert.ok(await dialog.locator('img').count() > 0)
    await page.keyboard.press('Space')
    await dialog.waitFor({state:'detached'})
  }
  async function tapAudio(node) {
    const audio = node.locator('audio')
    await center(node)
    assert.equal(await audio.evaluate(el => el.paused), true)
    await page.keyboard.down('Space')
    assert.equal(await audio.evaluate(el => el.paused), true, 'audio waits for release')
    await page.keyboard.up('Space')
    await page.waitForFunction(el => !el.paused && el.currentTime > 0, await audio.elementHandle())
    await page.keyboard.press('Space')
    assert.equal(await audio.evaluate(el => el.paused), true, 'second tap pauses')
  }
  for (const kind of ['image','video','audio']) {
    const node = page.locator(`[data-node-id="${kind}"]`)
    await node.waitFor({state:'visible'})
    await holdAndPan(node, mainStage, mainWorld, 'main '+kind)
    if (kind === 'audio') await tapAudio(node)
    else await tapPreview(node,kind)
  }
  const image = page.locator('[data-node-id="image"]')
  await center(image)
  const beforeBlur = await camera(mainWorld)
  await page.keyboard.down('Space')
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.keyboard.up('Space')
  await noDialog()
  assert.equal(await mainStage.getAttribute('data-space-pan'), null, 'blur releases Space')
  await page.mouse.move(500,400)
  await page.waitForTimeout(60)
  assert.deepEqual(await camera(mainWorld),beforeBlur,'blur leaves no stuck pan')
  await center(image)
  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  await page.keyboard.up('Space')
  await noDialog()
  await page.screenshot({path:path.join(output,'main-canvas.png')})
  const categoryChecks = []
  for (const [categoryId, ids] of [['cast', ['cast-image', 'cast-legacy']], ['scene', ['scene-image', 'scene-legacy']],
    ['prop', ['prop-image']], ['custom-test', ['custom-image']]]) {
    await nav.locator(`[data-category-id="${categoryId}"]`).click()
    for (const id of ids) {
      const node = page.locator(`[data-node-id="${id}"]`)
      await node.waitFor({ state: 'visible' })
      await waitForStillCanvas(mainStage)
      await page.evaluate(nodeId => window.dispatchEvent(new CustomEvent('oxlyc-focus-generation-node', { detail: { nodeId } })), id)
      // The focus animation starts on the next frame. Measure panning only
      // once that camera move has finished, including on slower renderers.
      await page.waitForFunction(el => el.dataset.focusFlash === 'true', await node.elementHandle())
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      await waitForStillCanvas(mainStage)
      for (const pinned of [true, false]) {
        const p = await center(node); await page.mouse.click(p.x, p.y)
        const composer = node.locator('[data-inline-composer]')
        await composer.waitFor()
        if (await composer.getAttribute('data-composer-pinned') !== String(pinned)) await node.locator('[data-node-composer-pin]').click()
        await page.evaluate(() => document.activeElement?.blur())
        await holdAndPan(node, mainStage, mainWorld, `${id}/${pinned}`)
        await tapPreview(node, 'image')
        const point = await center(node)
        await page.mouse.dblclick(point.x, point.y)
        await dialog.waitFor({ state: 'visible' })
        assert.match(await dialog.locator('img').getAttribute('src'), /\/new\.png/)
        if (id === 'prop-image' && pinned) await page.screenshot({ path: path.join(output, 'prop-space-preview.png') })
        await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' })
        categoryChecks.push(`${id}/${pinned ? 'pinned' : 'floating'}`)
      }
    }
  }
  await nav.locator('[data-category-id="audio"]').click()
  await page.locator('[data-canvas-orb-board="audio"]').waitFor()
  const audioStage = page.locator('.orb-board-viewport'), audioWorld = page.locator('[data-orb-board-world]')
  await page.getByRole('button', { name: '适应画布', exact: true }).click()
  await page.waitForTimeout(100)
  const audioNode = page.locator('[data-orb-node][data-kind="audio"]').first()
  await holdAndPan(audioNode, audioStage, audioWorld, 'audio category')
  await tapAudio(audioNode)
  await nav.locator('[data-category-id="shots"]').click()
  await nav.getByRole('button',{name:'成果',exact:true}).click()
  const boardStage = page.locator('.orb-board-viewport'), boardWorld = page.locator('[data-orb-board-world]')
  await boardStage.waitFor({state:'visible'})
  const mainBeforeBoard = await camera(mainWorld)
  for (const [kind,tab] of [['image','图片'],['video','视频'],['audio','声音']]) {
    await page.getByRole('tab',{name:new RegExp('^'+tab)}).click()
    await page.getByRole('button',{name:'适应画布',exact:true}).click()
    await page.waitForTimeout(100)
    const node = page.locator(`[data-orb-node][data-kind="${kind}"]`).first()
    await holdAndPan(node,boardStage,boardWorld,'results '+kind)
    if (kind === 'audio') {
      await tapAudio(node)
      // A focused play button must not auto-click on key-up after panning.
      const toggle = node.locator('.audio-waveform-toggle')
      await toggle.focus()
      await holdAndPan(node,boardStage,boardWorld,'results focused audio')
      assert.equal(await node.locator('audio').evaluate(el => el.paused),true)
      // The waveform is normally pointer-locked for seeking, but Space still pans.
      const track = node.locator('.audio-waveform-track')
      const p = await center(track), c = await camera(boardWorld)
      await page.keyboard.down('Space')
      await page.mouse.move(p.x+20,p.y+10)
      await page.keyboard.up('Space')
      await page.waitForTimeout(80)
      assert.ok((await camera(boardWorld)).x-c.x >= 19)
      assert.equal(await node.locator('audio').evaluate(el => el.paused),true)
    } else await tapPreview(node,kind)
    assert.deepEqual(await camera(mainWorld),mainBeforeBoard,'results must not move the hidden main canvas')
  }
  // Normal toolbar keyboard activation remains available.
  const videoTab = page.getByRole('tab',{name:/^视频/})
  await videoTab.hover(); await videoTab.focus(); await page.keyboard.press('Space')
  assert.equal(await videoTab.getAttribute('aria-selected'),'true')
  // A focused text input retains spaces, even while hovering a canvas node.
  await page.evaluate(() => {
    const input = document.createElement('input'); input.id='space-edit-test'
    input.style.cssText='position:fixed;left:0;top:0;z-index:99999'
    document.body.append(input); input.focus()
  })
  await center(page.locator('[data-orb-node]').first())
  await page.keyboard.press('Space')
  assert.equal(await page.locator('#space-edit-test').inputValue(),' ')
  await noDialog()
  await page.locator('#space-edit-test').evaluate(el => el.remove())
  await page.screenshot({path:path.join(output,'results-canvas.png')})
  await page.getByRole('button',{name:'素材库',exact:true}).first().click()
  await page.locator('[data-asset-browser-scroll]').waitFor({state:'visible'})
  const libraryAudio = page.locator('[data-audio-asset-row]').first()
  await libraryAudio.scrollIntoViewIfNeeded()
  const libraryToggle = libraryAudio.locator('.audio-waveform-toggle')
  await libraryToggle.hover(); await libraryToggle.focus()
  await page.keyboard.press('Space')
  await page.waitForFunction(el => !el.paused && el.currentTime > 0, await libraryAudio.locator('audio').elementHandle())
  await page.keyboard.press('Space')
  assert.equal(await libraryAudio.locator('audio').evaluate(el => el.paused),true,'unhandled library audio preserves native Space activation')
  const libraryImage = page.locator('[data-preview-asset-id]').filter({has:page.locator('img')}).first()
  await libraryImage.scrollIntoViewIfNeeded()
  await tapPreview(libraryImage,'image')
  assert.deepEqual(errors,[])
  fs.writeFileSync(path.join(output,'evidence.json'),JSON.stringify({passed:true, rendererErrors:errors,categoryChecks,checks:['main/results image, video, audio','audio category playback','hold + hover pan','hold without movement','quick movement and return','tap only on release','actual video/audio playback','audio pause','focus on player button','waveform pan','blur cleanup','key repeat','hidden main canvas isolation','toolbar Space','text input Space']},null,2))
  console.log('PASS: category image Space/double-click in 12 pinned/floating cases; main/results/audio-category Space, real video/audio playback, pan priority, input/focus/repeat/blur guards and viewport isolation')
} catch (error) {
  if(page) { await page.screenshot({path:path.join(output,'failure.png')}).catch(()=>{}); console.error((await page.locator('body').innerText()).slice(-1500)) }
  throw error
} finally { await app.close() }
