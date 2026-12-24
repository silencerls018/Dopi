// node tests/ux/audio-canvas-playback-desktop.e2e.mjs after building the desktop app.
// Exercise native <audio>, the local asset protocol and real pointer/keyboard gestures.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { _electron as electron } from 'playwright'
import { isolatedElectronLaunchOptions } from './helpers/electronFixture.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
fs.mkdirSync(path.join(root, '.tmp'), { recursive: true })
const temp = fs.mkdtempSync(path.join(root, '.tmp', 'audio-canvas-playback-'))
const { cwd, env } = isolatedElectronLaunchOptions(root, temp)
Object.assign(env, {
  OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_DESKTOP_REMOTE_DEBUGGING_PORT: '0',
  HERMES_HOME: path.join(temp, 'hermes'),
  OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe'),
})
delete env.ELECTRON_RUN_AS_NODE
delete env.VITE_DEV_SERVER_URL
delete env.OXLYC_DESKTOP_DEV
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(
  entry,
  [
    "const { app, BrowserWindow, ipcMain } = require('electron')",
    'app.setAppPath(' + JSON.stringify(root) + ')',
    "app.commandLine.appendSwitch('force-device-scale-factor', '1')",
    "app.commandLine.appendSwitch('disable-background-timer-throttling')",
    "app.commandLine.appendSwitch('disable-renderer-backgrounding')",
    "app.commandLine.appendSwitch('mute-audio')",
    'BrowserWindow.prototype.show = function () {}',
    "app.on('browser-window-created', (_, win) => win.hide())",
    'const handle = ipcMain.handle.bind(ipcMain)',
    'ipcMain.handle = (channel, listener) => handle(channel, (...args) => {',
    "  if (channel === 'oxlyc:tasks:run') throw new Error('No generation allowed')",
    "  if (['oxlyc:dreamina:status', 'oxlyc:libtv:status'].includes(channel)) return { installed: false, loggedIn: false }",
    "  if (channel === 'oxlyc:bots:desktop' && args[1]?.kind !== 'work-state') {",
    "    if (args[1]?.kind === 'prepare') return { profile: 'oxlyc', storage: { 'group-chats': {} } }",
    '    return { profiles: [], sessions: [], bot_mode_protocol: true }',
    '  }',
    '  return listener(...args)',
    '})',
    'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ')',
  ].join('\n'),
)

const projectId = 'audio-canvas-playback'
const duration = 14
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd, env })
const checks = [],
  errors = []
let page

async function openProject() {
  page = await app.firstWindow()
  page.setDefaultTimeout(15000)
  page.on('pageerror', (error) => errors.push(error.message))
  await page.locator('.library-start-actions').waitFor()
  await (
    await app.browserWindow(page)
  ).evaluate((win) => {
    win.unmaximize()
    win.setContentSize(1500, 980)
  })
  const projectRoot = await page.evaluate(async (id) => {
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1'])
      localStorage.setItem(key, 'seen')
    const nodes = [1, 2].map((n) => ({
      id: 'clip-' + n,
      title: '本地声音 ' + n,
      kind: 'audio',
      categoryId: 'shots',
      // Keep both handles accessible when the selected node opens its editor below.
      position: { x: 150 + (n - 1) * 620, y: 210 },
      status: 'success',
      meta: { audioTag: 'voice' },
      result: {
        id: 'result-' + n,
        type: 'audio',
        url: 'oxlyc-local://asset/' + id + '/assets/clip-' + n + '.wav',
        createdAt: n,
        model: 'fixture',
      },
    }))
    const project = await globalThis.oxlycDesktop.projects.create({
      id,
      name: '声音节点试听验收',
      version: 2,
      payload: { generationCanvas: { nodes, edges: [], groups: [], selectedNodeIds: [] } },
    })
    return project.lastKnownRootPath
  }, projectId)
  assert.ok(path.resolve(projectRoot).startsWith(path.resolve(temp) + path.sep))
  fs.mkdirSync(path.join(projectRoot, 'assets'), { recursive: true })
  for (const n of [1, 2]) {
    execFileSync(
      require('@ffmpeg-installer/ffmpeg').path,
      [
        '-v',
        'error',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=' + n * 220,
        '-t',
        String(duration),
        path.join(projectRoot, 'assets', 'clip-' + n + '.wav'),
      ],
      { windowsHide: true },
    )
  }
  await page.evaluate((id) => {
    globalThis.location.hash = '/studio?projectId=' + id
  }, projectId)
  await page.reload()
  await page.locator('.canvas-loading-boundary[aria-busy=false]').waitFor()
}

