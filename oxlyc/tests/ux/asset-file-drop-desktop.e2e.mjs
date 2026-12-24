// Run after building the desktop app. Real renderer, file import IPC and project saves.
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
const temp = fs.mkdtempSync(path.join(root, '.tmp', 'asset-file-drop-'))
const projectId = 'asset-file-drop'
const { env, cwd } = isolatedElectronLaunchOptions(root, temp)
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
  `
  const { app, BrowserWindow, ipcMain } = require('electron')
  app.setAppPath(${JSON.stringify(root)})
  app.commandLine.appendSwitch('force-device-scale-factor', '1')
  app.commandLine.appendSwitch('disable-background-timer-throttling')
  app.commandLine.appendSwitch('disable-renderer-backgrounding')
  BrowserWindow.prototype.show = function () {}
  app.on('browser-window-created', (_, win) => win.hide())
  const handle = ipcMain.handle.bind(ipcMain)
  ipcMain.handle = (channel, listener) => handle(channel, (...args) => {
    if (channel === 'oxlyc:tasks:run') throw new Error('No generation allowed')
    if (['oxlyc:dreamina:status', 'oxlyc:libtv:status'].includes(channel)) return { installed: false, loggedIn: false }
    if (channel === 'oxlyc:bots:desktop' && args[1]?.kind !== 'work-state') {
      if (args[1]?.kind === 'prepare') return { profile: 'oxlyc', storage: { 'group-chats': {} } }
      return { profiles: [], sessions: [], bot_mode_protocol: true }
    }
    return listener(...args)
  })
  require(${JSON.stringify(path.join(root, 'dist-electron/main.js'))})
`,
)

function fixture(name, source, ...options) {
  const file = path.join(temp, name)
  execFileSync(
    require('@ffmpeg-installer/ffmpeg').path,
    ['-v', 'error', '-f', 'lavfi', '-i', source, '-t', '1', ...options, file],
    { windowsHide: true },
  )
  return file
}
const audio = (name, hz) => fixture(name, 'sine=frequency=' + hz)
const image = (name, color) => fixture(name, 'color=c=' + color + ':s=160x90', '-frames:v', '1')
const app = await electron.launch({ executablePath: require('electron'), args: [entry], cwd, env })
let page
const checks = [],
  errors = []
