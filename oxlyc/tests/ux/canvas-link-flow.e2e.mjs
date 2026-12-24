/* global window, document, getComputedStyle, requestAnimationFrame */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const styleKey = 'oxlyc.connection-flow-style.v1'
const tintKey = 'oxlyc.connection-flow-color.v1'
const outlineKey = 'oxlyc.connection-highlight-color.v1'
const artFlows = ['veil', 'fireflies', 'ripple', 'chime', 'prism', 'koi']

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-flow-settings', async (page, { base, output }) => {
  const section = page.locator('[data-connection-highlight-settings]')
  const style = value => section.locator(`[data-flow-style="${value}"]`)
  const tint = value => section.locator(`[data-flow-color="${value}"]`)
  const open = async theme => {
    await page.goto(base + '?theme=' + theme)
    await page.locator('[data-settings-tab="general"]').click()
    await section.scrollIntoViewIfNeeded()
    assert.ok(await section.evaluate(el => el.scrollWidth <= el.clientWidth))
  }
  const pressed = async control => assert.equal(await control.getAttribute('aria-pressed'), 'true')
  await open('dark')
  await pressed(style('stream'))
  await pressed(tint('white'))
  await section.locator('[data-highlight-color="champagne"]').click()
  await pressed(tint('white'))
  await tint('match').click()
  await style('pulse').click()
  await page.mouse.move(0, 0)
  const layout = section.locator('.appearance-links__layout')
  await layout.screenshot({ path: path.join(output, 'pulse.png') })
  await page.setViewportSize({ width: 720, height: 900 })
  await open('light')
  await pressed(style('pulse'))
  await pressed(tint('match'))
  await pressed(section.locator('[data-highlight-color="champagne"]'))
  await style('off').click()
  await open('dark')
  await pressed(style('off'))
  assert.deepEqual(await page.evaluate(keys => keys.map(k => localStorage.getItem(k)), [styleKey, tintKey, outlineKey]),
    ['off', 'match', 'champagne'])

  // An uncommitted preview can animate even when the graph is set to Off.
  const preview = section.locator('canvas.appearance-links__flow')
  const showing = id => section.locator(`canvas.appearance-links__flow[data-connection-flow="${id}"]`).waitFor()
  const saved = () => page.evaluate(key => localStorage.getItem(key), styleKey)
  const checkOff = async () => {
    await preview.waitFor({ state: 'detached' })
    await pressed(style('off'))
    assert.equal(await saved(), 'off')
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await style('veil').hover()
  await showing('veil')
  await pressed(style('off'))
  assert.equal(await saved(), 'off')
  await page.mouse.move(0, 0)
  await checkOff()
  await style('pulse').press('Tab')
  await showing('veil')
  assert.equal(await saved(), 'off')
  await style('off').focus()
  await checkOff()

  for (const id of artFlows) {
    await style(id).click()
    await showing(id)
    await pressed(style(id))
    assert.equal(await saved(), id)
    await pressed(tint('match'))
  }
  await page.mouse.move(0, 0)
  await page.setViewportSize({ width: 460, height: 940 })
  await open('light')
  await pressed(style('koi'))
  await showing('koi')
  assert.ok(await section.locator('button[data-flow-style]').evaluateAll(buttons =>
    buttons.every(button => button.scrollWidth <= button.clientWidth + 1 && button.clientWidth > 0)),
    'Flow options fit the compact dialog')
  await layout.screenshot({ path: path.join(output, 'koi-compact.png') })
  await style('ripple').hover()
  await showing('ripple')
  await pressed(style('koi'))
  assert.equal(await saved(), 'koi')
  await page.mouse.move(0, 0)
  await showing('koi')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await preview.waitFor({ state: 'detached' })
  await section.locator('canvas.appearance-links__base').waitFor()
  await pressed(style('koi'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await showing('koi')
})

// Read only the transparent motion layer along the horizontal fixture edge.
// Sample multiple non-empty shapes and allow for the fade at either port.
async function checkArtFlow(flow, id, tint) {
  const sample = await flow.evaluate(async (canvas, match) => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    const line = document.querySelector('.generation-canvas-v2__edge-hit').getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height
    const x = Math.floor((line.left - rect.left) * sx)
    const y = Math.floor((line.top - rect.top) * sy) - 28
    const context = canvas.getContext('2d')
    const frames = new Set()
    let tinted = false
    const deadline = performance.now() + 1800
    while (performance.now() < deadline && (frames.size < 4 || !tinted)) {
      await new Promise(requestAnimationFrame)
      const pixels = context.getImageData(x, y, Math.ceil(line.width * sx), 56).data
      let hash = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] < 24) continue
        hash = Math.imul(hash ^ (i + 1), 16777619)
        tinted ||= match ? pixels[i] - pixels[i + 2] > 14 : Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 218
      }
      if (hash) frames.add(hash)
    }
    return { frames: frames.size, tinted }
  }, tint === 'match')
  assert.ok(sample.frames >= 3, `${id} ${tint} should move along the wire`)
  assert.ok(sample.tinted, `${id} ${tint} should use the selected tint`)
}

