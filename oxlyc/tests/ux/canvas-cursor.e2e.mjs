/* global document, getComputedStyle, location, window */
import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const preference = 'oxlyc.canvas-cursor-preset.v1'
const cursor = locator => locator.evaluate(el => getComputedStyle(el).cursor)
const previews = new Map()
const samples = {
  classic: 'dopi-prism',
  cyber: 'dopi-cyber-lock',
  candy: 'dopi-candy-bunny',
  retro: 'dopi-retro-roller',
  ink: 'dopi-ink-crane',
}

async function verifyDrawings(settings, expected) {
  const drawings = settings.locator('button[data-cursor-id^="dopi-"] img')
  assert.equal(await drawings.count(), expected)
  await drawings.evaluateAll(images => Promise.all(images.map(image => image.decode())))
  const invalid = await drawings.evaluateAll(images => images.filter(image => {
    const css = getComputedStyle(image.parentElement).cursor
    const match = css.match(/\) (\d+) (\d+), default$/)
    if (!match || !css.includes(image.src)) return true
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.drawImage(image, 0, 0, 32, 32)
    return ctx.getImageData(Number(match[1]), Number(match[2]), 1, 1).data[3] <= 128
  }).map(image => image.parentElement.dataset.cursorId))
  assert.deepEqual(invalid, [], 'The preview and pointer must match with a visible hotspot')
}

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-cursor', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1380, height: 940 })
  const settings = page.locator('[data-canvas-cursor-settings]')
  const card = id => settings.locator(`button[data-cursor-id="${id}"]`)
  const collection = id => settings.locator(`input[type=radio][value="${id}"]`)
  const saved = () => page.evaluate(key => localStorage.getItem(key), preference)
  const prism = card('dopi-prism')
  const open = async theme => {
    await page.goto(`${base}?theme=${theme}`)
    await page.locator('[data-settings-tab="general"]').click()
    await settings.scrollIntoViewIfNeeded()
  }
  for (const theme of ['dark', 'light']) {
    await open(theme)
    assert.equal(await card(theme === 'dark' ? 'system' : 'dopi-prism').getAttribute('aria-pressed'), 'true')
    const before = await saved()
    assert.equal(await settings.getByRole('radio').count(), 5)
    for (const [group, id] of Object.entries(samples)) {
      await collection(group).check()
      assert.equal(await settings.locator('[data-cursor-id]').count(), 12)
      await verifyDrawings(settings, group === 'classic' ? 11 : 12)
      await card(id).hover()
      previews.set(id, await cursor(card(id)))
      assert.equal(await saved(), before, 'Browsing must not overwrite the current preference')
    }
    assert.match(previews.get(samples.classic), / 3 3, default$/)
    assert.match(previews.get(samples.cyber), / 16 16, default$/)
    await collection('classic').check()
    await prism.click()
    await page.mouse.move(0, 0)
    await settings.screenshot({ path: path.join(output, `settings-${theme}.png`), animations: 'disabled' })
    assert.equal(await settings.getByRole('button', { name: /浏览更多光标/ }).count(), 0)
  }
  await collection('classic').focus()
  await page.keyboard.press('ArrowRight')
  assert.equal(await collection('cyber').isChecked(), true)
  await card(samples.cyber).click()
  assert.equal(await saved(), samples.cyber)
  await collection('ink').check()
  assert.equal(await saved(), samples.cyber)
  assert.match(await settings.getByRole('status').innerText(), /锁定/)
  await open('dark')
  assert.equal(await collection('cyber').isChecked(), true)
  assert.equal(await card(samples.cyber).getAttribute('aria-pressed'), 'true')
  await page.mouse.move(0, 0)
  await settings.screenshot({ path: path.join(output, 'settings-cyber.png'), animations: 'disabled' })
  await page.evaluate(key => {
    localStorage.setItem(key, 'bibataModernIce')
    localStorage.setItem('oxlyc.canvas-cursor-hidden.v1', JSON.stringify(['dopi-prism']))
  }, preference)
  await open('dark')
  assert.equal(await card('system').getAttribute('aria-pressed'), 'true')
  assert.ok(await prism.isVisible())
  assert.doesNotMatch(await settings.innerText(), /Bibata/)

  const custom = settings.getByRole('button', { name: '我的光标', exact: true })
  for (const id of ['dopi-prism', 'dopi-glider']) {
    const buffer = await card(id).locator('img').screenshot()
    const previous = await custom.locator('img').evaluateAll(images => images[0]?.src || '')
    await settings.locator('input[type="file"]').setInputFiles({ name: 'cursor.png', mimeType: 'image/png', buffer })
    await page.waitForFunction(last => {
      const src = document.querySelector('[data-canvas-cursor-settings] button[aria-pressed=true] img')?.src
      return src !== last && src?.startsWith('data:image/png;base64,')
    }, previous)
    assert.ok((await cursor(custom)).includes(await custom.locator('img').getAttribute('src')))
  }
  await open('dark')
  assert.equal(await custom.getAttribute('aria-pressed'), 'true')
  await prism.click()
  await settings.getByRole('button', { name: '删除自定义光标' }).click()
  assert.equal(await prism.getAttribute('aria-pressed'), 'true')
  await page.evaluate(() => localStorage.setItem('oxlyc:locale:v1', 'en'))
  await page.setViewportSize({ width: 760, height: 940 })
  await open('light')
  assert.equal(await prism.getAttribute('aria-label'), 'Prism')
  assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth))
  await settings.screenshot({ path: path.join(output, 'settings-narrow.png') })
  for (const group of Object.keys(samples)) {
    await collection(group).check()
    assert.ok(await settings.evaluate(el => el.scrollWidth <= el.clientWidth &&
      [...el.querySelectorAll('[data-cursor-id] span')].every(label => label.scrollWidth <= label.clientWidth)))
    assert.doesNotMatch(await settings.innerText(), /settings\.general|dopi-/)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await card(samples.ink).hover()
  assert.equal(await card(samples.ink).locator('img').evaluate(img => getComputedStyle(img).transform), 'none')
})

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-cursor-stage', async (page, { base }) => {
  await page.addInitScript(key => {
    localStorage.setItem(key, new URLSearchParams(location.search).get('cursor'))
  }, preference)
  const cdp = await page.context().newCDPSession(page)
  for (const [id, preview] of previews) {
    for (const [zoom, deviceScaleFactor] of [[0.35, 1], [1.5, 2]]) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor, mobile: false })
      await page.goto(`${base}?zoom=${zoom}&cursor=${id}`)
      assert.equal(await page.evaluate(() => window.devicePixelRatio), deviceScaleFactor)
      const stage = page.locator('.generation-canvas-v2__stage')
      const node = stage.locator('[data-node-id="node-0"]')
      assert.equal(await cursor(stage), preview)
      assert.equal(await cursor(node), preview)
      assert.equal(await cursor(node.locator('[data-node-floating-toolbar] button:enabled').first()), 'pointer')
    }
  }
})
