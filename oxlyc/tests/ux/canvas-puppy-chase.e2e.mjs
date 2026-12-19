// Real garden and real animation clocks, isolated projects and preferences.
/* global window, MutationObserver */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-puppy-chase', async (page, { base, output }) => {
  page.setDefaultTimeout(13000)
  await page.setViewportSize({ width: 1240, height: 780 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
  })
  await page.goto(base)
  const dog = page.locator('button[data-puppy]')
  const cage = page.locator('button[data-puppy-cage]')
  const chain = page.locator('[data-puppy-chain]')
  const actor = page.locator('[data-canvas-pet]')
  const menu = page.locator('.pet-actions')
  const summon = menu.locator('[data-pet-action="summon"]')
  const overlay = page.locator('[data-pet-layer]')
  const key = 'oxlyc.canvas-puppy-caged.v1'
  const stored = () => page.evaluate(k => localStorage.getItem(k), key)
  const save = name => page.screenshot({ path: path.join(output, name + '.png') })
  const state = () => page.evaluate(() => window.petTest.snapshot())
  const step = name => page.locator(`[data-puppy-chase="${name}"]`).waitFor({ state: 'attached' })
  await chain.waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  const before = await state()
  await overlay.evaluate(el => {
    const history = window.chaseHistory = { girl: [], dog: [] }
    new MutationObserver(records => {
      for (const r of records) {
        const queue = r.attributeName === 'data-puppy-beat' ? history.girl : history.dog
        const value = r.target.getAttribute(r.attributeName)
        if (value && queue.at(-1) !== value) queue.push(value)
      }
    }).observe(el, { subtree: true, attributes: true, attributeFilter: ['data-puppy-chase', 'data-puppy-beat'] })
  })
  const invite = async (roll, keyboard = false) => {
    await actor.click({ button: 'right' })
    await summon.waitFor()
    assert.equal(await summon.isEnabled(), true)
    // Keep all normal animation and navigation clocks; control this click's draw only.
    await summon.evaluate((button, value) => button.addEventListener('click', () => {
      const random = Math.random
      Math.random = () => value
      window.setTimeout(() => { Math.random = random }, 0)
    }, { once: true }), roll)
    if (keyboard) await summon.press('Enter')
    else await summon.click()
    await menu.waitFor({ state: 'hidden' })
    await page.mouse.move(88, 136)
  }
  await invite(.75)
  await step('first')
  assert.equal(await dog.getAttribute('data-tethered'), 'false')
  await step('second')
  await save('escape')
  await step('third')
  await save('mad')
  await step('caught')
  await save('caught')
  await step('windup')
  await page.locator('.puppy-open-cage .pup-cage[data-open=true]').waitFor()
  assert.equal(await stored(), null, 'The door must remain open while they are still playing')
  await step('flight')
  assert.equal(await actor.getAttribute('data-pet-pose'), 'toyKick')
  await page.waitForTimeout(280)
  await save('flight')
  await cage.waitFor()
  assert.equal(await cage.getAttribute('data-pose'), 'cry')
  await page.waitForTimeout(770)
  await save('cage')
  const history = await page.evaluate(() => window.chaseHistory)
  assert.deepEqual(history.dog, ['first', 'second', 'third', 'caught', 'windup', 'kick', 'flight'])
  assert.deepEqual(history.girl, ['miss', 'mad', 'grab', 'mad', 'kick'])
  assert.equal(await stored(), 'true')
  assert.equal(await chain.count(), 0)
  assert.deepEqual(await state(), before)
  await page.reload()
  await cage.waitFor()
  await cage.click({ button: 'right' })
  assert.equal(await page.locator('[data-puppy-menu]').count(), 0)
  await actor.click({ button: 'right' })
  await summon.waitFor()
  assert.equal(await summon.isDisabled(), true, 'Summoning must not bypass the locked cage')
  await menu.screenshot({ path: path.join(output, 'locked-menu.png') })
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await actor.press('Home')
  await page.waitForTimeout(1700)
  assert.equal(await stored(), 'true')
  await cage.click({ position: { x: 38, y: 10 } })
  await chain.waitFor()
  assert.equal(await stored(), 'false')
  assert.equal(await dog.getAttribute('data-tethered'), 'false')
  // Two consecutive calls in this same, already-unleashed scene draw different games.
  await invite(.25, true)
  await page.locator('button[data-puppy-game="fetch"]').waitFor()
  await page.locator('[data-puppy-ball]').waitFor()
  // The actor remains an assistant. Calling the assistant must cancel a chase
  // before it can post a late lock to the next scene.
  await invite(.75)
  await step('second')
  await page.locator('[data-puppy-ball]').waitFor({ state: 'hidden' })
  await actor.press('Enter')
  await page.locator('[data-pet-chat]').waitFor()
  await page.locator('[data-puppy-chase]').waitFor({ state: 'detached' })
  assert.equal(await stored(), 'false')
  assert.equal(await page.evaluate(() => window.petTest.generated + window.petTest.requests.length), 0)
  console.log('PASS Xiaobai: summon reroll, three pursuits, two misses, kick, tears, persistent cage, user release, assistant priority')
})
