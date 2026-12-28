import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-shoes', async (page, { base, output }) => {
  page.setDefaultTimeout(6000)
  await page.setViewportSize({ width: 1670, height: 970 })
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc.canvas-pet.scale.v1', new URL(location.href).searchParams.get('size') || '1')
    window.squeaks = 0
    const play = Audio.prototype.play
    Audio.prototype.play = function () {
      if (this.src.endsWith('/squeak.ogg')) this.addEventListener('playing', () => window.squeaks++, { once: true })
      return play.call(this)
    }
  })
  await page.route('**/assets/canvas-pet/squeak.ogg', r => r.fulfill({ path: path.resolve('src/assets/canvas-pet/squeak.ogg'), contentType: 'audio/ogg' }))
  await page.route(/\/(?:image|thumbnail)\/\d+\.png$/, r => r.fulfill({
    path: path.resolve('resources/onboarding-demo/shot-2.jpg'), contentType: 'image/jpeg',
  }))
  const pet = page.locator('[data-canvas-pet]')
  const shot = async name => {
    const b = await pet.boundingBox()
    await page.screenshot({ path: path.join(output, name + '.png'), clip: {
      x: Math.max(0, b.x + b.width / 2 - 240), y: Math.max(0, b.y - 94), width: 480, height: b.height + 156,
    } })
  }
  const open = async size => {
    await page.goto(base + '?size=' + size)
    await page.waitForFunction(() => window.petTest?.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await pet.waitFor()
    const b = await pet.boundingBox()
    assert.equal(b.width, Math.round(98 * size))
    return b
  }
  const start = async (x = .56, y = .92) => {
    const b = await pet.boundingBox()
    await page.mouse.move(b.x + b.width * x, b.y + b.height * y)
    await page.mouse.down()
    await page.mouse.move(1240, 290, { steps: 12 })
  }
  const wait = name => page.locator('[data-pet-shoe="' + name + '"]').waitFor()
  const graph = () => page.evaluate(() => {
    const s = window.petTest.snapshot()
    return [s.nodes.map(n => [n.id, n.position, n.prompt]), s.edges, s.canUndo, s.canRedo, window.petTest.requests.length]
  })
  for (const size of [1, 1.7, 3]) {
    const original = await open(size)
    const before = await graph()
    await start()
    await wait('squeal')
    await page.waitForTimeout(360)
    // Measure the actual drawn shoe, not the centre of the button.
    const anchor = await pet.evaluate(el => {
      const m = el.querySelector('[data-pet-bow-guide]').getScreenCTM()
      return { x: m.a * 174 + m.c * 288 + m.e, y: m.b * 174 + m.d * 288 + m.f, inverted: m.d < 0 }
    })
    assert.ok(anchor.inverted && Math.hypot(anchor.x - 1240, anchor.y - 290) < 3, JSON.stringify(anchor))
    await shot('cry-' + size)
    await page.keyboard.press('Home')
    await wait('please')
    assert.equal(await page.evaluate(() => window.squeaks), 0)
    await shot('plead-' + size)
    if (size === 3) {
      await page.mouse.move(1410, 288, { steps: 5 })
      await wait('squeal')
      await page.mouse.move(1240, 290, { steps: 7 })
      await page.mouse.up()
      await wait('huff')
      await page.waitForTimeout(530)
      await shot('huff')
      await pet.click()
      await page.locator('[data-pet-story="comfort"]').waitFor()
    } else {
      await page.mouse.move(19, 8, { steps: 9 })
      await page.waitForFunction(() => document.querySelector('[data-canvas-pet]').getBoundingClientRect().x < 2)
      const tip = await pet.locator('.pet-aside').boundingBox()
      assert.ok(tip && tip.x >= 0 && tip.y >= 0 && tip.x + tip.width <= 1670 && tip.y + tip.height <= 970)
      await page.keyboard.press('Escape')
      await page.mouse.up()
      await page.waitForFunction(o => {
        const el = document.querySelector('[data-canvas-pet]')
        const b = el.getBoundingClientRect()
        return !el.dataset.petShoe && !el.dataset.carrying && Math.hypot(b.x - o.x, b.y - o.y) < 2
      }, original)
    }
    assert.deepEqual(await graph(), before)
    console.log('PASS', size, 'shoe anchor, reaction, release, graph unchanged')
  }
  const circle = async sign => {
    const b = await pet.boundingBox()
    for (let i = 0; i <= 24; i++) {
      const angle = i * sign * Math.PI / 12
      await page.mouse.move(b.x + b.width * (.5 + .4 * Math.cos(angle)), b.y + b.height * (.5 + .4 * Math.sin(angle)))
      await page.waitForTimeout(14)
    }
  }
  for (const direction of [1, -1]) {
    await open(2)
    const before = await graph()
    await circle(direction)
    await page.locator('[data-pet-story="' + (direction > 0 ? 'clockwise' : 'counterclockwise') + '"]').waitFor()
    assert.deepEqual(await graph(), before)
  }
  await open(2)
  await page.evaluate(() => document.body.appendChild(document.createElement('textarea')).focus())
  await circle(1)
  assert.notEqual(await pet.getAttribute('data-pet-story'), 'clockwise')
  await open(2)
  const node = await page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]').boundingBox()
  await page.mouse.move(node.x + node.width / 2, node.y + node.height / 2)
  await page.mouse.down()
  await circle(-1)
  assert.notEqual(await pet.getAttribute('data-pet-story'), 'counterclockwise')
  await page.keyboard.press('Escape')
  await page.mouse.up()
  assert.equal(await page.locator('[data-pet-chat]').count(), 0)
  console.log('PASS both directions, no reaction during text entry or node drag')
  await open(2)
  await pet.click({ button: 'right' })
  const toggle = page.getByRole('button', { name: '拎鞋音效' })
  assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
  await toggle.click()
  await open(2)
  await start(.43)
  await wait('please')
  assert.equal(await page.evaluate(() => window.squeaks), 1)
  await page.evaluate(() => window.dispatchEvent(new Event('blur')))
  await page.mouse.up()
  await page.locator('[data-carrying]').waitFor({ state: 'detached' })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open(2)
  await start()
  await wait('startled')
  assert.equal(await pet.locator('.pet-shoes').evaluate(el => el.getAnimations().length), 0)
  await page.mouse.up()
  await page.locator('[data-pet-shoe]').waitFor({ state: 'detached' })
  assert.equal(await page.locator('[data-pet-chat]').count(), 0)
  console.log('PASS opt-in, persisted sound, silent by default, blur and reduced motion')
})