// A straight fixture edge lets us follow the luminous head in actual screen pixels.
// Ignore wrap-around jumps, stationary frames, and the terminals at either end.
async function checkDirection(flow, sign) {
  const votes = await flow.evaluate(async (canvas, sign) => {
    await new Promise(requestAnimationFrame)
    await new Promise(requestAnimationFrame)
    const line = document.querySelector('.generation-canvas-v2__edge-hit').getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    const sx = canvas.width / rect.width, sy = canvas.height / rect.height
    const x = Math.round((line.left + 18 - rect.left) * sx)
    const y = Math.round((line.top - rect.top) * sy) - 5
    const width = Math.round((line.width - 36) * sx)
    const ctx = canvas.getContext('2d')
    let last = -1, forward = 0, backward = 0, white = false
    const until = performance.now() + 2500
    while (performance.now() < until && forward + backward < 16) {
      await new Promise(requestAnimationFrame)
      const { data } = ctx.getImageData(x, y, width, 11)
      let peak = -1, best = 0
      for (let i = 0; i < width; i++) {
        let intensity = 0
        for (let j = 0; j < 11; j++) {
          const p = (j * width + i) * 4
          intensity += data[p + 3]
          if (data[p + 3] >= 128 && Math.min(data[p], data[p + 1], data[p + 2]) > 230) white = true
        }
        if (intensity > best) { best = intensity; peak = i }
      }
      if (peak >= 0 && last >= 0 && Math.abs(peak - last) < width / 4) {
        const dx = (peak - last) * sign
        if (dx > 0) forward++
        if (dx < 0) backward++
      }
      last = peak
    }
    return { forward, backward, white }
  }, sign)
  assert.ok(votes.forward >= 4 && votes.forward > 2 * votes.backward,
    `Visible light should travel ${sign === 1 ? 'right' : 'left'}: ${JSON.stringify(votes)}`)
  return votes
}

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-link-flow', async (first, { base }) => {
  const context = await first.context().browser().newContext()
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(8500)
  const flow = page.locator('canvas.generation-canvas-v2__edge-flow')
  const raster = page.locator('canvas.generation-canvas-v2__edge-raster')
  const hit = page.locator('.generation-canvas-v2__edge-hit')
  const hide = page.getByRole('button', { name: '隐藏连线', exact: true })
  const show = page.getByRole('button', { name: '显示连线', exact: true })
  const off = () => flow.waitFor({ state: 'detached' })
  const connect = reverse => page.evaluate(reverse => {
    const graph = window.interactionTest.canvas.getState()
    const [a, b] = reverse ? [1, 0] : [0, 1]
    const edges = [{ id: 'test-link', source: 'node-' + a, target: 'node-' + b, mode: 'reference' }]
    graph.restoreSnapshot({ nodes: graph.nodes, edges, groups: [], selectedNodeIds: [] })
    graph.clearSelection()
  }, reverse)
  // Use a second same-origin page to exercise the real preference subscriptions.
  const preferences = await page.context().newPage()
  await preferences.route('**/preferences', route => route.fulfill({ contentType: 'text/html', body: '<title>Preferences</title>' }))
  await preferences.goto(base + '/preferences')
  const change = (key, value) => preferences.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value])
  await page.setViewportSize({ width: 1440, height: 950 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(base)
  await page.bringToFront()
  await page.locator('[data-node-id="node-0"]').waitFor()
  // The fixture thumbnails are square but start with 5:3 placeholders. Their
  // real dimensions move both ports, so sample the light on the settled row.
  await page.waitForFunction(() => window.interactionTest.canvas.getState().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  assert.equal(await flow.count(), 0)
  await connect(false)
  await raster.waitFor()
  await flow.waitFor()
  assert.equal(await flow.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  assert.ok((await checkDirection(flow, 1)).white, 'A new user sees white light without selecting a node')
  await change(outlineKey, 'champagne')
  const showing = id => page.locator(`canvas.generation-canvas-v2__edge-flow[data-connection-flow="${id}"]`).waitFor()
  for (const tint of ['white', 'match']) {
    await change(tintKey, tint)
    for (const id of artFlows) {
      await change(styleKey, id)
      await showing(id)
      await checkArtFlow(flow, id, tint)
    }
  }
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(true))
  await off()
  await raster.waitFor()
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(false))
  await showing('koi')
  await change(tintKey, 'white')
  await change(outlineKey, 'default')
  await change(styleKey, 'stream')
  await showing('stream')
  await connect(true)
  // A horizontal SVG curve has zero bounding-box height, even when painted.
  await page.locator('[data-edge-id="test-link"][data-source-id="node-1"]').waitFor({ state: 'attached' })
  await checkDirection(flow, -1)

  await hide.click()
  await show.waitFor()
  await off()
  await change(outlineKey, 'champagne')
  await change(tintKey, 'match')
  await change(styleKey, 'pulse')
  await change('oxlyc.selection-focus.v1', 'link')
  await page.evaluate(() => window.interactionTest.canvas.getState().selectNode('node-1'))
  await page.locator('[data-selection-focus="link"] [data-selected="true"]').first().waitFor()
  assert.equal(await flow.count(), 0)
  assert.equal(await raster.count(), 0)
  assert.equal(await hit.count(), 0)
  assert.equal(await page.evaluate(() => window.interactionTest.canvas.getState().edges.length), 1)
  await show.click()
  await flow.waitFor()
  await checkDirection(flow, -1)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await off()
  await raster.waitFor()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await flow.waitFor()
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(true))
  await off()
  await raster.waitFor()
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(false))
  await flow.waitFor()
  await change(styleKey, 'off')
  await off()
  await hide.click()
  await show.click()
  await raster.waitFor()
  assert.equal(await flow.count(), 0)
  await page.waitForFunction(() => {
    const canvas = document.querySelector('canvas.generation-canvas-v2__edge-raster')
    const line = document.querySelector('.generation-canvas-v2__edge-hit').getBoundingClientRect()
    const rect = canvas.getBoundingClientRect()
    const x = Math.round((line.left + 10 - rect.left) * canvas.width / rect.width)
    const y = Math.round((line.top - rect.top) * canvas.height / rect.height)
    const width = Math.round((line.width - 20) * canvas.width / rect.width)
    const { data } = canvas.getContext('2d').getImageData(x, y - 1, width, 2)
    // Every column must contain the solid line, including when all motion is off.
    for (let p = 3; p < width * 4; p += 4) if (!data[p] && !data[p + width * 4]) return false
    return true
  })
  await hit.press('Enter')
  await page.locator('button.generation-canvas-v2__edge-control').click()
  await page.waitForFunction(() => !window.interactionTest.canvas.getState().edges.length)
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)

  // At overview zoom, auto shows only the selected node's connections.
  // Force-show reveals everything, and manual hide wins even on re-selection.
  await change(styleKey, 'stream')
  await page.goto(base + '?zoom=0.35')
  await page.locator('[data-node-id="node-0"]').waitFor()
  await connect(false)
  await show.waitFor()
  await off()
  await page.evaluate(() => window.interactionTest.canvas.getState().selectNode('node-0'))
  await flow.waitFor()
  await show.click()
  await page.evaluate(() => window.interactionTest.canvas.getState().clearSelection())
  await hide.waitFor()
  await flow.waitFor()
  await hide.click()
  await page.evaluate(() => window.interactionTest.canvas.getState().selectNode('node-1'))
  await show.waitFor()
  await off()
  assert.equal(await raster.count(), 0)
  assert.deepEqual(errors, [])
  await context.close()
  console.log('PASS connection flow preferences, previews, live animation pixels, tints and motion controls')
})
