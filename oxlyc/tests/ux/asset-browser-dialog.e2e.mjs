import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/asset-browser-dialog.fixture.tsx', 'asset-browser-dialog', async (page, { base, output }) => {
  const forbidden = []
  page.on('request', request => {
    if (/^(oxlyc-local:|https:\/\/provider\.invalid)/.test(request.url())) forbidden.push(request.url())
  })
  for (const mode of ['', '?performance']) {
    await page.goto(base + mode)
    await page.waitForFunction(() => {
      const images = [...document.querySelectorAll('[data-asset-browser-preview] img')]
      return images.length >= 6 && images.every(image => image.complete && image.naturalWidth > 0)
    })
    assert(await page.locator('[data-asset-browser-preview]').count() < 80, '500 assets must use bounded virtual rows')
    assert(await page.evaluate(() => dialogAudit.lookups.every(request => request.profile === 'browser')), '160px tiles use existing 256px previews')
    assert.equal(await page.evaluate(() => dialogAudit.generated.length), 0, 'Existing cache must avoid generation')
    const first = page.locator('button[title="素材 000"]')
    await first.hover()
    await page.locator('[data-asset-hover-preview] img[src$="-canvas.png"]').waitFor()
    assert.equal(await first.getAttribute('aria-pressed'), 'false', 'Hover does not change multiselection')
    await first.click()
    await page.locator('[data-asset-hover-preview]').waitFor({ state: 'detached' })
    await page.locator('button[title="素材 001"]').click()
    assert.equal(await first.getAttribute('aria-pressed'), 'true')
    // Scroll away, then filter: selected identities survive virtualization, and
    // the new result is immediately visible instead of below a stale scroll offset.
    await page.locator('[data-asset-browser-scroll]').evaluate(element => { element.scrollTop = 6000 })
    await page.getByRole('searchbox').fill('素材 499')
    await page.getByText('素材 499', { exact: true }).waitFor()
    await page.waitForFunction(() => document.querySelector('[data-asset-browser-scroll]').scrollTop === 0)
    await page.getByRole('searchbox').fill('素材 000')
    await first.waitFor()
    assert.equal(await first.getAttribute('aria-pressed'), 'true', 'Selection survives filtering')
    await page.getByRole('searchbox').fill('')
    await page.screenshot({ path: path.join(output, mode ? 'performance.png' : 'normal.png') })
    await page.getByRole('button', { name: '确定', exact: true }).click()
    await page.getByRole('button', { name: 'Reopen', exact: true }).waitFor()
    const selected = await page.evaluate(() => dialogAudit.confirmed.map(asset => ({ kind: asset.kind, url: asset.renderUrl })))
    assert.deepEqual(selected, [
      { kind: 'image', url: 'oxlyc-local://asset/test/0.png' },
      { kind: 'video', url: 'oxlyc-local://asset/test/1.mp4' },
    ], 'Selection returns original media URLs, never preview URLs')
    assert.equal(forbidden.length, 0, 'Dialog must request neither provider covers nor full local media')
    console.log(`PASS ${mode || 'normal'}: real 500-asset dialog reuses previews, virtualizes rows, preserves selection and sends original media`)
  }
  await page.setViewportSize({ width: 520, height: 900 })
  await page.goto(base + '?audio')
  const audioRows = page.locator('[data-audio-asset-row]')
  await audioRows.first().waitFor()
  assert.equal(await audioRows.count(), 3)
  await page.getByRole('button', { name: '选择 素材 000', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '选择 素材 001', exact: true }).isDisabled(), true)
  for (const row of await audioRows.all()) assert.equal(await row.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
  await page.screenshot({ path: path.join(output, 'audio-picker-narrow.png') })
  await page.getByRole('button', { name: '确定', exact: true }).click()
  assert.equal(await page.evaluate(() => dialogAudit.confirmed[0].kind), 'audio')
  await page.goto(base + '?audio&panel')
  await audioRows.first().waitFor()
  assert.equal(await audioRows.first().evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
  await page.waitForFunction(() => document.querySelectorAll('[data-waveform-status=ready]').length === 3)
  assert.equal(await page.locator('audio').evaluateAll(items => items.every(a => a.paused)), true)
  // The enclosing asset row is draggable. Scrubbing must not start its HTML drag-and-drop.
  await page.evaluate(() => { window.audioDragStarts = 0; document.addEventListener('dragstart', () => window.audioDragStarts++) })
  const wave = audioRows.first().getByRole('slider'), bounds = await wave.boundingBox()
  await page.mouse.move(bounds.x + bounds.width * .1, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width * .75, bounds.y + bounds.height / 2, { steps: 14 })
  await page.mouse.up()
  await page.waitForFunction(() => { const a = document.querySelector('[data-audio-asset-row] audio'); return a.currentTime > 5.5 && a.currentTime < 6.5 })
  assert.equal(await page.evaluate(() => window.audioDragStarts), 0)
  assert.equal(await page.getByRole('dialog').count(), 0, 'scrubbing does not open preview')
  await page.screenshot({ path: path.join(output, 'audio-sidebar-narrow.png') })
  console.log('PASS: narrow audio picker and sidebar, automatic waveforms, selection limits, real scrubbing does not drag assets or open preview')
})
