// node tests/ux/canvas-pet-practice.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-practice', async (page, { base, output }) => {
  page.setDefaultTimeout(8500)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route(/\/(?:image|thumbnail)\/\d\.png$/, route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  const pet = page.locator('[data-canvas-pet]')
  const chat = page.locator('[data-pet-chat]')
  const input = page.getByRole('textbox', { name: '画布助手输入' })
  const held = pet.locator('[data-pet-held="shot-1"]')
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-1"]')
  const cart = pet.locator('[data-pet-cart]')
  const practice = () => page.evaluate(() => localStorage.getItem('oxlyc.canvas-pet.catch.v1'))
  const graph = () => page.evaluate(() => {
    const { nodes, edges, groups, canUndo, canRedo } = window.petTest.snapshot()
    return { nodes, edges, groups, canUndo, canRedo }
  })
  const open = async () => {
    await page.goto(base + '?handoff')
    await page.locator('[data-viewport-ready="true"]').waitFor()
    await shot.locator('img:visible').first().evaluate(el => el.decode())
    await pet.evaluate(el => {
      window.appearances = []
      new MutationObserver(() => window.appearances.push(el.dataset.petPose))
        .observe(el, { attributes: true, attributeFilter: ['data-pet-pose'] })
    })
  }
  const pose = name => page.locator('[data-canvas-pet][data-pet-pose="' + name + '"]').waitFor()
  const seen = name => page.waitForFunction(value => window.appearances.includes(value), name)
  const trace = () => page.evaluate(() => window.appearances)
  const close = async () => {
    await chat.getByRole('button', { name: '收起助手', exact: true }).click()
    await chat.waitFor({ state: 'detached' })
  }
  const drop = async (expected, cancel = false) => {
    const start = await shot.boundingBox()
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
    await page.mouse.down()
    const end = await pet.boundingBox()
    await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, { steps: 10 })
    await pose('brace')
    if (cancel) await page.keyboard.press('Escape')
    await page.evaluate(() => { window.appearances.length = 0 })
    await page.mouse.up()
    if (cancel) return
    await input.waitFor()
    await page.waitForFunction(() => document.activeElement?.tagName === 'TEXTAREA')
    await held.locator('[data-pet-node-preview]').waitFor()
    assert.equal(await held.getAttribute('data-pet-practice'), expected)
  }
  await open()
  const before = await graph()
  await drop('', true)
  assert.equal(await practice(), null)
  await drop('first')
  await seen('plop')
  assert.equal(await practice(), '1')
  await input.fill('先替我收好')
  await close()
  await pet.dblclick()
  await held.waitFor()
  assert.equal(await held.getAttribute('data-pet-practice'), null, 'Reopening a draft is not a drop')
  assert.equal(await practice(), '1')
  assert.equal(await input.inputValue(), '先替我收好')
  await close()

  await drop('balance')
  await seen('beam')
  assert.ok((await trace()).includes('wobble'))
  assert.ok(!(await trace()).includes('plop'))
  await close()
  for (let i = 3; i <= 5; i++) {
    await drop('steady')
    await seen('proud')
    assert.ok(!(await trace()).some(p => ['wobble', 'plop'].includes(p)))
    assert.equal(await cart.count(), 0)
    assert.equal(await practice(), String(i))
    await close()
  }
  await drop('cart')
  await cart.waitFor()
  await seen('beam')
  assert.equal(await practice(), '6')
  assert.ok(!(await trace()).includes('plop'))
  assert.equal(await cart.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  assert.equal(await held.locator('[data-pet-node-preview]').count(), 1)
  assert.equal(await input.inputValue(), '先替我收好')
  await page.mouse.move(320, 112)
  await page.screenshot({ path: path.join(output, 'cart.png') })
  await close()
  assert.deepEqual(await graph(), before)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await open()
  await drop('cart')
  await cart.waitFor()
  assert.ok(!(await trace()).includes('caught'))
  assert.equal(await cart.evaluate(el => el.getAnimations({ subtree: true }).length), 0)
  assert.equal(await practice(), '6')
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS first fall, balance, steady catch, print cart, draft restore, capped local practice and reduced motion')
})