async function player(card) {
  await card.locator('[data-waveform-status=ready]').waitFor()
  const media = await card.locator('audio').elementHandle()
  assert.equal(await media.evaluate((a) => a.paused), true, 'entering the category cannot start playback')
  const log = await media.evaluateHandle((a) => {
    const events = []
    for (const name of ['play', 'seeking', 'pause'])
      a.addEventListener(name, () => events.push({ name, time: a.currentTime }))
    return events
  })
  const grip = card.locator('.audio-waveform-grip')
  const wave = card.getByRole('slider')
  return { card, media, log, grip, wave }
}

async function point(locator, fraction = 0.5, side = 0) {
  const box = await locator.boundingBox()
  // Deliberately land outside the 14px scrub band while still over the drawn waveform.
  const offset = (side * box.height) / 3
  if (side) assert.ok(Math.abs(offset) > 8, 'waveform must be large enough to test the outer click area')
  return { x: box.x + box.width * fraction, y: box.y + box.height / 2 + offset }
}

async function blankArea(stage) {
  return stage.evaluate((el) => {
    const r = el.getBoundingClientRect()
    for (const dx of [0.75, 0.4, 0.6])
      for (const dy of [0.75, 0.45, 0.25]) {
        const x = r.left + r.width * dx,
          y = r.top + r.height * dy
        const hit = el.ownerDocument.elementFromPoint(x, y)
        if (el.contains(hit) && !hit.closest('[data-node-id], [data-orb-node], [data-board-controls], button, input'))
          return { x, y }
      }
    throw new Error('No uncovered canvas area')
  })
}

async function waitForSelection({ card }, selected) {
  await page.waitForFunction(
    ([el, value]) => el.dataset.selected === value,
    [await card.elementHandle(), String(selected)],
    { timeout: 2000 },
  )
}

async function waitForStop({ media }) {
  // Keep the handle across category navigation to catch detached players that keep running.
  await page.waitForFunction((a) => a.paused && !a.ended, media, { timeout: 2000 })
}

async function playAt(track, fraction, side = 0) {
  const { wave, media, log } = track
  await log.evaluate((events) => {
    events.length = 0
  })
  const { x, y } = await point(wave, fraction, side)
  await page.mouse.click(x, y)
  // The first native seek must match the click, even if the UI thread is busy by the next frame.
  await page.waitForFunction((events) => events.some((e) => e.name === 'seeking'), log, { timeout: 2500 })
  const firstSeek = await log.evaluate((events) => events.find((e) => e.name === 'seeking').time)
  assert.ok(Math.abs(firstSeek - fraction * duration) < 0.15, 'unexpected seek at ' + firstSeek + 's')
  await page.waitForFunction(
    ([a, start]) => !a.paused && !a.muted && !a.seeking && a.currentTime > start + 0.12,
    [media, firstSeek],
    { timeout: 3500 },
  )
  await waitForSelection(track, true)
}

async function drag(start, end) {
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 8 })
  await page.mouse.up()
}

async function waitForCenterX(card, x) {
  // The library applies its latest drag transform on the next animation frame.
  await page.waitForFunction(
    ([el, target]) => {
      const box = el.getBoundingClientRect()
      return Math.abs(box.x + box.width / 2 - target) < 2
    },
    [await card.elementHandle(), x],
    { timeout: 2500 },
  )
}

async function checkMovement(track, other) {
  const { card, wave, grip, media, log } = track
  await log.evaluate((events) => {
    events.length = 0
  })
  const initial = await point(card),
    neighbor = await point(other.card)
  await drag(await point(wave, 0.15), await point(wave, 0.58))
  const time = await media.evaluate((a) => a.currentTime)
  assert.ok(Math.abs(time - duration * 0.58) < 0.15, 'dragging the waveform seeks')
  assert.deepEqual(await point(card), initial)
  const start = await point(grip)
  await drag(start, { x: start.x + 44, y: start.y + 24 })
  await waitForSelection(track, true)
  await waitForCenterX(card, initial.x + 44)
  const edge = await point(wave, 0.42, 1)
  await drag(edge, { x: edge.x - 44, y: edge.y - 24 })
  await waitForCenterX(card, initial.x)
  assert.deepEqual(await point(other.card), neighbor)
  const center = await point(wave)
  await page.mouse.move(center.x, center.y)
  await page.keyboard.down('Space')
  await drag(center, { x: center.x + 45, y: center.y + 20 })
  await page.keyboard.up('Space')
  await waitForCenterX(other.card, neighbor.x + 45)
  assert.equal(await media.evaluate((a) => a.currentTime), time, 'moving or panning cannot seek')
  assert.equal(
    await log.evaluate((events) => events.some((e) => e.name === 'play')),
    false,
    'gestures cannot start playback',
  )
}

