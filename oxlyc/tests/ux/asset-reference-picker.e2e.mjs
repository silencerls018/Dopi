import assert from 'node:assert/strict'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/asset-browser-dialog.fixture.tsx', 'asset-reference-picker', async (page, { base }) => {
  for (const mode of ['', '&regular', '&single']) {
    await page.goto(`${base}?reference${mode}`)
    const add = page.getByRole('button', { name: mode === '&single' ? '添加首帧' : '加参考', exact: true })
    await add.click()
    const picker = page.getByTestId('asset-picker')
    await picker.waitFor({ state: 'visible' })
    assert.equal(await page.locator('[data-virtual-asset-grid]').count(), 0, 'Add opens only the small picker')
    const choice = picker.getByRole('button', { name: '素材 000', exact: true })
    await choice.hover()
    const hover = page.locator('[data-asset-hover-preview]')
    await hover.locator('img[src$="-canvas.png"]').waitFor()
    assert.equal(await page.evaluate(() => dialogAudit.confirmed.length), 0)
    await choice.click()
    await hover.waitFor({ state: 'detached' })
    await picker.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => dialogAudit.confirmed[0].renderUrl), 'oxlyc-local://asset/test/0.png')
    await add.click()
    await picker.getByRole('button', { name: '浏览全部素材', exact: true }).click()
    await page.locator('[data-virtual-asset-grid]').waitFor()
    await picker.waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.locator('[data-virtual-asset-grid]').waitFor({ state: 'detached' })
    await add.click()
    await picker.waitFor({ state: 'visible' })
    await page.keyboard.press('Escape')
    await picker.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Context add', exact: true }).click()
    await page.locator('[data-virtual-asset-grid]').waitFor()
    assert.equal(await picker.count(), 0, 'Explicit context-menu browse keeps the full-browser route')
    console.log(`PASS ${mode || 'compact'}: Add -> small picker -> pick or browse all; Escape and reopening; explicit full-browser trigger`)
  }

  await page.goto(`${base}?reference`)
  const add = page.getByRole('button', { name: '加参考', exact: true })
  await add.waitFor()
  await page.evaluate(() => {
    const items = Array.from({ length: 40 }, (_, i) => ({
      kind: 'image', name: `project-${i}.png`, relativePath: `assets/project-${i}.png`,
    }))
    window.oxlycDesktop.workspace = { listFiles: async () => ({ items, truncated: false }) }
  })
  await add.click()
  const picker = page.getByTestId('asset-picker')
  await picker.getByRole('button', { name: 'project-39.png', exact: true }).waitFor({ state: 'attached' })
  const results = picker.locator('[data-asset-browser-scroll]')
  const countScrollers = () => picker.evaluate(element => [...element.querySelectorAll('*')].filter(child =>
    /^(auto|scroll)$/.test(getComputedStyle(child).overflowY) && child.scrollHeight > child.clientHeight,
  ).length)
  assert.equal(await countScrollers(), 1, 'Canvas and project assets share one vertical scroller')
  assert.ok(await results.evaluate(element => element.scrollHeight > element.clientHeight))
  await picker.getByRole('textbox').fill('project-39.png')
  assert.equal(await countScrollers(), 0, 'A single search result needs no vertical scrollbar')
})
