// node tests/ux/canvas-pet-rig.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-rig', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => localStorage.setItem('oxlyc.canvas-pet.v1', 'true'))
  await page.goto(base)
  const pet = page.locator('[data-canvas-pet]')
  const ready = 'canvas[data-pet-rig="ready"]'
  const pose = name => page.locator(`[data-canvas-pet][data-pet-pose="${name}"] ${ready}`).waitFor()
  const graph = () => page.evaluate(() => window.petTest.snapshot())
  await page.locator('[data-viewport-ready="true"]').waitFor()
  // Image metadata is filled asynchronously, independent of the character.
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await pet.waitFor()
  // Moving by keyboard leaves a quiet interval, without hovering over her
  // (which triggers a wink) or overriding any of the character's timers.
  await pet.press('ArrowLeft')
  await pose('idle')
  const before = await graph()
  const box = await pet.boundingBox()
  const x = box.x + box.width / 2, y = box.y + box.height * .4
  async function eyes(side) {
    await page.mouse.move(x + side * 115, y)
    await page.waitForTimeout(380) // allow the head and pupils to ease in
    const result = await page.waitForFunction(() => {
      const sprite = document.querySelector('[data-canvas-pet][data-pet-pose="idle"] canvas[data-pet-rig="ready"]')
      if (!sprite) return false
      // Track blue iris pixels in each half of the face, in drawing space.
      // A translation or rotation of the entire button cannot pass this check.
      const { width, height } = sprite
      const { data } = sprite.getContext('2d').getImageData(0, 0, width, height)
      const mass = [0, 0], sum = [0, 0]
      for (let row = Math.floor(.3 * height); row < .48 * height; row++) {
        for (let col = Math.floor(.31 * width); col < .67 * width; col++) {
          const i = 4 * (row * width + col), blue = data[i + 2]
          if (data[i + 3] < 200 || blue < data[i] + 14 || blue < data[i + 1] + 10) continue
          const eye = col < .49 * width ? 0 : 1
          mass[eye]++
          sum[eye] += col / width
        }
      }
      return mass.every(n => n > width * height * .001) && sum.map((s, i) => s / mass[i])
    })
    await page.screenshot({ path: path.join(output, side < 0 ? 'left.png' : 'right.png'), clip: box })
    return result.jsonValue()
  }
  const left = await eyes(-1), right = await eyes(1)
  assert.ok(right.every((pos, i) => pos > left[i] + .003), `Both eyes follow the pointer: ${left} → ${right}`)
  assert.deepEqual(await pet.boundingBox(), box, 'Looking around must not move the hit target')

  await page.mouse.move(x - 18, y)
  await page.mouse.down()
  await page.mouse.move(x + 57, y - 70, { steps: 6 })
  await pose('squish')
  assert.equal(await pet.getAttribute('data-pet-cheek'), 'left')
  await page.screenshot({ path: path.join(output, 'pinch.png') })
  await page.mouse.up()
  await page.locator('[data-canvas-pet][data-pet-story="rub"]').waitFor()
  assert.equal(await pet.getAttribute('data-pet-cheek'), null)
  assert.equal(await page.locator('[data-pet-chat]').count(), 0)
  assert.deepEqual(await graph(), before)

  await page.mouse.move(85, 135)
  await pet.press('ArrowLeft')
  await pose('idle')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await pet.locator(ready).waitFor({ state: 'detached' })
  const illustrated = await pet.locator('.canvas-pet-sprite').evaluate(el =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && getComputedStyle(el).backgroundImage !== 'none')
  assert.ok(illustrated, 'Reduced motion keeps the original illustration visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await pose('idle')
  const home = await pet.boundingBox()
  await page.mouse.move(home.x + 67, home.y + 39)
  await page.mouse.down()
  await page.mouse.move(home.x + 18, home.y - 15, { steps: 6 })
  await pose('pinch')
  assert.equal(await pet.getAttribute('data-pet-cheek'), 'right')
  await page.waitForTimeout(210)
  const offsets = await pet.evaluate(el => {
    const box = el.getBoundingClientRect()
    const sprite = el.querySelector('canvas[data-pet-rig]').getBoundingClientRect()
    return [sprite.x + sprite.width / 2 - box.x - box.width / 2, sprite.y + sprite.height / 2 - box.y - box.height / 2]
  })
  assert.ok(Math.hypot(...offsets) < 12, 'Mirroring the right cheek keeps her centred in the button')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await pose('idle')
  assert.equal(await pet.getAttribute('data-pet-cheek'), null)
  assert.deepEqual(await pet.boundingBox(), home, 'Escape restores the original landing point')
  await pet.locator(ready).evaluate(canvas => canvas.dispatchEvent(new Event('contextlost')))
  await pet.locator(ready).waitFor({ state: 'detached' })
  assert.ok(await pet.locator('.canvas-pet-sprite').evaluate(el => getComputedStyle(el).backgroundImage !== 'none'),
    'A lost drawing surface immediately restores the illustration')
  await pet.dblclick()
  await page.locator('[data-pet-chat]').waitFor()
  await page.mouse.click(85, 135)
  await pet.click({ button: 'right' })
  await page.locator('[data-pet-action="off"]').click()
  await page.locator('.generation-canvas-v2-assistant__launcher').waitFor()
  assert.equal(await pet.count(), 0)

  // Re-enter on a fresh page and switch actual backgrounds without remounting
  // the pet. Catch short firefly and petal visits even on slow test machines.
  await page.reload()
  await pet.waitFor()
  await pet.press('ArrowLeft')
  await pose('idle')
  await pet.evaluate(el => {
    window.visitors = []
    new MutationObserver(() => {
      if (el.dataset.petGuest) window.visitors.push(el.dataset.petGuest)
    }).observe(el, { attributeFilter: ['data-pet-guest'] })
  })
  const choose = async name => {
    await page.locator('[data-canvas-appearance-trigger]').click()
    await page.locator('[data-appearance-tab=motion]').click()
    await page.getByRole('radio', { name, exact: true }).click()
    await page.getByRole('button', { name: '关闭画布设置', exact: true }).click()
  }
  const visit = async (name, guest) => {
    await choose(name)
    // Weather visitors land only when the character is resting. Start a
    // fresh rest after each switch, even if a walk began in the panel.
    await pet.press('ArrowLeft')
    await page.waitForFunction(kind => window.visitors.includes(kind), guest)
  }
  await choose('雨夜霓虹港')
  await pet.locator('.pet-rain-canopy').waitFor()
  assert.equal(await pet.locator('.pet-rain-grip').evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  await visit('风过眼睫', 'petal')
  await visit('绿植玻璃（试用）', 'firefly')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.locator('[data-pet-scene]').waitFor({ state: 'detached' })
  assert.equal(await pet.locator('.pet-weather-guest, .pet-rain-canopy').count(), 0)
  await choose('关闭')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await pose('idle')
  assert.equal(await pet.getAttribute('data-pet-scene'), null)
  console.log('PASS gaze, both cheeks, release, Escape, reduced motion, context loss, chat, disable and weather')
})