async function checkCategory(id, next) {
  const shots = id === 'shots'
  const stage = page.locator(
    shots ? '.generation-canvas-v2__stage' : '[data-canvas-orb-board=audio] .orb-board-viewport',
  )
  const cards = stage.locator(
    shots ? '.generation-canvas-v2-node[data-node-id^="clip-"]' : '[data-orb-node][data-kind=audio]',
  )
  const a = await player(cards.first()),
    b = await player(cards.nth(1))
  await playAt(a, 0.35)
  await page.keyboard.press('Space')
  await waitForStop(a)
  checks.push(id + ' first click and Space over the waveform')

  await checkMovement(a, b)
  checks.push(id + ' scrub, move and pan')

  const blank = await blankArea(stage)
  await playAt(a, 0.29, 1)
  await playAt(a, 0.56)
  await page.mouse.move(blank.x, blank.y)
  await page.keyboard.press('Space')
  await waitForStop(a)
  checks.push(id + ' lower waveform click, seek while playing and Space over blank canvas')

  await playAt(a, 0.72)
  await page.mouse.click(blank.x, blank.y)
  await waitForSelection(a, false)
  await waitForStop(a)
  checks.push(id + ' blank click')

  await playAt(a, 0.17, -1)
  await b.grip.click()
  await waitForSelection(b, true)
  await waitForSelection(a, false)
  await waitForStop(a)
  assert.deepEqual(await b.log.jsonValue(), [], 'selecting the next node cannot start playback')
  checks.push(id + ' upper waveform click and selection change')

  await b.card.locator('.audio-waveform-toggle').click()
  await page.waitForFunction((audio) => !audio.paused && audio.currentTime > 0.12, b.media)
  await a.grip.hover()
  await page.keyboard.press('Space')
  await waitForStop(b)
  await waitForStop(a)
  checks.push(id + ' Space over a different node')

  // With no active player the same shortcut must still audition the hovered clip.
  await page.keyboard.press('Space')
  await waitForSelection(a, true)
  await page.waitForFunction((audio) => !audio.paused, a.media, { timeout: 2000 })
  await b.grip.click({ modifiers: ['Shift'] })
  await waitForSelection(a, true)
  await waitForSelection(b, true)
  assert.equal(await a.media.evaluate((audio) => audio.paused), false, 'adding another node retains the active clip')
  await a.grip.click({ modifiers: ['Shift'] })
  await waitForSelection(a, false)
  await waitForSelection(b, true)
  await waitForStop(a)
  checks.push(id + ' Space audition and deselection within a multi-selection')

  if (shots) {
    // Results hide the original stage without changing its category or selection.
    await playAt(a, 0.24)
    await page.locator('.canvas-category-item[data-canvas-view="results"]').click()
    await page.locator('[data-canvas-orb-board="generated"]').waitFor()
    await waitForStop(a)
    await page.locator('.canvas-category-item[data-category-id="shots"]').click()
    await stage.waitFor({ state: 'visible' })
    assert.equal(await a.media.evaluate((audio) => audio.paused), true)
    checks.push('results overlay pauses the hidden player and returning does not restart it')
  }

  await playAt(a, 0.48)
  await page.locator('.canvas-category-item[data-category-id="' + next + '"]').click()
  await page.locator('.canvas-category-item[data-category-id="' + next + '"][aria-pressed=true]').waitFor()
  await waitForStop(a)
  checks.push(id + ' switch category')
}

try {
  await openProject()
  await checkCategory('shots', 'audio')
  await checkCategory('audio', 'shots')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, checks, temp }))
} catch (error) {
  await page?.screenshot({ path: path.join(temp, 'failure.png'), timeout: 5000 }).catch(() => {})
  console.error({ temp, checks, errors })
  throw error
} finally {
  await app.close()
}
