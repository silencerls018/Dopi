import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'

const root = process.cwd()
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dopi-episodes-'))
const userData = path.join(temp, 'user')
const out = path.join(root, '.tmp/episode-navigation')
fs.mkdirSync(out, { recursive: true })
const entry = path.join(temp, 'main.cjs')
fs.writeFileSync(entry, [
  "const {app,BrowserWindow}=require('electron');",
  'app.setAppPath(' + JSON.stringify(root) + ');',
  "app.commandLine.appendSwitch('disable-background-timer-throttling');app.commandLine.appendSwitch('disable-renderer-backgrounding');",
  "BrowserWindow.prototype.show=function(){};app.on('browser-window-created',(_event,win)=>win.hide());",
  'require(' + JSON.stringify(path.join(root, 'dist-electron/main.js')) + ');',
].join('\n'))
const env = { ...process.env, OXLYC_E2E: '1', OXLYC_E2E_ALLOW_MULTI_INSTANCE: '1', OXLYC_DISABLE_CAPABILITY_CORE: '1',
  OXLYC_ELECTRON_USER_DATA_DIR: userData, OXLYC_SETTINGS_DIR: userData, OXLYC_PROJECTS_DIR: path.join(temp, 'projects'),
  HERMES_HOME: path.join(temp, 'hermes'), OXLYC_HERMES_PYTHON: path.join(temp, 'no-python.exe') }
