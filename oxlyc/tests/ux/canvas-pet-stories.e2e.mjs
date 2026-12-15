// node tests/ux/canvas-pet-stories.e2e.mjs — the production pet, canvas and a local mock desktop.
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-stories', async (page, { base, output }) => {
  page.setDefaultTimeout(10000)
  await page.clock.install()
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  const pet = page.locator('[data-canvas-pet]')
  const action = name => page.locator(`[data-pet-action="${name}"]`)
  const play = async name => {
    await pet.click({ button: 'right' })
    await action(name).click()
  }
  const pose = name => page.waitForFunction(id => document.querySelector('[data-canvas-pet]')?.dataset.petPose === id, name)
  const capture = async (name, frame, delay = 260) => {
    if (frame) await pose(frame)
    await page.waitForTimeout(delay) // Capture the middle of the animation.
    await page.screenshot({ path: path.join(output, name + '.png') })
  }
  const captureMenu = async name => {
    await page.locator('.pet-actions').evaluate(panel => Promise.all(panel.getAnimations().map(a => a.finished)))
    await capture(name)
    // Include the close control and both edges. Underlapping a canvas toolbar can
    // hide part of a button even when Playwright can still click its center.
    const covered = await page.locator('.pet-actions button').evaluateAll(items => items.filter(el => {
      const b = el.getBoundingClientRect()
      return [b.left + 8, b.left + b.width / 2, b.right - 8].some(x =>
        !el.contains(document.elementFromPoint(x, b.top + b.height / 2)))
    }).map(el => el.dataset.petAction || el.getAttribute('aria-label')))
    assert.deepEqual(covered, [], name + ' has obscured buttons')
  }
  const story = name => page.locator(`[data-canvas-pet][data-pet-story="${name}"]`).waitFor()
  const openScene = async (query = '') => {
    await page.mouse.move(20, 140) // Keep the previous scene's hover out of the new one.
    await page.goto(base + query)
    await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
    await pet.waitFor()
    // Opening a project fills in the actual image dimensions asynchronously.
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await page.evaluate(() => document.fonts.ready)
    // Some frames are shorter than Playwright's polling interval.
    return pet.evaluate(el => {
      const trace = []
      new MutationObserver(() => {
        trace.push({ story: el.dataset.petStory, pose: el.dataset.petPose })
      }).observe(el, { attributes: true, attributeFilter: ['data-pet-story', 'data-pet-pose'] })
      window.petFrames = trace
      return window.petTest.snapshot()
    })
  }
  const checkScene = async before => {
    assert.equal(await page.locator('[data-pet-chat], .canvas-assistant__composer').count(), 0, 'Play cannot open chat')
    assert.deepEqual(await page.evaluate(() => {
      const { requests, generated, cancelled, snapshot } = window.petTest
      return [requests.length, generated, cancelled, snapshot()]
    }), [0, 0, 0, before], 'Play must leave the canvas and assistant untouched')
  }
  const checkSequence = async (name, expected) => {
    await story(name)
    await page.waitForFunction(id => document.querySelector('[data-canvas-pet]').dataset.petStory !== id, name)
    const actual = await page.evaluate(id => window.petFrames.filter(f => f.story === id).map(f => f.pose), name)
    let at = 0
    for (const p of actual) if (p === expected[at]) at++
    assert.equal(at, expected.length, `${name} poses out of order: ${actual.join(' → ')}`)
  }
  const gesture = async (box, xs, y) => {
    for (const [i, x] of xs.entries()) {
      if (i) await page.waitForTimeout(110) // The speed of the gesture is part of the input.
      await page.mouse.move(box.x + x, box.y + y)
    }
  }

  const initial = await openScene()
  await pet.click({ button: 'right' })
  await action('off').waitFor()
  assert.deepEqual(await page.locator('[data-pet-action]').evaluateAll(buttons => buttons.map(b => b.dataset.petAction).sort()),
    ['home', 'nap', 'off'], 'Unscripted play stays out of the context menu')
  await captureMenu('menu')
  await page.keyboard.press('Escape')
  await page.mouse.move(20, 140)
  await pose('idle')

  // Select the autonomous story branch. On a slow run the first walk can
  // also unlock a card visit, which has a separate interrupt test.
  await page.clock.fastForward(16000)
  await pose('walk')
  await pose('idle')
  await page.evaluate(() => { window.originalRandom = Math.random; Math.random = () => .71 })
  await page.clock.fastForward(5000)
  await page.locator('[data-canvas-pet][data-pet-story]').waitFor()
  await page.evaluate(() => { Math.random = window.originalRandom })
  const spontaneous = await pet.getAttribute('data-pet-story')
  assert.ok(spontaneous)
  const start = await pet.boundingBox()
  await page.mouse.move(start.x + start.width * .3, start.y + start.height * .4)
  await page.mouse.down()
  await page.mouse.move(1010, 490, { steps: 5 })
  await page.locator('[data-canvas-pet][data-pet-cheek="left"][data-carrying="true"]').waitFor()
  await capture('cheek', 'squish')
  await page.evaluate(() => { window.petFrames.length = 0 })
  await page.mouse.up()
  await capture('rub', 'pout')
  assert.equal(await pet.getAttribute('data-pet-cheek'), null)
  await checkSequence('rub', ['pout', 'giggle'])
  assert.equal(await page.evaluate(name => window.petFrames.some(f => f.story === name), spontaneous), false)
  await checkScene(initial)

  await play('home')
  await pose('flower')
  for (let count = 1; count <= 3; count++) {
    await pet.click()
    await story(count === 3 ? 'gift' : 'pat')
  }
  await capture('gift', 'gift')
  await capture('confetti', 'hug', 550)
  await page.locator('[data-pet-garden] [data-pet-bunny]').waitFor()
  await capture('bunny')
  await checkScene(initial)

  const stroking = await openScene()
  await gesture(await pet.boundingBox(), [26, 72, 26, 72, 26], 24)
  await story('pat')
  await checkScene(stroking)

  const waving = await openScene()
  const origin = await pet.boundingBox()
  await gesture(origin, [-57, -117, -57, -117, -57], 48)
  await story('hello')
  await checkScene(waving)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 820, height: 580 })
  const compact = await openScene('?theme=light')
  const spot = await pet.boundingBox()
  await pet.click({ button: 'right' })
  await action('off').waitFor()
  await captureMenu('compact-menu')
  await page.keyboard.press('Escape')
  await action('off').waitFor({ state: 'hidden' })
  await page.mouse.move(20, 140)
  await pose('idle')
  await page.clock.fastForward(30000)
  assert.deepEqual(await pet.boundingBox(), spot, 'Reduced motion prevents wandering')
  await play('nap')
  await checkSequence('bedtime', ['hug'])
  assert.equal(await page.evaluate(() => window.petFrames.some(f => f.pose === 'yawn' || f.pose === 'bunnyNap')), false,
    'Reduced motion replaces animated bedtime with one still pose')
  await checkScene(compact)

  const touch = await page.context().browser().newPage({ hasTouch: true })
  try {
    await touch.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
    await touch.goto(base)
    await touch.locator('[data-canvas-pet]').tap()
    await touch.locator('[data-pet-chat] textarea').waitFor()
    assert.equal(await touch.evaluate(() => window.petTest.requests.length), 0, 'Tap opens chat without sending')
  } finally {
    await touch.close()
  }
  console.log('PASS autonomous play, cheek drag, head pats, gift, stroking, waving, compact menu, reduced motion and tap')
})
