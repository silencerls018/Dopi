// node tests/ux/canvas-pet-growth.e2e.mjs
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/canvas-pet.fixture.tsx', 'canvas-pet-growth', async (page, { base, output }) => {
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 1360, height: 840 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const old = ['berry', 'dream', 'studio', 'sky', 'bunny', 'garden'].flatMap(kind =>
    [0, 1].map(variant => ({ kind, variant, heart: !variant })))
  await page.addInitScript(pages => {
    localStorage.setItem('oxlyc.canvas-pet.v1', 'true')
    if (!localStorage.getItem('oxlyc.canvas-pet.album.v1')) localStorage.setItem('oxlyc.canvas-pet.album.v1', JSON.stringify(pages))
  }, old)
  const day = n => page.clock.setFixedTime(new Date(2026, 11, 10 + n * 4, 11))
  const book = () => page.evaluate(() => JSON.parse(localStorage.getItem('oxlyc.canvas-pet.garden.v2')))
  const pet = page.locator('[data-canvas-pet]')
  const mail = page.locator('[data-pet-mail]')
  const diary = page.locator('[data-pet-letter="diary"]')
  const garden = page.locator('[data-pet-garden]')
  const capture = name => page.screenshot({ path: path.join(output, name + '.png') })
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.locator('[data-pet-letter]').waitFor({ state: 'hidden' })
  }
  const home = async () => {
    await pet.click({ button: 'right' })
    await page.locator('[data-pet-action="home"]').click()
  }
  await day(1)
  await page.goto(base)
  await page.locator('[data-viewport-ready="true"]').waitFor()
  await page.waitForFunction(() => window.petTest.snapshot().nodes.every(n => n.meta.imageWidth && n.meta.imageHeight))
  await mail.click()
  await diary.waitFor()
  assert.deepEqual((await book()).pages, old)
  await page.locator('[data-pet-album]').click()
  await page.locator('[data-pet-stamp][aria-pressed="true"]').waitFor()
  await capture('old-book')
  await close()
  await home()
  await home()
  assert.deepEqual((await book()).bond.moments, ['garden'])
  await pet.click()
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('oxlyc.canvas-pet.garden.v2')).bond.moments.includes('bunny'))
  await mail.click()
  await diary.waitFor()
  await close()

  for (let i = 2; i <= 7; i++) {
    await day(i)
    await mail.click()
    const level = i < 4 ? 1 : i < 7 ? 2 : 3
    assert.equal(await garden.getAttribute('data-bond'), String(level))
    assert.equal(await garden.locator('.pet-garden-lights circle').first().isVisible(), i >= 4)
    assert.equal(await garden.locator('.pet-garden-lights g').isVisible(), i >= 7)
    const theme = ({ 2: 'lantern', 4: 'seaside', 7: 'picnic' })[i]
    if (theme) {
      await page.locator('[data-pet-answer="1"]').click()
      await page.locator('[data-pet-drawing="' + theme + '"]').waitFor()
      await capture(theme)
      await page.locator('[data-pet-stamp]').click()
      await page.locator('[data-pet-more]').click()
    }
    await diary.waitFor()
    assert.equal((await book()).bond.days, i)
    if (i === 2) {
      await capture('secret')
      await diary.locator('[data-pet-talk="1"]').click()
      assert.equal((await book()).bond.sign, 'wink')
      await page.reload()
      await pet.locator('.pet-aside').filter({ hasText: '眨一下' }).waitFor()
      await capture('hello')
    } else {
      if (i === 7) await capture('friends')
      await close()
    }
    if (i === 3 || i === 6) await home()
  }
  const result = await book()
  assert.equal(result.pages.length, 15)
  assert.deepEqual(result.pages.slice(3), old)
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('oxlyc.canvas-pet.album.v1'))), old)
  assert.deepEqual(await page.evaluate(() => [window.petTest.requests.length, window.petTest.generated]), [0, 0])
  console.log('PASS legacy album and hearts, seven non-consecutive visits, garden decorations, secret handshake, three new journeys, no model calls')
})
