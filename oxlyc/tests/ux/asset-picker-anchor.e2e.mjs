import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/inline-node-composer.fixture.tsx', 'asset-picker-anchor', async (page, { base, output }) => {
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1000, deviceScaleFactor: 2, mobile: false })
  await page.route('**/image/profile-*.webp', async route => route.fulfill({ contentType: 'image/png', body: await fs.readFile(new URL('./fixtures/reference-a.png', import.meta.url)) }))
  await page.goto(base)
  await page.evaluate(() => {
    window.previewRequests = []
    window.oxlycDesktop.previewCache.lookup = async jobs => {
      window.previewRequests.push(...jobs)
      return jobs.map(job => ({ url: `/image/profile-${job.profile}.webp` }))
    }
    window.inlineTest.portrait()
    const store = window.inlineTest.canvas.getState(), current = store.nodes[0]
    store.updateNode(current.id, { size: { width: 600, height: 220 }, position: { x: 180, y: 120 },
      meta: { ...current.meta, referenceImageUrls: Array.from({ length: 8 }, (_, i) => `oxlyc-local://asset/p/assets/ref-${i}.webp`), referenceVideoUrls: [], referenceAudioUrls: [] } })
    store.updateNode('node-1', { title: '大图候选', result: { type: 'image', url: 'oxlyc-local://asset/p/assets/source.webp', createdAt: 1 }, status: 'success' })
  })
  const node = page.locator('[data-node-id="node-0"]'), card = node.locator('.node-inline-composer__card')
  await card.locator('.ProseMirror').waitFor()
  const popup = page.locator('[data-asset-picker-popover]')
  const assertWithinWindow = async (width) => {
    await page.waitForFunction(expected => {
      const r = document.querySelector('[data-asset-picker-popover]')?.getBoundingClientRect()
      return r?.width === expected && r.left >= 8 && r.top >= 8 && r.right <= innerWidth - 8 && r.bottom <= innerHeight - 8
    }, width)
  }
  const assertAnchor = async (scope, side) => {
    const add = scope.locator('[data-add-asset]').first()
    await add.click()
    await popup.waitFor()
    await assertWithinWindow(510)
    const a = await add.boundingBox(), p = await popup.boundingBox(), placement = await popup.getAttribute('data-placement')
    assert.ok(p.x >= 8 && p.y >= 8 && p.x + p.width <= 1432 && p.y + p.height <= 992, JSON.stringify({ a, p, placement }))
    if (side) {
      assert.equal(placement, side)
      assert.ok(Math.abs((side === 'right' ? p.x - a.x - a.width : a.x - p.x - p.width) - 4) < 1)
      assert.ok(Math.abs(p.y - Math.min(a.y, 992 - p.height)) < 1, JSON.stringify({ a, p }))
    } else {
      assert.ok(['above', 'below'].includes(placement))
      assert.ok(Math.abs((placement === 'above' ? a.y - p.y - p.height : p.y - a.y - a.height) - 4) < 1)
    }
    const item = popup.getByRole('button', { name: '大图候选', exact: true })
    const thumb = item.locator('img')
    await thumb.waitFor()
    const tile = await item.boundingBox(), image = await thumb.boundingBox()
    assert.ok(image.width >= 96 && image.height >= 90 && image.height < tile.height)
    assert.equal(await thumb.evaluate(el => getComputedStyle(el).objectFit), 'cover')
    await popup.locator('[data-picker-switch]').click()
    await assertWithinWindow(594)
    await item.click()
    await popup.locator('[data-picker-preview] img').waitFor()
    assert.equal(await popup.locator('[data-picker-preview] img').evaluate(el => getComputedStyle(el).objectFit), 'contain')
    assert.equal(await scope.locator('[data-asset-reference-tile]').count(), 8, 'Preview is not a commitment')
    await popup.locator('[data-picker-switch]').click()
    await assertWithinWindow(510)
  }
  await assertAnchor(card, 'right')
  await page.keyboard.press('Escape')
  await card.locator('[data-inline-reference-toggle]').click()
  await assertAnchor(card)
  await page.keyboard.press('Escape')
  await card.locator('[data-inline-expand]').click()
  const expanded = page.locator('[data-expanded-node-prompt]')
  await expanded.waitFor()
  await assertAnchor(expanded, 'right')
  await page.waitForFunction(() => window.previewRequests.some(job => job.url.endsWith('ref-0.webp') && job.profile === 'browser'))
  await page.waitForFunction(() => window.previewRequests.some(job => job.url.endsWith('source.webp') && job.profile === 'browser'))
  await page.screenshot({ path: path.join(output, 'expanded-picker.png') })
  await page.keyboard.press('Escape')
  assert.ok(await expanded.isVisible())
  // The opposite rail must flip beside its own add button, keeping the popup on screen.
  for (let i = 0; i < 4 && await expanded.locator('[data-reference-dock]').getAttribute('data-reference-dock') !== 'right'; i++) {
    await expanded.locator('[data-reference-dock-button]').click()
  }
  await assertAnchor(expanded, 'left')
  await popup.getByRole('button', { name: '大图候选', exact: true }).click()
  assert.equal(await expanded.locator('[data-asset-reference-tile]').count(), 9)
  assert.ok(await page.evaluate(() => window.inlineTest.canvas.getState().edges.some(edge => edge.source === 'node-1' && edge.target === 'node-0')))
  await page.keyboard.press('Escape')
  await expanded.waitFor({ state: 'detached' })

  // The expanded editor must defer Escape to each nested picker, then regain focus.
  await page.evaluate(() => window.inlineTest.imageReferences())
  await page.locator('[data-node-id="node-1"] [data-inline-expand]').click()
  const editor = expanded.locator('.ProseMirror')
  await editor.click()
  await page.keyboard.press('@')
  await assertWithinWindow(510)
  await popup.getByRole('button', { name: '浏览全部素材', exact: true }).click()
  const browser = page.locator('[data-asset-browser-dialog]')
  await browser.locator('input').first().click()
  await page.keyboard.press('Escape')
  await browser.waitFor({ state: 'detached' })
  assert.ok(await popup.isVisible())
  await page.keyboard.press('Escape')
  await popup.waitFor({ state: 'detached' })
  await expanded.locator('.ProseMirror:focus').waitFor()
  await page.keyboard.press('Escape')
  await expanded.waitFor({ state: 'detached' })
  console.log('PASS: grid and compare anchored in left/bottom/expanded left/right rails, high-DPI cache, isolated preview, selection and nested @ Escape')
})
