// Build the renderer and Electron, then run node tests/ux/canvas-flow-theme-desktop.e2e.mjs.
// Real settings, canvas and media. Keep the test project and preferences outside user data.
/* global getComputedStyle, requestAnimationFrame */
import assert from 'node:assert/strict'
import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const require = createRequire(import.meta.url), root = process.cwd()
const output = path.join(root, '.artifacts/canvas-flow-theme')
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'oxlyc-flow-'))
const entry = path.join(temp, 'main.cjs'), userData = path.join(temp, 'user-data')
fs.mkdirSync(output, { recursive: true })
fs.writeFileSync(entry, [
  "const {app,BrowserWindow,ipcMain}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('force-device-scale-factor','1');app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>{win.hide();win.webContents.setBackgroundThrottling(false)});",
  'const handle=ipcMain.handle.bind(ipcMain);ipcMain.handle=(channel,listener)=>handle(channel,async(...args)=>{',
  "if(channel==='oxlyc:dreamina:status'||channel==='oxlyc:libtv:status')return{installed:false,loggedIn:false};",
  "if(channel==='oxlyc:bots:desktop'&&args[1]?.kind!=='work-state'){const q=args[1];if(q.kind==='prepare')return{profile:'oxlyc',storage:{'group-chats':{}}};if(q.method==='profiles.list')return{profiles:[],bot_mode_protocol:true};if(q.method==='profiles.sessions'||q.method==='session.list')return{sessions:[]};return{};}",
  'return listener(...args);});require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'), OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0' }
delete env.ELECTRON_RUN_AS_NODE; delete env.VITE_DEV_SERVER_URL; delete env.OXLYC_DESKTOP_DEV

function createProject() {
  localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
  localStorage.setItem('oxlyc-color-scheme', 'dark')
  for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
  const art = (id, title, prompt, x, y) => ({
    id, title, prompt, kind: 'image', position: { x, y }, categoryId: 'shots', status: 'success',
    size: { width: 520, height: 292 }, meta: { ratio: '16:9', imageWidth: 1672, imageHeight: 941 },
    result: { type: 'image', id: 'r-' + id, url: 'oxlyc-local://asset/flow-check/assets/' + id + '.webp', createdAt: 100 },
  })
  const audio = { id: 'sound', kind: 'audio', title: '海面上的风 · 主题曲', categoryId: 'shots',
    position: { x: 315, y: 797 }, status: 'success', meta: { audioTag: 'music' },
    result: { id: 'r-sound', type: 'audio', url: 'oxlyc-local://asset/flow-check/assets/voice.wav', createdAt: 300 } }
  const lines = ['暮色抵达港口。', '海雾漫过街道，藏起了归途。', '远处的信号灯亮了三次，', '等候的人终于抬起头。']
  const story = { id: 'text', kind: 'text', title: '开场 · 夜航', categoryId: 'shots',
    position: { x: 120, y: 160 }, size: { width: 330, height: 288 }, status: 'idle', prompt: '',
    contentJson: { type: 'doc', content: lines.map(text => ({ type: 'paragraph', content: [{ type: 'text', text }] })) } }
  const nodes = [story, audio,
    art('neon-harbor', '镜头 01 · 霓虹港湾', '远景，缓缓推近港湾。海面倒映着两岸的霓虹，远方的月轮穿过积雨云。', 575, 125),
    art('daybreak', '镜头 02 · 破晓', '清晨的第一缕光照入船舱。她缓缓睁开眼，望向镜头，眼中映着海面微光。', 1240, 245)]
  const edges = [{ source: 'text', target: 'neon-harbor' }, { source: 'neon-harbor', target: 'daybreak' }]
    .map((edge, i) => ({ ...edge, id: 'edge-' + i, mode: 'reference' }))
  return window.oxlycDesktop.projects.create({ id: 'flow-check', name: '夜航', version: 2,
    payload: { generationCanvas: { nodes, edges, groups: [], selectedNodeIds: [] } } })
}

function seedAssets(project) {
  const assets = path.join(project, 'assets')
  fs.mkdirSync(assets, { recursive: true })
  for (const name of ['daybreak.webp', 'neon-harbor.webp']) fs.copyFileSync(path.join(root, 'public/canvas-scenes', name), path.join(assets, name))
  const rate = 16000, seconds = 8, wav = Buffer.alloc(44 + rate * seconds * 2)
  wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16)
  wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28)
  wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40)
  for (let i = 0; i < rate * seconds; i++) {
    const t = i / rate, envelope = .15 + .85 * Math.abs(Math.sin(t * 7.2) * Math.cos(t * 1.9))
    wav.writeInt16LE(Math.round(Math.sin(t * 2 * Math.PI * 220) * envelope * (t < .8 || t > 7.2 ? 0 : 23000)), 44 + i * 2)
  }
  fs.writeFileSync(path.join(assets, 'voice.wav'), wav)
}

