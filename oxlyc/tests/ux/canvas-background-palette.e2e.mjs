import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const run = process.env.DOPI_PALETTE_ELECTRON === '1'
  ? (await import('./helpers/foliageDesktopFixture.mjs')).withFoliageDesktopFixture : withProductionFixture

await run('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-background-palette', async (page, { base, output }) => {
  await page.addInitScript(() => {
    localStorage.setItem('oxlyc:canvas:composer-pinned', 'false')
    const key = 'oxlyc.canvas-appearance.v1'
    if (!localStorage.getItem(key)) {
      localStorage.setItem('oxlyc.canvas-theme.v1', 'flow')
      localStorage.setItem(key, JSON.stringify({ style: 'grid', color: 'default', starfield: false, starfieldStyle: 'stars' }))
    }
  })
  await page.route('**/image/*.png', route => route.fulfill({
    path: path.resolve('resources/onboarding-demo', route.request().url().endsWith('/0.png') ? 'shot-2.jpg' : 'shot-3.jpg'),
    contentType: 'image/jpeg',
  }))
  const menu = page.locator('[data-canvas-appearance]')
  const trigger = page.locator('[data-canvas-appearance-trigger]')
  const stage = page.locator('[data-canvas-background-style]').first()
  const tab = key => page.locator(`[data-appearance-tab="${key}"]`)
  const colors = menu.locator('[data-appearance-color]')
  const color = name => menu.locator(`[data-appearance-color="${name}"]`)
  const style = name => menu.locator(`[data-appearance-style="${name}"]`)
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('oxlyc.canvas-appearance.v1')))
  const background = element => element.evaluate(el => getComputedStyle(el).backgroundColor)
  const capture = async name => {
    await page.mouse.move(0, 0)
    await menu.screenshot({ path: path.join(output, name + '.png'), animations: 'disabled' })
  }
  const open = async () => {
    await trigger.waitFor({ state: 'attached' })
    if (!await trigger.isVisible()) await page.locator('[data-canvas-more-tools]').click()
    await trigger.click()
    await colors.first().waitFor()
    assert.equal(await tab('palette').getAttribute('aria-selected'), 'true')
    assert.equal(await colors.count(), 18)
    assert.equal(await menu.locator('[data-appearance-style]').count(), 3)
    await page.evaluate(() => document.fonts.ready)
  }
  const fits = async () => {
    const geometry = await menu.evaluate(el => {
      const { top, bottom, left, right } = el.getBoundingClientRect()
      const page = el.querySelector('[role=tabpanel]')
      return { visible: top >= 0 && bottom <= innerHeight && left >= 0 && right <= innerWidth,
        x: page.scrollWidth - page.clientWidth, y: page.scrollHeight - page.clientHeight, scroll: page.scrollTop }
    })
    assert.deepEqual(geometry, { visible: true, x: 0, y: 0, scroll: 0 })
  }
  const verifyColors = async () => {
    const values = new Set()
    for (const button of await colors.all()) {
      const key = await button.getAttribute('data-appearance-color')
      await button.click()
      const sample = await background(button.locator('.canvas-swatch'))
      assert.equal(await button.getAttribute('aria-checked'), 'true')
      assert.equal((await saved()).color, key)
      assert.equal(await stage.getAttribute('data-canvas-background-color'), key)
      assert.equal(await background(stage), sample)
      assert.notEqual(sample, 'rgba(0, 0, 0, 0)')
      values.add(sample)
    }
    assert.equal(values.size, 18)
    return [...values]
  }

  await page.setViewportSize({ width: 1366, height: 768 })
  await page.goto(base + '?scheme=dark')
  await open()
  await capture('dark')
  await fits()
  const initial = await saved()
  assert.equal(await style('grid').getAttribute('aria-checked'), 'true')
  await color('lagoon').hover()
  assert.equal(await background(style('dots').locator('.canvas-swatch')), await background(color('lagoon').locator('.canvas-swatch')))
  assert.deepEqual(await saved(), initial)
  assert.equal(await background(stage), await background(color('default').locator('.canvas-swatch')))
  await page.mouse.move(0, 0)
  assert.equal(await background(style('dots').locator('.canvas-swatch')), await background(stage))
  const dark = await verifyColors()
  await color('lagoon').click()
  await capture('lagoon')
  await page.screenshot({ path: path.join(output, 'canvas.png') })
  for (const pattern of ['solid', 'dots', 'grid']) {
    await style(pattern).click()
    assert.equal(await stage.getAttribute('data-canvas-background-style'), pattern)
    assert.equal((await saved()).style, pattern)
  }
  await color('lagoon').press('ArrowDown')
  assert.equal((await saved()).color, 'lightPink')
  await color('lightPink').press('ArrowUp')
  assert.equal((await saved()).color, 'lagoon')
  await tab('palette').press('End')
  assert.equal(await tab('theme').getAttribute('aria-selected'), 'true')
  await capture('themes')
  await page.keyboard.press('Escape')
  await menu.waitFor({ state: 'detached' })
  assert.ok(await trigger.evaluate(el => el === document.activeElement))
  await open()
  assert.equal(await color('lagoon').getAttribute('aria-checked'), 'true')
  await tab('motion').click()
  await menu.getByRole('radio', { name: '星星', exact: true }).click()
  await menu.getByRole('button', { name: '关闭画布设置' }).click()
  await open()
  assert.equal((await saved()).starfield, true)
  assert.equal(await menu.locator('[aria-checked=true]').count(), 0)
  await capture('animated')
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(true))
  await color('plum').click()
  assert.equal((await saved()).starfield, true)
  await page.evaluate(() => window.interactionTest.setCanvasPerformanceMode(false))
  await color('inkBlue').click()
  assert.deepEqual(await saved(), { style: 'grid', color: 'inkBlue', starfield: false, starfieldStyle: 'stars' })
  await page.goto(base + '?scheme=light')
  await open()
  await capture('light')
  await fits()
  assert.equal(await color('inkBlue').getAttribute('aria-checked'), 'true')
  const light = await verifyColors()
  assert.ok(light.every((value, i) => value !== dark[i]))
  await tab('theme').click()
  await page.locator('[data-canvas-theme-option=classic]').click()
  for (const [width, height, language] of [
    [1024, 560, 'zh'], [900, 490, 'en'], [684, 448, 'zh'], [683, 384, 'zh'], [384, 520, 'zh'], [390, 820, 'zh'],
  ]) {
    await page.setViewportSize({ width, height })
    await page.goto(base + '?scheme=dark&language=' + language)
    await open()
    await capture('compact-' + width)
    await fits()
    assert.equal(await menu.getAttribute('data-canvas-appearance'), 'classic')
    assert.equal(await tab('palette').textContent(), language === 'en' ? 'Background' : '背景配色')
  }
  assert.equal(await page.evaluate(() => window.interactionTest.audit.generationRequests), 0)
  console.log('PASS palette: 18 distinct colors in each scheme, 3 styles, preview, persistence, active scene, performance mode, keyboard and first screen')
}, { deviceScaleFactor: 1.5 })
