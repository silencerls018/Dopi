import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/asset-thumbnail-cache.fixture.tsx', 'asset-thumbnail-cache', async (page, { base, output }) => {
  const originals = []
  page.on('request', request => { if (request.url().startsWith('oxlyc-local:')) originals.push(request.url()) })
  const ready = () => page.waitForFunction(() => {
    const images = [...document.querySelectorAll('[data-asset-browser-preview] img')]
    return images.length >= 6 && images.every(image => image.complete && image.naturalWidth > 0)
  })
  for (const mode of ['', '?performance']) {
    await page.goto(base + mode)
    await page.mouse.move(80, 45)
    await ready()
    const before = await page.evaluate(() => {
      window.retainedImages = [...document.querySelectorAll('[data-asset-browser-preview] img')]
      return structuredClone(window.thumbnailAudit)
    })
    assert(await page.getByText('1:01', { exact: true }).count() > 0, 'Video durations survive the shared preview pipeline')
    assert(before.generated.length < 30, '500 assets must not all start generation')
    assert(before.generated.every(request => request.profile === 'browser'), 'Both modes use 256px previews at 1x')
    for (let repeat = 0; repeat < 8; repeat++) {
      await page.mouse.move(1000, 650)
      await page.waitForFunction(() => document.querySelector('[data-panel]').hidden)
      await page.mouse.move(80, 45)
      await page.waitForFunction(() => !document.querySelector('[data-panel]').hidden)
      assert(await page.evaluate(() => window.retainedImages.every(image => image.isConnected && image.complete)), 'Reopening must retain the decoded image DOM')
    }
    assert.deepEqual(await page.evaluate(() => window.thumbnailAudit), before, 'Repeated hover must do zero new lookups or generations')
    const scroll = page.locator('[data-asset-browser-scroll]')
    await scroll.evaluate(element => { element.scrollTop = 6000 })
    await page.waitForFunction(count => window.thumbnailAudit.generated.length > count, before.generated.length)
    await ready()
    await scroll.evaluate(element => { element.scrollTop = 0 })
    await ready()
    const counts = await page.evaluate(() => {
      const counts = {}
      for (const request of window.thumbnailAudit.generated) counts[request.url] = (counts[request.url] || 0) + 1
      return Object.values(counts)
    })
    assert(counts.every(count => count === 1), 'Scrolling back must reuse warm entries')
    assert(await page.locator('[data-asset]').count() < 35, 'Virtual rows bound mounted image memory')
    await page.evaluate(() => window.replaceSource())
    await page.waitForFunction(() => document.querySelector('[data-asset="0"] img')?.src.includes('-v1.png'))
    const changed = await page.evaluate(() => window.thumbnailAudit.generated.filter(request => request.url.endsWith('/0.png')).length)
    assert.equal(changed, 2, 'Same-path source update must generate a fresh preview')
    await page.evaluate(() => window.clearPreviews())
    await page.waitForFunction(() => window.thumbnailAudit.generated.filter(request => request.url.endsWith('/0.png')).length === 3)
    await ready()
    await page.screenshot({ path: path.join(output, mode ? 'performance.png' : 'normal.png') })
    console.log(`PASS ${mode || 'normal'}: 8 hover cycles, retained images, no repeated work, bounded 500-asset grid, source replacement and cache clear`)
  }
  assert.equal(originals.length, 0, 'Never load full local originals for small tiles')
})
