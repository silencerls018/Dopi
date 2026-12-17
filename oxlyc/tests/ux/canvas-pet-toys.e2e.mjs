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
    Math.random = () => .55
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
    await page.clock.fastForward(2000)
    await pose('toyChest').waitFor()
    return before
  }

  const before = await start()
  // Let the greeting cool down without skipping the throw. A desktop user
  // can point at this one toy, then hear the matching reply on its return.
  await page.clock.setSystemTime(new Date(await page.evaluate(() => Date.now()) + 60000))
  const actor = page.locator('[data-canvas-pet]')
  const toy = await actor.getAttribute('data-pet-session')
  assert.equal(toy, 'plane')
  await page.locator('[data-toy-state="resting"]').waitFor({ timeout: 16000 })
  assert.equal(await toys.count(), 1)
  const item = await toys.evaluate(el => {
    const b = el.getBoundingClientRect()
    return { name: el.dataset.toyItem, x: b.x + b.width / 2, y: b.y + b.height / 2,
      safe: [el, ...el.querySelectorAll('*')].every(e => getComputedStyle(e).pointerEvents === 'none') &&
        !el.getAnimations({ subtree: true }).length &&
        [...document.querySelectorAll('.generation-canvas-v2-node[data-node-id]')].every(node => {
          const r = node.getBoundingClientRect()
          return r.left >= b.right || r.right <= b.left || r.top >= b.bottom || r.bottom <= b.top
        }) }
  })
  assert.equal(item.name, toy)
  assert.ok(item.safe)
  await actor.locator('[data-pet-line="pointToy"]').waitFor()
  await page.mouse.move(item.x, item.y)
  await page.locator('[data-toy-item][data-chosen]').waitFor()
  await page.screenshot({ path: path.join(output, 'play.png') })
  await actor.click()
  await page.waitForTimeout(400)
  assert.equal(await toys.count(), 1, 'A petting click must leave her toy on the floor')
  await pose('toyMiss').waitFor({ timeout: 16000 })
  const miss = await pose('toyMiss').boundingBox()
  assert.ok(item.x < miss.x || item.x > miss.x + miss.width)
  await pose('toyHug').locator('[data-plaything="plane"]').waitFor()
  assert.equal(await toys.count(), 0)
  await pose('walk').locator('[data-plaything="plane"]').waitFor()
  await pose('toyHug').waitFor()
  await actor.locator('.pet-aside').filter({ hasText: '你寄的信到啦。' }).waitFor()
  await page.locator('[data-toy-item="plane"]').waitFor({ timeout: 18000 })
  assert.equal(await actor.getAttribute('data-pet-session'), toy)
  await page.locator('[data-toy-state="returning"]').waitFor({ timeout: 15000 })
  assert.deepEqual(await snapshot(), before)
  await actor.dblclick()
  await page.locator('[data-pet-chat] textarea').waitFor()
  assert.equal(await toys.count(), 0)
  assert.equal(await actor.getAttribute('data-pet-session'), null)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  await start()
  await toys.first().waitFor({ timeout: 15000 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await toys.first().waitFor({ state: 'detached' })
  await page.clock.fastForward(42000)
  assert.equal(await toys.count(), 0)
  assert.equal(await pose('idle').count(), 1)
  console.log('PASS one favourite toy, landing, pointer choice, single click, missed pounce, second throw, chat and reduced motion')
})
