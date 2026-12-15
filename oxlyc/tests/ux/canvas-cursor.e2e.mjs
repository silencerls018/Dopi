import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

const preference = 'oxlyc.canvas-cursor-preset.v1'
const cursor = locator => locator.evaluate(el => getComputedStyle(el).cursor)
let preview

await withProductionFixture('tests/ux/settings-performance.fixture.tsx', 'canvas-cursor', async (page, { base, output }) => {
  await page.setViewportSize({ width: 1380, height: 940 })
  const settings = page.locator('[data-canvas-cursor-settings]')
  const card = id => settings.locator(`button[data-cursor-id="${id}"]`)
  const prism = card('dopi-prism')
  const open = async theme => {
    await page.goto(`${base}?theme=${theme}`)
    await page.locator('[data-settings-tab="general"]').click()
    await settings.scrollIntoViewIfNeeded()
  }
  for (const theme of ['dark', 'light']) {
    await open(theme)
    assert.equal(await card(theme === 'dark' ? 'system' : 'dopi-prism').getAttribute('aria-pressed'), 'true')
    const drawings = settings.locator('button[data-cursor-id^="dopi-"] img')
    assert.equal(await drawings.count(), 11)
    await drawings.evaluateAll(images => Promise.all(images.map(image => image.decode())))
    const allTipsVisible = await drawings.evaluateAll(images => images.every(image => {
      const match = getComputedStyle(image.parentElement).cursor.match(/\) (\d+) (\d+), default$/)
      if (!match) return false
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')
      ctx.drawImage(image, 0, 0, 32, 32)
      return ctx.getImageData(Number(match[1]), Number(match[2]), 1, 1).data[3] > 128
    }))
    assert.ok(allTipsVisible, 'A cursor hotspot must land on visible artwork')
    await prism.hover()
    preview = await cursor(prism)
    assert.ok(preview.includes(await prism.locator('img').getAttribute('src')))
    assert.match(preview, / 3 3, default$/)
    await prism.click()
    await page.mouse.move(0, 0)
    await settings.screenshot({ path: path.join(output, `settings-${theme}.png`), animations: 'disabled' })
    assert.equal(await settings.locator('[data-cursor-id]').count(), 12)
    assert.equal(await settings.getByRole('button', { name: /浏览更多光标/ }).count(), 0)
  }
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
})

await withProductionFixture('tests/ux/canvas-node-interactions.fixture.tsx', 'canvas-cursor-stage', async (page, { base }) => {
  await page.addInitScript(key => localStorage.setItem(key, 'dopi-prism'), preference)
  const cdp = await page.context().newCDPSession(page)
  for (const [zoom, deviceScaleFactor] of [[0.35, 1], [1.5, 2]]) {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1300, height: 900, deviceScaleFactor, mobile: false })
    await page.goto(`${base}?zoom=${zoom}`)
    assert.equal(await page.evaluate(() => window.devicePixelRatio), deviceScaleFactor)
    const stage = page.locator('.generation-canvas-v2__stage')
    const node = stage.locator('[data-node-id="node-0"]')
    assert.equal(await cursor(stage), preview)
    assert.equal(await cursor(node), preview)
    assert.equal(await cursor(node.locator('[data-node-floating-toolbar] button:enabled').first()), 'pointer')
  }
})
