// node tests/ux/connection-art.e2e.mjs
/* global window, document, requestAnimationFrame */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const decorated = ['rose', 'crimson', 'heart', 'kitten', 'sakura', 'circuit', 'reactor', 'plasma', 'orbit']
const styles = [...decorated, 'ribbon', 'aurora', 'weave', 'stars', 'ink', 'classic']
const styleKey = 'oxlyc.connection-style.v1'

await withProductionFixture('tests/ux/connection-art.fixture.tsx', 'connection-art', async (first, { base, output }) => {
  const context = await first.context().browser().newContext({ deviceScaleFactor: 2 })
  const [page, settings] = await Promise.all([context.newPage(), context.newPage()])
  const errors = []
  for (const tab of [page, settings]) {
    tab.setDefaultTimeout(10000)
    tab.on('pageerror', error => errors.push(error.message))
  }
  const section = settings.locator('[data-connection-highlight-settings]')
  const style = id => section.locator(`button[data-connection-style="${id}"]`)
  const preview = id => section.locator(`canvas.appearance-links__base[data-connection-style="${id}"]`)
  const flow = id => section.locator(`button[data-flow-style="${id}"]`)
  const savedStyle = () => settings.evaluate(key => localStorage.getItem(key), styleKey)
  const openSettings = async (theme, width) => {
    await settings.setViewportSize({ width, height: 980 })
    await settings.goto(`${base}?settings&theme=${theme}`)
    await settings.locator('[data-settings-tab="general"]').click()
    await section.scrollIntoViewIfNeeded()
    await settings.evaluate(() => document.fonts.ready)
    assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth), 'Style controls fit in the settings dialog')
  }
  const pressed = async option => assert.equal(await option.getAttribute('aria-pressed'), 'true')
  const screenshot = (el, name) => el.screenshot({ path: path.join(output, name + '.png'), scale: 'css' })
  const raster = page.locator('canvas.generation-canvas-v2__edge-raster')
  const lights = page.locator('canvas.generation-canvas-v2__edge-flow')
  const edge = index => page.locator(`g[data-edge-id="wire-${index}"]`)
  const hit = index => edge(index).locator('.generation-canvas-v2__edge-hit')
  const assertPainted = async (id, selector = '.generation-canvas-v2__edge-hit') => {
    await page.bringToFront()
    await page.locator(`canvas.generation-canvas-v2__edge-raster[data-connection-style="${id}"]`).waitFor()
    // The paint is deferred to the next frame after the preference propagates.
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    return raster.evaluate((canvas, selector) => {
      const rect = canvas.getBoundingClientRect()
      const stage = canvas.closest('.generation-canvas-v2__stage').getBoundingClientRect()
      if (Math.abs(rect.width - stage.width) > 1 || Math.abs(rect.height - stage.height) > 1)
        throw new Error('The edge raster must match the stage at high pixel density')
      const ctx = canvas.getContext('2d')
      // Check every curve at its interactive midpoint, including a horizontal and a reversed edge.
      return Array.from(document.querySelectorAll(selector), path => {
        const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
        const x = Math.round((p.x - rect.left) * canvas.width / rect.width)
        const y = Math.round((p.y - rect.top) * canvas.height / rect.height)
        const bytes = ctx.getImageData(x - 48, y - 24, 96, 48).data
        if (!bytes.some((value, i) => i % 4 === 3 && value)) throw new Error('Unpainted connection ' + path.parentElement.dataset.edgeId)
        return bytes.reduce((hash, value) => Math.imul(hash ^ value, 16777619), 2166136261)
      })
    }, selector)
  }

  await page.setViewportSize({ width: 1440, height: 980 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('oxlyc:canvas:composer-pinned', 'false'))
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', 'shot-' + (1 + Number(path.basename(route.request().url(), '.png'))) + '.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.goto(base)
  await page.locator('[data-node-id="node-0"]').waitFor()
  await page.evaluate(() => {
    const graph = window.interactionTest.canvas.getState()
    const template = graph.nodes[0]
    const nodes = ['巷口的机器人', '小小修理师', '黄昏归途', '工作台前'].map((title, i) => ({
      ...template, id: 'node-' + i, title,
      position: i === 3 ? { x: 890, y: 277 } : { x: 95, y: -8 + i * 285 },
      size: { width: 240, height: 240 }, meta: { imageAspectRatio: 1, userResized: true, previewHeight: 240 },
      result: { ...template.result, id: 'image-' + i, url: '/image/' + i + '.png' },
    }))
    const edges = [0, 1, 2].map(i => ({
      id: 'wire-' + i, mode: 'reference', order: i,
      source: i === 2 ? 'node-3' : 'node-' + i, target: i === 2 ? 'node-2' : 'node-3',
    }))
    graph.restoreSnapshot({ nodes, edges, groups: [], selectedNodeIds: [] })
    graph.clearSelection()
  })
  const graph = () => page.evaluate(() => {
    const s = window.interactionTest.canvas.getState()
    return [s.edges, s.nodes.map(n => n.position), s.selectedNodeIds]
  })
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const initial = await graph()
  assert.equal((await assertPainted('ribbon')).length, 3)
  await lights.waitFor()
  await screenshot(page, 'canvas-default')

  // Pull the first wire in either direction, including with no existing edges.
  await page.evaluate(() => window.interactionTest.canvas.setState({ edges: [] }))
  await raster.waitFor({ state: 'detached' })
  for (const [id, side, x] of [['node-0', 'right', 833], ['node-3', 'left', 545]]) {
    await page.evaluate(id => window.interactionTest.canvas.getState().selectNode(id), id)
    const anchor = page.locator(`[data-node-id="${id}"] .generation-canvas-v2-node__magnetic-handle[data-side="${side}"]`)
    await anchor.hover()
    await page.mouse.down()
    await page.mouse.move(x, 220, { steps: 12 })
    const wire = '.generation-canvas-v2__edge-preview'
    await page.locator(wire).waitFor({ state: 'attached' })
    assert.equal((await assertPainted('ribbon', wire)).length, 1)
    assert.equal(await lights.count(), 0, 'A pending wire carries no data yet')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await raster.waitFor({ state: 'detached' })
  }
  await page.evaluate(edges => {
    window.interactionTest.canvas.setState({ edges })
    window.interactionTest.canvas.getState().clearSelection()
  }, initial[0])
  await assertPainted('ribbon')

  await openSettings('dark', 1360)
  assert.equal(await savedStyle(), null)
  await pressed(style('ribbon'))
  await pressed(flow('stream'))
  await style('ink').hover()
  await preview('ink').waitFor()
  await pressed(style('ribbon'))
  assert.equal(await savedStyle(), null, 'Hovering must not save a style')
  await settings.mouse.move(0, 0)
  await preview('ribbon').waitFor()
  await screenshot(section, 'settings-dark')
  await style('rose').click()
  const delay = ms => section.locator(`[data-reveal-delay="${ms}"]`)
  await pressed(delay(250))
  await delay(1000).click()
  await pressed(delay(1000))
  await assertPainted('rose')
  // Scan for a bloom in the central stretch of the horizontal link. Its
  // exact location varies per connection and must survive camera changes.
  const roseCoverage = threshold => {
    const path = document.querySelector('[data-edge-id="wire-1"] .generation-canvas-v2__edge-hit')
    const canvas = document.querySelector('canvas.generation-canvas-v2__edge-raster')
    if (!path || !canvas) return 0
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
    const rect = canvas.getBoundingClientRect()
    const width = Math.round(path.getBoundingClientRect().width * canvas.width / rect.width * .57)
    const bytes = canvas.getContext('2d').getImageData(
      (p.x - rect.left) * canvas.width / rect.width - width / 2,
      (p.y - rect.top) * canvas.height / rect.height - 36, width, 72).data
    let sum = 0, count = 0
    const columns = new Uint8Array(width)
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < 72; y++) if (bytes[(y * width + x) * 4 + 3] > 100) columns[x]++
      sum += columns[x] - (x >= 48 ? columns[x - 48] : 0)
      count = Math.max(count, sum)
    }
    return threshold ? count > threshold : count
  }
  await page.evaluate(() => window.interactionTest.canvas.setState({ edges: [] }))
  await raster.waitFor({ state: 'detached' })
  await page.evaluate(edges => window.interactionTest.canvas.setState({ edges }), initial[0])
  await assertPainted('rose')
  const bare = await page.evaluate(roseCoverage)
  assert.ok(bare > 70 && bare < 420, 'The first new wire paints immediately with delayed ornaments. Saw ' + bare)
  await page.waitForFunction(roseCoverage, 650)
  await page.mouse.move(700, 222)
  await page.mouse.wheel(0, 42)
  await page.waitForFunction(() => document.querySelector('[data-viewport-moving=true]'))
  await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
  await assertPainted('rose')
  assert.ok((await page.evaluate(roseCoverage)) > 650, 'Panning does not restart the delay')
  await page.mouse.wheel(0, -42)
  await page.waitForFunction(() => document.querySelector('[data-viewport-moving=true]'))
  await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
  const stage = page.locator('.generation-canvas-v2__stage')
  for (const deltaY of [-25, 25]) {
    await stage.dispatchEvent('wheel', { ctrlKey: true, clientX: 730, clientY: 440, deltaY })
    await page.waitForFunction(() => document.querySelector('[data-viewport-moving=true]'))
    await page.waitForFunction(() => !document.querySelector('[data-viewport-moving=true]'))
    await assertPainted('rose')
    assert.ok((await page.evaluate(roseCoverage)) > 650, 'Zooming does not restart the delay')
  }
  await delay(250).click()
  await settings.mouse.move(0, 0)
  await preview('rose').waitFor()
  await settings.waitForTimeout(840)
  await screenshot(section, 'settings-rose')
  // Simulate an upgrade with the old edition and stale theme saved together.
  await settings.evaluate(() => localStorage.setItem('oxlyc.connection-edition.v1', 'film'))
  await openSettings('light', 740)
  assert.equal(await section.locator('[data-connection-edition]').count(), 0)
  const lightning = style('plasmaFilm')
  const interaction = section.locator('input[data-film-interaction]')
  await pressed(lightning)
  await assertPainted('plasmaFilm')
  await lights.waitFor({ state: 'detached' })
  assert.equal(await savedStyle(), 'rose')
  await settings.bringToFront()
  const filmFrame = () => preview('plasmaFilm').evaluate(c => c.toDataURL())
  const live = await filmFrame()
  await settings.waitForTimeout(270)
  assert.ok(await filmFrame() !== live, 'The unified lightning style retains the live filament')
  await screenshot(section, 'lightning')
  await section.getByText('放电互动', { exact: true }).click()
  assert.equal(await interaction.isChecked(), false)
  await openSettings('dark', 1360)
  await pressed(lightning)
  assert.equal(await interaction.isChecked(), false)
  await settings.waitForTimeout(120)
  const still = await filmFrame()
  await settings.waitForTimeout(270)
  assert.ok(await filmFrame() === still, 'Disabling interaction freezes the preview')
  // A motion policy can stop the renderer without locking the user's preference.
  const track = section.locator('.mantine-Switch-track')
  const performanceMode = on => settings.evaluate(value => window.setCanvasPerformanceMode(value), on)
  await settings.emulateMedia({ reducedMotion: 'reduce' })
  await section.getByText(/系统已减少动态效果/).waitFor()
  assert.equal(await interaction.isEnabled(), true)
  await track.click()
  assert.equal(await interaction.isChecked(), true)
  await section.getByText(/动效恢复后自动放电/).waitFor()
  const pausedFrame = await filmFrame()
  await settings.waitForTimeout(270)
  assert.equal(await filmFrame() === pausedFrame, true, 'Reduced motion keeps the bolt still')
  await openSettings('light', 740)
  assert.equal(await interaction.isChecked(), true, 'A paused preference survives reload')
  await performanceMode(true)
  await section.getByText(/系统和性能模式都限制/).waitFor()
  await interaction.press('Space')
  assert.equal(await interaction.isChecked(), false)
  await settings.emulateMedia({ reducedMotion: 'no-preference' })
  await section.getByText(/性能模式限制了动效/).waitFor()
  await performanceMode(false)
  assert.equal(await interaction.isChecked(), false, 'Resuming motion preserves an explicit off choice')
  await performanceMode(true)
  await track.click()
  assert.equal(await interaction.isChecked(), true)
  await performanceMode(false)
  await section.locator('[data-still="false"]').first().waitFor()
  const resumedFrame = await filmFrame()
  await settings.waitForTimeout(270)
  assert.ok(await filmFrame() !== resumedFrame, 'The saved on choice takes effect without another click')
  await performanceMode(true)
  await style('rose').click()
  await delay(500).click()
  await pressed(delay(500))
  await delay(250).click()
  await performanceMode(false)
  await lightning.click()
  assert.equal(await savedStyle(), 'plasmaFilm')
  await style('rose').click()
  await openSettings('dark', 1360)
  await pressed(style('rose'))
  await pressed(flow('stream'))
  await pressed(delay(250))
  await assertPainted('rose')
  await delay(1000).click()
  await flow('off').click()
  assert.ok(await delay(1000).isDisabled())
  await lights.waitFor({ state: 'detached' })
  const signatures = new Set()
  for (const id of styles) {
    await style(id).click()
    await pressed(style(id))
    await pressed(flow('off'))
    const pixels = await assertPainted(id)
    assert.equal(pixels.length, 3)
    signatures.add(pixels.join(','))
    assert.equal(await lights.count(), 0, 'Node line styles remain available with light trails off')
    await page.screenshot({ path: path.join(output, id + '.png'), clip: { x: 340, y: 184, width: 750, height: 666 } })
  }
  assert.equal(signatures.size, styles.length, 'All styles must have different static renderings')
  assert.equal(await savedStyle(), 'classic')
  await openSettings('light', 740)
  await pressed(style('classic'))
  await pressed(flow('off'))
  await style('circuit').click()
  await pressed(delay(1000))
  await screenshot(section, 'settings-circuit-light')
  await style('ribbon').click()
  await flow('pulse').click()
  await settings.mouse.move(0, 0)
  await screenshot(section, 'settings-light')
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'light'
    document.documentElement.dataset.mantineColorScheme = 'light'
  })
  await assertPainted('ribbon')
  await lights.waitFor()
  await screenshot(page, 'canvas-light')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await lights.waitFor({ state: 'detached' })
  await assertPainted('ribbon')
  assert.deepEqual(await graph(), initial, 'Style changes must not change the graph or selection')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await lights.waitFor()
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(true))
  await lights.waitFor({ state: 'detached' })
  await assertPainted('ribbon')
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(false))
  await lights.waitFor()
  await page.getByRole('button', { name: '隐藏连线', exact: true }).click()
  await raster.waitFor({ state: 'detached' })
  assert.equal(await hit(0).count(), 0)
  await page.getByRole('button', { name: '显示连线', exact: true }).click()
  await assertPainted('ribbon')

  const node = page.locator('.generation-canvas-v2-node[data-node-id="node-0"]')
  const start = await node.boundingBox()
  const d = await hit(0).getAttribute('d')
  await page.mouse.move(start.x + 60, start.y + 60)
  await page.mouse.down()
  await page.mouse.move(start.x + 145, start.y + 66, { steps: 10 })
  await page.locator('g[data-edge-id="wire-0"][data-drag-preview="true"]').waitFor({ state: 'attached' })
  assert.notEqual(await hit(0).getAttribute('d'), d)
  await page.locator('canvas[data-drag-art]').waitFor()
  assert.equal((await assertPainted('ribbon', '[data-drag-preview="true"] .generation-canvas-v2__edge-hit')).length, 1)
  await screenshot(page, 'drag')
  await page.mouse.up()
  await page.locator('g[data-drag-preview="true"]').waitFor({ state: 'detached' })
  await page.locator('canvas[data-drag-art]').waitFor({ state: 'detached' })
  await assertPainted('ribbon')
  assert.notEqual(await hit(0).getAttribute('d'), d)
  await screenshot(page, 'selected')
  await style('rose').click()
  await delay(250).click()
  for (const id of ['rose', 'circuit', 'kitten']) {
    await style(id).click()
    await assertPainted(id)
    await page.locator(`[data-theme-frame="${id}"]`).first().waitFor()
    assert.equal(await page.locator(`[data-theme-frame="${id}"]`).count(), 2)
    await page.locator(`[data-theme-frame="${id}"] canvas`).first().evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await screenshot(page, 'selected-' + id)
  }
  await hit(1).press('Enter')
  await page.locator('button.generation-canvas-v2__edge-control[data-edge-id="wire-1"]').click()
  await edge(1).waitFor({ state: 'detached' })
  assert.equal((await graph())[0].length, 2)
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  assert.deepEqual(errors, [])
  await context.close()
  console.log('PASS connection styles, static pixels, live settings, themes, light trails, dragging and disconnect')
})
