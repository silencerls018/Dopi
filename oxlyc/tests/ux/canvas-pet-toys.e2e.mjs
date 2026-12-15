// node tests/ux/canvas-pet-toys.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-toys', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    Math.random = () => .405
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const pose = name => page.locator('[data-pet-pose="' + name + '"]')
  const toys = page.locator('[data-toy-item]')
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const start = async () => {
    await page.goto(base)
    await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await page.locator('[data-canvas-pet]').waitFor()
    await page.mouse.move(100, 130)
    await page.clock.fastForward(4500)
    await pose('idle').waitFor()
    await page.waitForTimeout(300)
    const before = await snapshot()
    await page.clock.fastForward(36000)
    await pose('toyChest').waitFor()
    return before
  }

  const before = await start()
  await pose('toyInnocent').waitFor()
  const pieces = await toys.evaluateAll(els => els.map(el => {
    const b = el.getBoundingClientRect()
    return { name: el.dataset.toyItem, x: b.x + b.width / 2, y: b.y + b.height / 2,
      resting: el.dataset.toyState === 'resting',
      safe: [el, ...el.querySelectorAll('*')].every(e => getComputedStyle(e).pointerEvents === 'none') &&
        !el.getAnimations({ subtree: true }).length &&
        [...document.querySelectorAll('.generation-canvas-v2-node[data-node-id]')].every(node => {
          const r = node.getBoundingClientRect()
          return r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top
        }) }
  }))
  assert.equal(new Set(pieces.map(p => p.name)).size, 4)
  assert.ok(pieces.every(p => p.safe && p.resting))
  const item = pieces.at(-1)
  await page.mouse.move(item.x, item.y)
  await page.locator('[data-toy-item="' + item.name + '"][data-chosen]').waitFor()
  await page.screenshot({ path: path.join(output, 'play.png') })
  await pose('toyMiss').waitFor()
  const miss = await pose('toyMiss').boundingBox()
  assert.ok(item.x < miss.x || item.x > miss.x + miss.width)
  await pose('toyHug').locator('[data-plaything="' + item.name + '"]').waitFor()
  assert.equal(await toys.count(), 3)
  await pose('walk').locator('[data-plaything="' + item.name + '"]').waitFor()
  await pose('toyHug').locator('.pet-aside').waitFor()
  await page.locator('[data-toy-state="returning"]').first().waitFor()
  await pose('toyClose').waitFor()
  assert.equal(await toys.count(), 0)
  await pose('idle').waitFor()
  assert.deepEqual(await snapshot(), before)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])

  await start()
  await toys.first().waitFor()
  await page.keyboard.press('Escape')
  await toys.first().waitFor({ state: 'detached' })
  await page.waitForTimeout(1600)
  assert.equal(await toys.count(), 0)
  await start()
  await toys.first().waitFor()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toys.first().waitFor({ state: 'detached' })
  await page.clock.fastForward(42000)
  assert.equal(await toys.count(), 0)
  assert.equal(await pose('idle').count(), 1)
  console.log('PASS four clear landings, pointer choice, missed pounce, carry, tidy, interrupted play and reduced motion')
})