for (const k of ['ELECTRON_RUN_AS_NODE', 'VITE_DEV_SERVER_URL', 'OXLYC_DESKTOP_DEV']) delete env[k]
const app = await electron.launch({ executablePath: createRequire(import.meta.url)('electron'), args: [entry, '--user-data-dir=' + userData], cwd: root, env })
const page = await app.firstWindow()
const errors = []
page.on('pageerror', error => errors.push(error.message))
page.setDefaultTimeout(6500)
const dock = page.locator('.canvas-scene-switcher')
const current = page.locator('.workbench-current-scene .canvas-scene-switcher__name')
const directory = dock.locator('[data-scene-action="directory"]')
const episode = n => dock.locator('[data-episode="episode:' + n + '"]')
const menu = dock.locator('.canvas-scene-menu')
const options = menu.getByRole('menuitem')
const option = name => menu.getByRole('menuitem', { name, exact: true })
async function screen(name) {
  const clip = await page.evaluate(() => {
    const rail = document.querySelector('.generation-canvas-v2__zoom-bar')?.getBoundingClientRect()
    const menu = document.querySelector('.canvas-scene-menu')?.getBoundingClientRect()
    if (!rail || !menu) return undefined
    const x = Math.max(0, Math.min(rail.left, menu.left) - 14)
    const y = Math.max(0, menu.top - 24)
    const right = Math.min(window.innerWidth, Math.max(rail.right, menu.right) + 16)
    return { x, y, width: right - x, height: window.innerHeight - y }
  })
  await page.screenshot({ path: path.join(out, name + '.png'), clip, scale: 'css' })
}
async function checkGeometry() {
  const result = await menu.evaluate(el => {
    const bounds = node => node.getBoundingClientRect()
    const main = bounds(el.closest('.generation-canvas-v2__main'))
    const rail = bounds(el.closest('.generation-canvas-v2__zoom-bar'))
    const b = bounds(el)
    const trigger = bounds(el.parentElement.querySelector(':scope > button[aria-expanded=true]'))
    const items = [...el.querySelectorAll('[role=menuitem]')]
    return {
      above: b.bottom < rail.top && b.top >= main.top,
      within: b.left >= main.left && b.right <= main.right && el.scrollWidth <= el.clientWidth + 1,
      nearby: b.left < trigger.right && b.right > trigger.left,
      noClippedItems: items.every(item => {
        const rect = bounds(item)
        return rect.height >= 32 && rect.left >= b.left && rect.right <= b.right && rect.bottom <= b.bottom
      }),
    }
  })
  assert.ok(Object.values(result).every(Boolean), JSON.stringify(result))
}
async function waitDock() {
  await dock.locator('[data-episode][aria-current=true]').waitFor({ timeout: 30000 })
  await page.waitForFunction(() => !!document.querySelector('.workbench-current-scene'))
  // The spaces separating actions and tabs must be real, non-clickable gaps.
  const gaps = await dock.evaluate(host => {
    const buttons = [...host.querySelectorAll(':scope > button:not(.scene-created-note)')]
    return buttons.slice(1).map((right, i) => {
      const left = buttons[i]
      const a = left.getBoundingClientRect()
      const b = right.getBoundingClientRect()
      const target = document.elementFromPoint((a.right + b.left) / 2, a.top + a.height / 2)
      return {
        action: left.hasAttribute('data-scene-action') || right.hasAttribute('data-scene-action'),
        width: b.left - a.right,
        clickable: !!target?.closest('button'),
      }
    })
  })
  assert.ok(gaps.some(gap => gap.action))
  for (const gap of gaps) {
    assert.ok(gap.width >= (gap.action ? 10 : 2), JSON.stringify(gap))
    assert.equal(gap.clickable, false)
  }
}
async function openByNumber(n) {
  await directory.click()
  await page.keyboard.type(String(n))
  await page.keyboard.press('Enter')
  await menu.locator('[data-choice^="canvas-"]').first().waitFor()
}
async function checkInProjectSwitch() {
  const stage = page.locator('.generation-canvas-v2[data-viewport-ready=true] .generation-canvas-v2__stage')
  const origin = stage.locator('[data-node-id="keep"]')
  await origin.waitFor()
  await page.locator('.canvas-loading-overlay').waitFor({ state: 'detached' })
  // Playwright clicks auto-wait through a blocking cover. Observe the whole round trip.
  const monitor = await page.evaluateHandle(() => {
    const blocker = '.canvas-loading-overlay, .canvas-loading-underlay[data-loading=true], [inert] .generation-canvas-v2__stage'
    let blockedBy = null
    const observer = new MutationObserver(records => {
      let active = document.querySelector(blocker)
      for (const record of records) {
        for (const node of record.addedNodes) {
          if (node instanceof Element) active ??= node.matches(blocker) ? node : node.querySelector(blocker)
        }
      }
      if (active) {
        blockedBy = active.className
        observer.disconnect()
      }
    })
    observer.observe(document.body, { childList: true, subtree: true, attributeFilter: ['inert', 'data-loading'] })
    return () => {
      observer.disconnect()
      return blockedBy
    }
  })
  await episode(1).click()
  await option('1-2').click()
  await current.filter({ hasText: /^1-2$/ }).waitFor()
  await stage.waitFor()
  assert.equal(await stage.locator('[data-node-id]').count(), 0, 'Empty canvas must not retain the previous scene')
  await episode(1).click()
  await option('1-1').click()
  await current.filter({ hasText: /^1-1$/ }).waitFor()
  await origin.click()
  await stage.locator('[data-node-id="keep"][data-selected=true]').waitFor()
  assert.equal(await monitor.evaluate(stop => stop()), null, 'Switching within a project must never block the canvas')
  await monitor.dispose()
}
try {
  await page.waitForURL(/index\.html/, { waitUntil: 'load' })
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1520, 980))
  const originalNames = await page.evaluate(async () => {
    for (const key of ['oxlyc:splash:v1', 'oxlyc:journey-tour:v1', 'oxlyc:canvas-gesture-hint:v1']) localStorage.setItem(key, 'seen')
    localStorage.setItem('oxlyc:locale:v1', 'zh-CN')
    localStorage.setItem('oxlyc-color-scheme', 'dark')
    localStorage.setItem('oxlyc.canvas-theme.v1', 'flow')
    const scenes = []
    for (let n = 1; n <= 55; n++) {
      const count = [5, 30, 40, 50, 80][n - 1] || 1
      for (let i = 1; i <= count; i++) {
        const name = n + '-' + i
        const nodes = n === 1 && i === 1
          ? [{ id: 'keep', kind: 'video', title: '原场次', prompt: '保留原稿', position: { x: 48, y: 96 } }] : []
        scenes.push({ id: 'canvas-' + name, name, sceneSummary: '场景 ' + name, createdAt: 1, updatedAt: 1,
          snapshot: { nodes, edges: [], groups: [] } })
      }
    }
    scenes.push({ id: 'canvas-legacy', name: '我的素材', createdAt: 1, updatedAt: 1, snapshot: { nodes: [], edges: [], groups: [] } })
    await window.oxlycDesktop.projects.create({ id: 'episodes', name: '剧集导航验证', version: 2,
      payload: { generationCanvas: scenes[0].snapshot, activeGenerationCanvasId: scenes[0].id, generationCanvases: scenes } })
    location.hash = '/studio?projectId=episodes'
    return scenes.map(c => c.name)
  })
  await page.reload()
  await waitDock()
  assert.equal(await current.textContent(), '1-1')
  await directory.click()
  assert.equal(await menu.locator('header > span').textContent(), '55 集')
  await page.keyboard.press('Escape')
  assert.equal(await dock.locator('.workbench-drama-actions').count(), 0)
  await page.locator('.workbench-drama-actions').waitFor()
  await episode(1).click()
  await checkGeometry()
  assert.equal(await options.count(), 5)
  await screen('flow-list')
  await page.keyboard.press('Escape')
  assert.ok(await episode(1).evaluate(e => document.activeElement === e))
  await dock.locator(':scope > button[aria-label="下一页"]').click()
  assert.equal(await current.textContent(), '1-1')
  assert.equal(await episode(1).count(), 0)
  await dock.locator(':scope > button[aria-label="上一页"]').click()
  await checkInProjectSwitch()
  for (const [n, count] of [[2, 30], [3, 40], [4, 50], [5, 50]]) {
    await openByNumber(n)
    assert.equal(await options.count(), count)
    await checkGeometry()
    if (n === 4) {
      await option('4-37').hover()
      assert.match(await menu.locator('.scene-picker-info').textContent(), /场景 4-37/)
      await screen('flow-50')
      await page.keyboard.type('37')
      await page.keyboard.press('Enter')
      assert.equal(await current.textContent(), '4-37')
    } else if (n === 5) {
      await page.keyboard.press('PageDown')
      assert.equal(await options.count(), 30)
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      assert.equal(await current.textContent(), '5-80')
    } else {
      await page.keyboard.press('Escape')
      await page.keyboard.press('Escape')
    }
  }
  await directory.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Enter')
  await option('我的素材').click()
  assert.equal(await current.textContent(), '我的素材')
  await openByNumber(4)
  await option('4-37').click()
  await episode(4).click()
  await screen('flow-current')
  await menu.locator('[data-scene-action=create]').click()
  const name = menu.locator('[name=name]')
  assert.equal(await name.inputValue(), '4-51')
  for (const bad of ['04-037', 'CON']) {
    await name.fill(bad)
    await menu.locator('button[type=submit]').click()
    await menu.getByRole('alert').waitFor()
    assert.equal(await current.textContent(), '4-37')
  }
  await name.fill('4-51')
  await menu.locator('[name=summary]').fill('新场景')
  await menu.locator('button[type=submit]').click()
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await current.textContent(), '4-51')
  await episode(4).click()
  assert.equal(await options.count(), 1)
  assert.equal(await option('4-51').getAttribute('aria-current'), 'true')
  await page.keyboard.press('Escape')
  await dock.locator('[data-scene-action=new]').click()
  await menu.locator('button[type=submit]').click()
  await menu.waitFor({ state: 'hidden' })
  assert.equal(await current.textContent(), '56-1')
  const record = await page.evaluate(async () => {
    const deadline = Date.now() + 12000
    while (Date.now() < deadline) {
      const payload = (await window.oxlycDesktop.projects.read('episodes')).payload
      if (payload.generationCanvases.some(c => c.name === '56-1' && c.id === payload.activeGenerationCanvasId)) return payload
      await new Promise(resolve => setTimeout(resolve, 150))
    }
    throw new Error('New episode did not persist')
  })
  assert.equal(record.generationCanvases.find(c => c.name === '4-51').sceneSummary, '新场景')
  assert.equal(record.generationCanvases.find(c => c.name === '1-1').snapshot.nodes[0].prompt, '保留原稿')
  assert.deepEqual(record.generationCanvases.map(c => c.name), [...originalNames, '4-51', '56-1'])
  await page.evaluate(() => {
    localStorage.setItem('oxlyc-color-scheme', 'light')
    localStorage.setItem('oxlyc.canvas-theme.v1', 'classic')
  })
  await page.reload()
  await waitDock()
  assert.equal(await current.textContent(), '56-1')
  await page.locator('.generation-canvas-v2[data-canvas-theme=classic]').waitFor()
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setSize(1000, 720))
  await openByNumber(3)
  await checkGeometry()
  await screen('classic-40')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  assert.equal(await current.textContent(), '56-1')
  assert.deepEqual(errors, [])
  console.log('Episode navigation passed with 55 initial episodes,', originalNames.length, 'existing canvases and 2 new ones')
} catch (error) {
  console.error(await page.evaluate(() => document.querySelector('.canvas-scene-switcher')?.innerText?.slice(0, 500)), errors)
  await screen('failure').catch(() => {})
  throw error
} finally {
  await app.close()
  fs.rmSync(temp, { recursive: true, force: true, maxRetries: 3 })
}
