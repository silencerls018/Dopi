// node tests/ux/canvas-puppy.e2e.mjs — real garden and canvas, local demo assets only.
/* global window, document */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-puppy', async (first, { base, output }) => {
  const context = await first.context().browser().newContext({ viewport: { width: 1440, height: 900 } })
  const errors = []
  context.on('page', tab => tab.on('pageerror', error => errors.push(error.message)))
  context.setDefaultTimeout(12000)
  const page = await context.newPage()
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  // A new pet owner has no separate puppy preference.
  await page.addInitScript(() => {
    if (!localStorage.getItem('oxlyc.canvas-pet.v1')) localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
  })
  const dog = page.locator('button[data-puppy]')
  const chain = page.locator('button[data-puppy-chain]')
  const garden = page.locator('[data-pet-garden]')
  const ranran = page.locator('[data-canvas-pet]')
  const menu = page.locator('.pet-actions')
  const summon = menu.locator('[data-pet-action="summon"]')
  const oldActions = page.locator('[data-puppy-menu], [data-puppy-action]')
  const ball = page.locator('[data-puppy-ball]')
  const pose = name => page.locator(`button[data-puppy][data-pose="${name}"]`)
  const tethered = value => page.locator(`button[data-puppy][data-tethered="${value}"]`).waitFor()
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const snapshot = () => page.evaluate(() => window.petTest.snapshot())
  const ready = async () => {
    await page.locator('.generation-canvas-v2[data-viewport-ready="true"]').waitFor()
    await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
    await Promise.all([dog.waitFor(), chain.waitFor(), garden.waitFor(), ranran.waitFor()])
    await page.evaluate(() => document.fonts.ready)
  }
  const openMenu = async theme => {
    await ranran.click({ button: 'right' })
    await summon.waitFor()
    assert.equal(await menu.getByRole('button', { name: '召唤小白', exact: true }).count(), 1)
    assert.equal(await summon.isEnabled(), true)
    await menu.screenshot({ path: path.join(output, 'summon-' + theme + '.png') })
    assert.ok(await menu.evaluate(el => {
      const { left, right, top, bottom } = el.getBoundingClientRect()
      const button = el.querySelector('[data-pet-action="summon"]')
      const b = button.getBoundingClientRect()
      const hit = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
      return left >= 0 && top >= 0 && right <= window.innerWidth && bottom <= window.innerHeight &&
        el.scrollWidth <= el.clientWidth && button.scrollWidth <= button.clientWidth && button.contains(hit) &&
        [...el.querySelectorAll('button')].every(other => {
          const r = other.getBoundingClientRect()
          return other === button || r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom
        })
    }), 'The summon button fits and does not cover any other action')
  }
  const noJobs = async () => {
    assert.deepEqual(await page.evaluate(() => {
      const { requests, generated, cancelled, grants, runs } = window.petTest
      return [requests.length, generated, cancelled, grants.length, runs.length]
    }), [0, 0, 0, 0, 0])
    assert.equal(await page.locator('[data-pet-chat]').count(), 0)
  }

  await page.goto(base)
  await ready()
  await tethered(true)
  assert.ok(await chain.getAttribute('aria-label'), 'A keyboard user needs a named leash control')
  await capture('garden')
  const before = await snapshot()
  const start = await dog.boundingBox()
  await dog.click()
  await pose('pat').waitFor()
  await dog.dblclick()
  assert.equal(await oldActions.count(), 0)
  for (const control of [dog, chain]) {
    await control.click({ button: 'right' })
    assert.equal(await oldActions.count(), 0)
    assert.equal(await menu.count(), 0)
  }
  await tethered(true)
  // Exercise the links outside the post button, not just its lock icon.
  const link = await chain.locator('path[pointer-events="stroke"]').evaluate(path => {
    const p = path.getPointAtLength(path.getTotalLength() / 2).matrixTransform(path.getScreenCTM())
    return { x: p.x, y: p.y }
  })
  await page.mouse.click(link.x, link.y)
  await tethered(false)
  await page.waitForFunction(start => {
    const p = document.querySelector('button[data-puppy]')?.getBoundingClientRect()
    return p && Math.hypot(p.x - start.x, p.y - start.y) > 75
  }, start)
  await capture('freedom')
  await chain.click()
  await tethered(true)
  await garden.click({ position: { x: 128, y: 38 } })
  await page.locator('[data-puppy-game="welcome"]').waitFor()
  await capture('welcome')
  await openMenu('dark')
  // Control randomness only during this real click. No product test hooks.
  await summon.evaluate(button => button.addEventListener('click', () => {
    const random = Math.random
    Math.random = () => .25
    window.setTimeout(() => { Math.random = random }, 0)
  }, { once: true }))
  await summon.click()
  await menu.waitFor({ state: 'hidden' })
  await tethered(false)
  await ball.waitFor()
  assert.equal(await dog.getAttribute('data-puppy-game'), 'fetch')
  await capture('throw')
  await pose('fetch').waitFor()
  await capture('return')
  await pose('fetch').waitFor({ state: 'hidden' })
  await ball.waitFor({ state: 'hidden' })
  await pose('stroke').waitFor()
  assert.equal(await ranran.getAttribute('data-puppy-beat'), 'stroke')
  assert.equal(await ranran.getAttribute('data-pet-pose'), 'stroke')
  await ranran.locator('.puppy-reach').waitFor()
  await page.waitForTimeout(940)
  await capture('friends')
  await chain.click()
  await tethered(true)
  assert.deepEqual(await snapshot(), before, 'Dog interactions must leave nodes, selection, edges, zoom and undo untouched')
  await noJobs()

  // A real pan should go through both controls, even before pointerup.
  const shot = page.locator('.generation-canvas-v2-node[data-node-id="shot-0"]')
  const old = await shot.boundingBox()
  await page.mouse.move(100, 145)
  await page.mouse.down({ button: 'middle' })
  await page.mouse.move(161, 170, { steps: 8 })
  await page.locator('.generation-canvas-v2__stage[data-panning]').waitFor()
  for (const control of [dog, chain]) {
    assert.equal(await control.evaluate(el => {
      const b = el.getBoundingClientRect()
      const target = document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)
      return el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !target?.closest('[data-pet-layer]')
    }), true, 'The puppy stays visible but gives the canvas pointer priority')
  }
  await page.mouse.up({ button: 'middle' })
  await page.locator('.generation-canvas-v2__stage[data-panning]').waitFor({ state: 'hidden' })
  assert.ok(Math.abs((await shot.boundingBox()).x - old.x) > 30)
  await tethered(true)
  for (const control of [dog, chain]) {
    const width = (await shot.boundingBox()).width
    await control.hover()
    await page.keyboard.down('Control')
    await page.mouse.wheel(0, -120)
    await page.keyboard.up('Control')
    await page.waitForFunction(width => {
      const card = document.querySelector('.generation-canvas-v2-node[data-node-id="shot-0"]')
      return card.getBoundingClientRect().width > width + 10 &&
        !document.querySelector('.generation-canvas-v2__stage[data-viewport-moving="true"]')
    }, width)
  }
  await noJobs()

  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 940, height: 620 })
  // An old opt-out must no longer suppress Xiaobai when Ranran is enabled.
  await page.evaluate(() => localStorage.setItem('oxlyc.canvas-puppy.v1', 'false'))
  await page.goto(base + '?theme=light')
  await ready()
  await tethered(true)
  await capture('light')
  await chain.press('Enter')
  await tethered(false)
  await openMenu('light')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'hidden' })
  await chain.press('Enter')
  await tethered(true)
  const settings = await context.newPage()
  await settings.goto(base + '?settings&theme=light')
  const petSetting = settings.locator('[data-canvas-pet-settings]')
  const toggle = petSetting.locator('h3 label[for]')
  assert.equal(await petSetting.locator('input[type="checkbox"]').isChecked(), true)
  assert.equal(await settings.locator('[data-puppy-settings]').count(), 0)
  assert.equal(await settings.locator('input[type="checkbox"]').count(), 1)
  await settings.screenshot({ path: path.join(output, 'settings.png'), clip: { x: 0, y: 0, width: 710, height: 190 } })
  await toggle.click()
  await Promise.all([dog, chain, ranran].map(el => el.waitFor({ state: 'detached' })))
  await settings.reload()
  assert.equal(await petSetting.locator('input[type="checkbox"]').isChecked(), false)
  await toggle.click()
  await settings.close()
  await page.bringToFront()
  await ready()
  await ranran.click({ button: 'right' })
  await page.locator('[data-pet-action="off"]').click()
  await page.locator('.generation-canvas-v2-assistant__launcher').waitFor()
  await Promise.all([dog, chain, ball, menu, ranran].map(el => el.waitFor({ state: 'detached' })))
  await noJobs()
  await context.close()
  assert.deepEqual(errors, [])
  console.log('PASS Xiaobai: leash, petting, running, welcome, summon and fetch, menu layout, canvas gestures, legacy preferences and shared pet switch')
})
