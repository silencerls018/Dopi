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
  const assertAnchor = async (scope, side) => {
    const add = scope.locator('[data-add-asset]').first()
    await add.click()
    await popup.waitFor()
    const a = await add.boundingBox(), p = await popup.boundingBox(), placement = await popup.getAttribute('data-placement')
    assert.ok(p.x >= 8 && p.y >= 8 && p.x + p.width <= 1432 && p.y + p.height <= 992, JSON.stringify({ a, p, placement }))
    if (side) {
      assert.equal(placement, side)
      assert.ok(Math.abs((side === 'right' ? p.x - a.x - a.width : a.x - p.x - p.width) - 4) < 1)
      assert.ok(Math.abs(p.y - a.y) < 1, JSON.stringify({ a, p }))
    } else {
      assert.ok(['above', 'below'].includes(placement))
      assert.ok(Math.abs((placement === 'above' ? a.y - p.y - p.height : p.y - a.y - a.height) - 4) < 1)
    }
    const item = popup.locator('[data-asset-picker-item]').first()
    assert.equal((await item.boundingBox()).width, 96)
    assert.equal((await item.boundingBox()).height, 96)
    await item.locator('img').waitFor()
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
  console.log('PASS: clicked-button anchors in left/bottom/expanded left/right rails, 96px picker, density-aware shared browser cache, selection and Escape preserved')
})