const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd: root, env })
let page
try {
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  await page.waitForLoadState('domcontentloaded')
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1536, 936))
  await page.setViewportSize({ width: 1536, height: 936 })
  const record = await page.evaluate(createProject)
  seedAssets(record.lastKnownRootPath)
  await page.evaluate(() => { location.hash = '/studio?projectId=flow-check' })

  const canvas = page.locator('.generation-canvas-v2')
  const stage = canvas.locator('.generation-canvas-v2__stage')
  const nav = canvas.locator('.canvas-category-strip')
  const ribbon = nav.locator('.category-flow')
  // Read the two decorative surfaces separately from the moving category icons.
  // A single travelling glint cannot satisfy the across-the-strip coverage check.
  const checkSilk = async moving => {
    const samples = await ribbon.evaluate(async el => {
      const layers = [el.querySelector('canvas.category-flow__ribbon'), el.querySelector('.category-flow__current canvas')]
      const pixels = () => layers.map(c => c.getContext('2d').getImageData(0, 0, c.width, c.height).data)
      await new Promise(requestAnimationFrame)
      if (!layers.every(c => c?.checkVisibility({ checkOpacity: true }))) throw new Error('Missing visible ribbon or swirl')
      // Chromium can change a few subpixel values when a GPU surface is first
      // read back. Count actual strokes as well, including invisible repaints.
      const strokes = [0, 0]
      const restore = layers.map((layer, index) => {
        const context = layer.getContext('2d'), stroke = context.stroke
        context.stroke = function (...args) { strokes[index]++; return stroke.apply(this, args) }
        return () => { context.stroke = stroke }
      })
      let previous = pixels()
      const results = []
      for (let frame = 0; frame < 2; frame++) {
        await new Promise(resolve => setTimeout(resolve, 260))
        const next = pixels()
        results.push(next.map((data, index) => {
          const before = previous[index], { width } = layers[index]
          const columns = new Set()
          let visible = 0
          for (let i = 0; i < data.length; i += 4) {
            const a = data[i + 3], b = before[i + 3]
            if (a > 16) visible++
            if (a === b && data[i] === before[i] && data[i + 1] === before[i + 1] && data[i + 2] === before[i + 2]) continue
            // Compare premultiplied values so RGB noise on transparent pixels is ignored.
            const delta = channel => Math.abs(data[i + channel] * a - before[i + channel] * b) / 255
            if (Math.max(Math.abs(a - b), delta(0), delta(1), delta(2)) > 6) columns.add(i / 4 % width)
          }
          return { strokes: strokes[index], visible, coverage: columns.size / width }
        }))
        previous = next
      }
      for (const reset of restore) reset()
      return results
    })
    for (const [strip, swirl] of samples) {
      assert.ok(strip.visible > 100 && swirl.visible > 30, 'both layers retain visible artwork')
      if (moving) {
        assert.ok(strip.coverage > .4, 'silk moves across the category bar ' + JSON.stringify(strip))
        assert.ok(swirl.coverage > .05, 'the selected category swirl moves ' + JSON.stringify(swirl))
      } else {
        assert.equal(strip.strokes + swirl.strokes, 0, 'paused artwork does not repaint')
        assert.equal(strip.coverage + swirl.coverage, 0, 'paused artwork stays visually still')
      }
    }
  }
  const verifyRibbon = async moving => {
    await nav.locator('.category-flow[data-located][data-moving="' + moving + '"]').waitFor()
    assert.equal(await ribbon.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
    if (!moving) assert.equal(await ribbon.evaluate(el => el.getAnimations({ subtree: true })
      .some(a => a.playState === 'running' && a.effect.getTiming().iterations === Infinity)), false)
    await page.waitForFunction(el => {
      const pin = el.querySelector('.category-flow__pin'), orb = el.querySelector('[aria-pressed=true] .canvas-category-orb')
      const center = target => { const r = target.getBoundingClientRect(); return r.x + r.width / 2 }
      return pin && orb && Math.abs(center(pin) - center(orb)) < 2
    }, await nav.elementHandle())
    await checkSilk(moving)
  }
  const audio = stage.locator('[data-node-id="sound"]')
  const media = audio.locator('audio')
  const themeButton = theme => page.locator('[data-canvas-theme-option="' + theme + '"]')
  const motion = page.locator('.canvas-theme-motion input')
  const toggleMotion = async enabled => {
    assert.equal(await motion.isChecked(), !enabled)
    await page.getByText('流动光效', { exact: true }).click()
    assert.equal(await motion.isChecked(), enabled)
    assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.canvas-theme-motion.v1')), String(enabled))
  }
  const palette = page.locator('[data-canvas-appearance-trigger]')
  const photo = async name => {
    await page.mouse.move(850, 153)
    await page.waitForTimeout(320) // allow hover affordances and popover transitions to finish
    await page.screenshot({ path: path.join(output, name + '.png') })
  }
  const reload = async (theme, scheme) => {
    await page.reload()
    await page.locator('html[data-mantine-color-scheme="' + scheme + '"]').waitFor({ state: 'attached' })
    await nav.waitFor()
    await page.locator('.canvas-loading-overlay').waitFor({ state: 'hidden', timeout: 45000 })
    assert.equal(await canvas.getAttribute('data-canvas-theme'), theme)
    await audio.locator('[data-waveform-status=ready]').waitFor()
    await page.getByRole('button', { name: '适应视图', exact: true }).click()
    await page.waitForTimeout(600)
  }
  const closePalette = async () => {
    await page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
    await page.locator('[data-canvas-appearance]').waitFor({ state: 'hidden' })
    await page.mouse.click(850, 160) // dismiss the keyboard tooltip after focus returns to the palette
  }
  const selectTheme = async next => {
    await themeButton(next).click()
    assert.ok(await themeButton(next).isChecked())
    assert.equal(await canvas.getAttribute('data-canvas-theme'), next)
    assert.equal(await page.evaluate(() => localStorage.getItem('oxlyc.canvas-theme.v1')), next)
  }
  const change = async (next, screenshot) => {
    await palette.click()
    await page.locator('[data-appearance-tab=theme]').click()
    assert.ok(await themeButton(await canvas.getAttribute('data-canvas-theme')).isChecked())
    await selectTheme(next)
    if (screenshot) await photo(screenshot)
    await closePalette()
  }
  const background = () => stage.evaluate(el => [el.dataset.canvasBackgroundStyle, el.dataset.canvasBackgroundColor, el.hasAttribute('data-starfield')])
  const frame = () => nav.evaluate(el => {
    const css = getComputedStyle(el)
    return [css.background, css.borderRadius, css.boxShadow, getComputedStyle(el, '::before').background]
  })
  const icons = () => nav.locator('.canvas-category-orb').evaluateAll(orbs => orbs.map(orb => orb.dataset.orbStyle))
  const audioDesign = () => audio.evaluate(el => [
    el, ...el.querySelectorAll('[data-focus-body], .audio-waveform-player, .audio-waveform-toggle, .audio-waveform-track, .audio-waveform-time, .audio-waveform-mute'),
  ].map(part => {
    const css = getComputedStyle(part)
    return [css.width, css.height, css.border, css.color, css.background, css.borderRadius, css.boxShadow, css.filter, css.cursor]
  }))

  await reload('classic', 'dark')
  assert.equal(await ribbon.count(), 0)
  await photo('classic-dark')
  const [original, darkAudio, originals] = await Promise.all([frame(), audioDesign(), icons()])
  assert.equal(originals.length, 6)
  assert.deepEqual(await background(), ['dots', 'default', false])
  await change('flow', 'appearance-dark')
  await verifyRibbon(true)
  await photo('flow-dark')
  assert.notDeepEqual(await frame(), original, 'the category bar actually changes appearance')
  assert.deepEqual(await icons(), originals, 'changing the frame retains the category icons')
  assert.deepEqual(await audioDesign(), darkAudio, 'the existing audio design is out of scope')
  assert.deepEqual(await background(), ['dots', 'default', false])

  // Settings is a second entry into the same preference. Toggling only motion must retain Flow.
  await page.getByRole('button', { name: '设置', exact: true }).first().click()
  await page.locator('[data-settings-tab="general"]').click()
  await themeButton('flow').waitFor()
  assert.ok(await themeButton('flow').isChecked())
  await themeButton('flow').evaluate(el => el.scrollIntoView({ block: 'center' }))
  await photo('settings-dark')
  await selectTheme('classic')
  await selectTheme('flow')
  await toggleMotion(false)
  await verifyRibbon(false)
  await page.getByRole('dialog', { name: '设置', exact: true }).locator('header').getByRole('button', { name: '关闭', exact: true }).click()
  await motion.waitFor({ state: 'hidden' })

  // The saved theme must apply before a second visit to the settings panel.
  await reload('flow', 'dark')
  await verifyRibbon(false)
  await palette.click()
  await page.locator('[data-appearance-tab=theme]').click()
  await toggleMotion(true)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('.canvas-theme-motion small').waitFor()
  await verifyRibbon(false)
  assert.ok(await motion.isChecked(), 'reduced motion preserves the manual choice')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('.canvas-theme-motion small').waitFor({ state: 'hidden' })
  await closePalette()
  await verifyRibbon(true)
  await page.getByRole('button', { name: '进入性能模式', exact: true }).click()
  await verifyRibbon(false)
  await page.getByRole('button', { name: '退出性能模式', exact: true }).click()
  await verifyRibbon(true)
  await audio.locator('.audio-waveform-grip').hover()
  const glow = audio.locator('.audio-waveform-glow')
  assert.ok(await glow.isVisible())
  const track = audio.getByRole('slider')
  await track.hover()
  assert.equal(await glow.isVisible(), false)
  // A click on the canvas waveform seeks and plays. Only a drag stays paused.
  const seeks = await media.evaluateHandle(a => {
    const times = []
    a.addEventListener('seeking', () => times.push(a.currentTime), { once: true })
    return times
  })
  await track.click()
  await page.waitForFunction(a => !a.paused && a.currentTime > 4, await media.elementHandle())
  assert.ok(Math.abs(await seeks.evaluate(times => times[0]) - 4) < .1)
  await seeks.dispose()
  await audio.locator('.audio-waveform-toggle').click()
  await page.waitForFunction(a => a.paused, await media.elementHandle())
  await nav.getByRole('button', { name: '声音', exact: true }).click()
  await canvas.locator('[data-canvas-orb-board="audio"] [data-kind="audio"] [data-waveform-status=ready]').waitFor()
  await verifyRibbon(true)
  await nav.getByRole('button', { name: '分镜', exact: true }).click()
  await verifyRibbon(true)
  const source = stage.locator('[data-node-id="neon-harbor"]')
  await source.click()
  await stage.locator('[data-node-id="neon-harbor"][data-selected="true"]').waitFor()
  assert.equal(await canvas.getAttribute('data-canvas-theme'), 'flow')
  await page.mouse.click(862, 152)

  await page.evaluate(() => localStorage.setItem('oxlyc-color-scheme', 'light'))
  await reload('flow', 'light')
  await verifyRibbon(true)
  await photo('flow-light')
  const lightAudio = await audioDesign()
  // Keep the original contexts observable even after React removes the elements.
  const detachedStrokes = await ribbon.evaluateHandle(el => {
    let count = 0
    for (const surface of el.querySelectorAll('canvas')) {
      const context = surface.getContext('2d'), stroke = context.stroke.bind(context)
      context.stroke = (...args) => {
        if (!surface.isConnected) count++
        return stroke(...args)
      }
    }
    return () => count
  })
  await change('classic', 'appearance-light')
  assert.equal(await ribbon.count(), 0)
  await photo('classic-light')
  assert.equal(await detachedStrokes.evaluate(count => count()), 0, 'classic stops painting detached ribbons')
  await detachedStrokes.dispose()
  assert.deepEqual(await audioDesign(), lightAudio)

  // Use non-default values to catch a theme switch overwriting a previous background.
  await palette.click()
  for (const name of ['网格', '雾蓝']) await page.getByRole('radio', { name, exact: true }).click()
  await closePalette()
  assert.deepEqual(await background(), ['grid', 'mistBlue', false])
  await change('flow')
  assert.deepEqual(await background(), ['grid', 'mistBlue', false])
  await page.getByRole('button', { name: '项目库', exact: true }).click()
  await page.locator('.workbench-shell[data-canvas-shell="flow"]').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '画布', exact: true }).click()
  await page.locator('.workbench-shell[data-canvas-shell="flow"]').waitFor()
  await change('classic')
  await reload('classic', 'light')
  assert.deepEqual(await background(), ['grid', 'mistBlue', false])
  assert.deepEqual(errors, [])
  console.log('PASS: Classic default and restore, Flow ribbon and swirl pixels, synchronized settings, motion preference and performance mode, dark/light, background retention, audio, category and node interaction, library isolation')
} catch (error) {
  await page?.screenshot({ path: path.join(output, 'failure.png') }).catch(() => {})
  throw error
} finally { await app.close() }