try {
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
    const project = await window.oxlycDesktop.projects.create({
      id,
      name: '本地文件拖入验收',
      version: 2,
      payload: { generationCanvas: { nodes: [], edges: [], groups: [], selectedNodeIds: [] } },
    })
    location.hash = '/studio?projectId=' + id
    return project.lastKnownRootPath
  }, projectId)
  assert.ok(path.resolve(projectRoot).startsWith(path.resolve(temp) + path.sep))
  const ready = async () => {
    await page.reload()
    await page.locator('.canvas-loading-boundary[aria-busy=false]').waitFor()
  }
  const category = async (id) => {
    const button = page.locator(`.canvas-category-item[data-category-id="${id}"]`)
    await button.click()
    await page.locator(`.canvas-category-item[data-category-id="${id}"][aria-pressed=true]`).waitFor()
  }
  const cdp = await page.context().newCDPSession(page)
  const drop = async (target, files, { overCard = false, revealFrom } = {}) => {
    const data = { items: [], files, dragOperationsMask: 1 }
    if (revealFrom) {
      assert.equal(await target.isVisible(), false)
      const b = await revealFrom.boundingBox()
      for (const type of ['dragEnter', 'dragOver']) {
        await cdp.send('Input.dispatchDragEvent', { type, x: b.x + b.width / 2, y: b.y + b.height / 2, data })
      }
    }
    await target.waitFor()
    const { x, y } = await target.evaluate((el, overCard) => {
      const r = el.getBoundingClientRect()
      for (const [dx, dy] of [
        [0.62, 0.46],
        [0.72, 0.7],
        [0.42, 0.75],
        [0.8, 0.3],
      ]) {
        const x = r.left + r.width * dx,
          y = r.top + r.height * dy
        const hit = document.elementFromPoint(x, y)
        if (el.contains(hit) && (overCard || !hit.closest('[data-node-id], [data-orb-node], [data-board-controls]')))
          return { x, y }
      }
      throw new Error('Drop destination is covered')
    }, overCard)
    // Chromium supplies actual file handles and its usual protected-mode drag data.
    if (!revealFrom) await cdp.send('Input.dispatchDragEvent', { type: 'dragEnter', x, y, data })
    await cdp.send('Input.dispatchDragEvent', { type: 'dragOver', x, y, data })
    if (!(await target.evaluate((el) => el.closest('.generation-canvas-v2__stage') != null))) {
      await page.locator('[data-media-drag-over]').waitFor()
      // Keep holding the file longer than the sidebar's usual hover close delay.
      if (revealFrom) await page.waitForTimeout(400)
      assert.ok(await target.isVisible())
    }
    await cdp.send('Input.dispatchDragEvent', { type: 'drop', x, y, data })
    await page.locator('[data-media-drag-over]').waitFor({ state: 'detached' })
  }
  const saved = () =>
    JSON.parse(fs.readFileSync(path.join(projectRoot, '.oxlyc/project.json'), 'utf8')).payload.generationCanvas.nodes
  const expected = []
  const verifySaved = async (categoryId, ...types) => {
    expected.push(...types.map((type) => categoryId + '/' + type))
    const end = Date.now() + 10000
    while (Date.now() < end) {
      const nodes = saved()
      if (nodes.length >= expected.length && nodes.every((node) => node.result?.url && node.status === 'success')) break
      await page.waitForTimeout(100)
    }
    const nodes = saved()
    assert.deepEqual(nodes.map((node) => node.categoryId + '/' + node.result?.type).sort(), [...expected].sort())
    for (const node of nodes) {
      assert.equal(node.status, 'success')
      assert.ok(node.result.url.startsWith('oxlyc-local://asset/' + projectId + '/'))
    }
  }
  await ready()
  const library = page.locator('[data-canvas-orb-board=audio]')
  const board = library.locator('.orb-board-viewport')
  const card = (name) => library.locator(`[data-kind=audio][aria-label="${name}"]`)
  const verifyArrival = async (...names) => {
    for (const name of names) {
      await card(name).getByText('刚导入', { exact: true }).waitFor()
      assert.equal(await card(name).getAttribute('data-audio-arrival'), 'upload')
    }
    const selected = library.locator('[data-orb-node][data-selected=true]')
    assert.equal(await selected.count(), 1)
    assert.ok(names.includes(await selected.getAttribute('aria-label')))
    assert.ok(
      await selected.evaluate((el) => {
        const r = el.getBoundingClientRect(),
          view = el.closest('.orb-board-viewport').getBoundingClientRect()
        const rail = el.closest('.orb-board-viewport').querySelector('.orb-board-header').getBoundingClientRect()
        return r.left > rail.right && r.right < view.right && r.top > view.top && r.bottom < view.bottom
      }),
    )
    assert.ok(
      await library.locator('audio').evaluateAll((clips) => clips.length > 0 && clips.every((clip) => clip.paused)),
    )
  }
  const stage = page.locator('.generation-canvas-v2__stage')
  const wrongAudio = audio('不应导入.mp3', 260)
  const wrongImage = image('不应导入.png', 'black')
  for (const [id, color] of [
    ['cast', 'red'],
    ['scene', 'blue'],
    ['prop', 'green'],
  ]) {
    await category(id)
    await drop(stage, [image(id + '.png', color), wrongAudio])
    await verifySaved(id, 'image')
    await stage.locator('.generation-canvas-v2-node[data-kind=asset]').first().waitFor()
  }
  checks.push('cast, scene and prop canvases import images and ignore incompatible siblings')

  await category('audio')
  await drop(board, [audio('声音样本.wav', 440)])
  await verifySaved('audio', 'audio')
  await card('声音样本').locator('[data-waveform-status=ready]').waitFor()
  await verifyArrival('声音样本')
  checks.push('blank audio library accepts a local WAV and renders the waveform')
  const original = await card('声音样本')
    .locator('audio')
    .evaluate((el) => el.src)
  await drop(card('声音样本'), [audio('新增对白.wav', 480)], { overCard: true })
  await verifySaved('audio', 'audio')
  await verifyArrival('新增对白')
  assert.equal(
    await card('声音样本')
      .locator('audio')
      .evaluate((el) => el.src),
    original,
  )
  checks.push('drop over an existing waveform adds a new clip without replacing the original')

  await library.getByRole('tab', { name: /^音乐/ }).click()
  await drop(board, [audio('片尾曲.mp3', 550), wrongImage, audio('开场曲.flac', 660)])
  await verifySaved('audio', 'audio', 'audio')
  await verifyArrival('片尾曲', '开场曲')
  assert.match(await library.locator('[role=tab][aria-selected=true]').innerText(), /^音乐/)
  assert.equal(await card('声音样本').count(), 0)
  checks.push('music filter keeps both accepted clips in a mixed batch')

  await library.getByRole('tab', { name: /^人声/ }).click()
  await board.click({ button: 'right', position: { x: 280, y: 240 } })
  const choose = page.waitForEvent('filechooser')
  await library.getByRole('menuitem', { name: '上传', exact: true }).click()
  await (await choose).setFiles(audio('右键对白.wav', 720))
  await verifySaved('audio', 'audio')
  await verifyArrival('右键对白')
  assert.match(await library.locator('[role=tab][aria-selected=true]').innerText(), /^人声/)
  checks.push('context upload has the same arrival and classification behavior')

  await category('shots')
  const video = fixture('视频.mp4', 'testsrc=size=160x90:rate=12', '-c:v', 'libx264', '-pix_fmt', 'yuv420p')
  await drop(stage, [video, image('照片.png', 'orange'), audio('分镜声音.m4a', 770)])
  await verifySaved('shots', 'video', 'image', 'audio')
  checks.push('one mixed drop on the shots canvas saves video, image and audio')

  const sidebar = page.locator('.asset-browser-panel')
  const grid = sidebar.locator('[data-asset-browser-scroll]')
  const rail = page.getByRole('button', { name: '素材库', exact: true }).first()
  await drop(grid, [audio('悬停导入.wav', 810)], { revealFrom: rail })
  await page.waitForFunction(
    async (projectId) => {
      const assets = await window.oxlycDesktop.assets.list({ projectId, limit: 100 })
      return assets.items.some((asset) => asset.name.includes('悬停导入'))
    },
    projectId,
    { polling: 150 },
  )
  checks.push('dragging a file over the collapsed asset rail opens and holds the panel until drop')
  const openSidebar = async () => {
    await rail.hover()
    if (!(await sidebar.isVisible())) await rail.click()
    await sidebar.hover()
  }
  await openSidebar()
  await sidebar.getByRole('button', { name: '图片', exact: true }).click()
  await sidebar.getByRole('button', { name: '角色', exact: true }).click()
  await drop(grid, [image('角色照片.png', 'purple'), wrongAudio])
  await verifySaved('cast', 'image')
  await openSidebar()
  await sidebar.locator('[data-preview-asset-id]').filter({ hasText: '角色照片' }).waitFor()
  await sidebar.getByRole('button', { name: '音频', exact: true }).click()
  await sidebar.getByRole('button', { name: '音效', exact: true }).click()
  await drop(grid, [audio('雨声.wav', 880)])
  await verifySaved('audio', 'audio')
  await openSidebar()
  await sidebar.getByRole('group', { name: '雨声' }).waitFor()
  checks.push('sidebar image and sound-effect subcategories create correctly classified project references')

  const prompts = page.getByRole('button', { name: '提示词库', exact: true }).first()
  await prompts.click()
  await page.locator('.prompt-library-new').click()
  const draft = page.locator('.prompt-library-composer textarea')
  await draft.fill('未保存的草稿')
  await drop(grid, [audio('风声.wav', 990)], { revealFrom: rail })
  await verifySaved('audio', 'audio')
  await prompts.hover()
  await draft.waitFor()
  assert.equal(await draft.inputValue(), '未保存的草稿')
  checks.push('file hover restores the previous panel and preserves its unsaved prompt')

  await ready()
  await category('audio')
  await library.getByRole('tab', { name: /^音乐/ }).click()
  await card('片尾曲').waitFor()
  await card('开场曲').waitFor()
  await library.getByRole('tab', { name: /^音效/ }).click()
  await card('雨声').locator('[data-waveform-status=ready]').waitFor()
  await verifySaved('audio')
  assert.equal(await library.locator('[data-audio-arrival]').count(), 0)
  checks.push('reload retains classifications without duplicate nodes or stale markers')

  await category('shots')
  await stage.click({ button: 'right', position: { x: 260, y: 230 } })
  await page.locator('.generation-canvas-v2__context-node-menu [data-node-kind=image]').click()
  await page.locator('.ProseMirror:visible').first().click()
  await page.keyboard.type('@')
  await page.getByRole('button', { name: '浏览全部素材', exact: true }).click()
  const dialog = page.locator('[data-asset-browser-dialog]')
  await dialog.getByRole('button', { name: '视频', exact: true }).click()
  const sample = fixture('参考样片.mp4', 'color=c=purple:s=160x90', '-c:v', 'libx264')
  await drop(dialog.locator('[data-asset-browser-scroll]'), [sample, wrongImage])
  await dialog.getByRole('button', { name: /参考样片/ }).waitFor()
  const assets = await page.evaluate(
    async (projectId) => (await window.oxlycDesktop.assets.list({ projectId, limit: 100 })).items,
    projectId,
  )
  assert.ok(assets.some((asset) => asset.name.includes('参考样片')))
  assert.ok(!assets.some((asset) => asset.name.includes('不应导入')), 'Rejected files must not be copied')
  checks.push('video picker accepts video only and the drop does not fall through to the underlying canvas')
  assert.deepEqual(errors, [])
  console.log(JSON.stringify({ passed: true, checks, temp }))
} catch (error) {
  await page?.screenshot({ path: path.join(temp, 'failure.png'), timeout: 5000 }).catch(() => {})
  console.error({ temp, checks, errors })
  throw error
} finally {
  await app.close()
}
