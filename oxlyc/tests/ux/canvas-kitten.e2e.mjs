// node tests/ux/canvas-kitten.e2e.mjs
/* global document, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-kitten', async (first, { base, output }) => {
  const context = await first.context().browser().newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20000)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', 'shot-2.jpg'), contentType: 'image/jpeg',
  }))
  await page.goto(base)
  const cat = page.locator('[data-kitten]')
  const dog = page.locator('[data-puppy]')
  const owner = page.locator('[data-canvas-pet]')
  const mark = page.locator('.kitten-scratch')
  const shot = async (name, el, margin) => {
    const box = await el.boundingBox()
    if (!box) return
    const clip = {
      x: Math.max(0, box.x - margin), y: Math.max(0, box.y - margin),
      width: box.width + margin * 2, height: box.height + margin * 2,
    }
    await page.screenshot({ path: path.join(output, name + '.png'), clip })
  }
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  await page.locator('[data-viewport-ready="true"]').first().waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth))
  await Promise.all([cat.waitFor(), owner.waitFor(), dog.waitFor()])
  assert.equal(await cat.count(), 1)
  const catBox = await cat.boundingBox(), dogBox = await dog.boundingBox()
  assert.ok(catBox.width < dogBox.width && catBox.width >= .75 * dogBox.width && catBox.height < dogBox.height)
  assert.equal(await cat.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  // A generous span gives the cat room even when Ranran is inspecting the cards.
  await page.evaluate(() => {
    const data = window.petTest.snapshot()
    const nodes = data.nodes.map((n, i) => i ? { ...n, position: { x: 740, y: 136 } } : n)
    window.petTest.restoreArt({ ...data, nodes })
  })
  await page.locator('[data-edge-id="reference"][data-target-x="740"]').waitFor()
  await page.waitForTimeout(300)
  const before = await snapshot()
  assert.equal(await page.locator('canvas.generation-canvas-v2__edge-raster[data-connection-style="ribbon"]').count(), 1)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.locator('[data-kitten][data-scene="node"]').waitFor()
  await shot('perch', cat, 72)
  await page.locator('[data-kitten][data-trick="slide"]').waitFor()
  const source = await cat.getAttribute('data-source')
  const node = page.locator('.generation-canvas-v2-node[data-node-id="' + source + '"]')
  const bounds = await node.boundingBox(), scratch = await mark.boundingBox()
  assert.ok(Math.abs(scratch.y - bounds.y) < 2 && Math.abs(scratch.height - bounds.height) < 2)
  assert.ok(scratch.x > bounds.x && scratch.x + scratch.width < bounds.x + bounds.width)
  await page.waitForTimeout(820)
  assert.equal(await cat.evaluate(el => {
    const r = el.getBoundingClientRect()
    return document.elementFromPoint(r.x + r.width / 2, r.bottom)?.closest('.garden-kitten') == null
  }), true)
  await shot('scratch', node, 72)
  await mark.waitFor({ state: 'hidden' })
  assert.deepEqual(await snapshot(), before, 'A scratch cannot mutate a node, selection, graph, or undo history')
  console.log('PASS size, reduced motion, node perch, overlay and scratch')
  await page.locator('[data-kitten][data-scene="wire"][data-pose="rest"][data-source="reference"]').waitFor()
  await shot('wire', cat, 115)
  const line = await page.locator('g[data-edge-id="reference"] .generation-canvas-v2__edge-hit').boundingBox()
  const perch = await cat.boundingBox()
  assert.ok(perch.x >= line.x && perch.x + perch.width <= line.x + line.width)
  assert.ok(perch.y + perch.height > line.y - 5 && perch.y + perch.height < line.y + line.height + 5)
  console.log('PASS ribbon perch')
  const interaction = page.locator('[data-cat-cradle] [data-kitten-sprite="cuddle"], [data-puppy-game="kitten"]')
  await interaction.first().waitFor({ timeout: 40000 })
  if (await cat.isHidden()) {
    await shot('in-arms', owner, 64)
    assert.equal(await page.locator('[data-cat-cradle] [data-kitten-sprite="cuddle"]').count(), 1)
  } else {
    await page.locator('[data-kitten][data-game="nose"][data-pose="rest"]').waitFor()
    await shot('nose', dog, 100)
  }
  // Turning off pet mode from another window removes every effect immediately.
  const prefs = await page.context().newPage()
  await prefs.route('**/prefs', r => r.fulfill({ contentType: 'text/html', body: '<title>Prefs</title>' }))
  await prefs.goto(base + '/prefs')
  const enable = value => prefs.evaluate(on => localStorage.setItem('oxlyc.canvas-pet.v1', String(on)), value)
  await enable(false)
  await page.bringToFront()
  await page.locator('.garden-kitten, [data-puppy], [data-canvas-pet], [data-cat-cradle]').first().waitFor({ state: 'detached' })
  await page.evaluate(() => window.petTest.restoreArt({ ...window.petTest.snapshot(), nodes: [], edges: [] }))
  await enable(true)
  await cat.waitFor()
  assert.equal(await cat.getAttribute('data-scene'), 'sleep')
  assert.equal(await cat.count(), 1)
  await shot('empty', cat, 68)
  await page.mouse.move(530, 420)
  await page.mouse.wheel(0, -370)
  await page.waitForTimeout(700)
  assert.ok(await cat.isVisible())
  assert.equal((await snapshot()).nodes.length, 0)
  assert.equal(await page.evaluate(() => window.petTest.requests.length), 0)
  await context.close()
  assert.deepEqual(errors, [])
  console.log('PASS companion interaction, shared switch, empty canvas, zoom and no model calls')
})
