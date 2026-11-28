import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

await withProductionFixture('tests/ux/crew-reference-names.fixture.tsx', 'crew-reference-names', async (page, { base, output }) => {
  await page.goto(base)
  await page.getByTestId('prompt').waitFor()
  const before = await page.evaluate(() => referenceAudit.read())
  assert(before.prompt.includes('@青龙 青龙：'))
  await page.locator('[data-smart-reference-trigger]').click()
  await page.waitForFunction(() => referenceAudit.read().edges.length === 2)
  const linked = await page.evaluate(() => referenceAudit.read())
  assert(linked.prompt.includes('] 青龙：深色衣袍。'))
  assert(linked.prompt.includes('] 青龙偃月刀：长柄月牙刀刃。'))
  assert(!linked.prompt.includes('青龙 青龙：'))
  assert(linked.prompt.includes('@城头帅帐 城头帅帐：'))
  assert(linked.display.includes('@image1 青龙：'))
  assert(linked.display.includes('@image2 青龙偃月刀：'))
  assert.equal(linked.referenceImages.length, 2)
  await page.locator('[data-smart-reference-trigger]').click()
  assert.deepEqual(await page.evaluate(() => referenceAudit.read()), linked)
  await page.screenshot({ path: path.join(output, 'connected.png') })
  fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({
    passed: true, realButtonClick: true, connectedReferences: 2, namedTextPreserved: true,
    noArtNamePreserved: true, repeatedClickIdempotent: true, paidModelCalls: false, before, after: linked,
  }, null, 2))
  console.log('PASS: real smart-link button preserves one written name, connects exact image names, leaves absent assets untouched, and is idempotent.')

  const options = page.locator('[data-magic-reference-popover] section button')
  await options.first().waitFor()
  assert.equal(await options.count(), 2)
  assert.match(await options.first().innerText(), /1-1/)
  assert.equal(await options.first().getAttribute('aria-pressed'), 'true')
  await page.locator('[data-magic-reference-popover] header button').click()
  assert.deepEqual(await page.evaluate(() => referenceAudit.read()), linked)
  await page.locator('[data-smart-reference-trigger]').click()
  await options.filter({ hasText: '1-2' }).click()
  const changed = await page.evaluate(() => referenceAudit.read())
  assert.equal(changed.edges.length, 2)
  assert(changed.referenceImages.some(url => url.endsWith('/image/other.png')))
  assert(changed.edges.some(edge => edge.source === 'image-1'))
  assert(!changed.edges.some(edge => edge.source === 'image-0' || edge.source === 'other-image'))
  await page.locator('[data-smart-reference-trigger]').click()
  assert.deepEqual(await page.evaluate(() => referenceAudit.read()), changed)
  assert.equal(await options.count(), 3)
  assert.equal(await options.filter({ hasText: '1-2' }).count(), 1)
  assert.equal(await options.evaluateAll(rows => rows.filter(row => row.getAttribute('aria-pressed') === 'true').length), 1)
  console.log('PASS: a manual click connects the local default, offers sibling choices, and preserves the chosen replacement on reopening.')

  const buttons = '[data-smart-reference-trigger]'
  const bolt = (tab, id) => tab.locator(`[data-video="${id}"] ${buttons}`)
  const hold = async (id, enabled) => {
    await page.bringToFront()
    await bolt(page, id).hover()
    await page.mouse.down()
    try {
      await page.waitForTimeout(500)
      assert.equal(await bolt(page, id).getAttribute('aria-pressed'), String(!enabled))
      await page.locator(`[data-video="${id}"] [aria-pressed="${enabled}"]`).waitFor({ timeout: 5500 })
    } finally { await page.mouse.up() }
  }
  await page.reload()
  const secondVideo = await page.evaluate(() => referenceAudit.addVideo())
  await bolt(page, secondVideo).waitFor()
  assert.equal(await page.locator(buttons + '[aria-pressed=false]').count(), 2)
  const [otherProject] = await Promise.all([
    page.waitForEvent('popup'),
    page.evaluate(url => { window.open(url, '_blank') }, base + '?project=another-project'),
  ])
  try {
    await bolt(otherProject, 'video').waitFor()
    await hold('video', true)
    await page.waitForFunction(() => referenceAudit.read().edges.length === 3)
    assert.equal(await page.locator('[data-magic-reference-popover]').count(), 0)
    assert.equal(await page.locator(buttons + '[aria-pressed=true]').count(), 2)
    const colors = await bolt(page, secondVideo).locator('svg .semantic-dot-icon__pixel')
      .evaluateAll(pixels => new Set(pixels.map(pixel => getComputedStyle(pixel).fill)).size)
    assert(colors > 1)
    await otherProject.waitForFunction(() => referenceAudit.read().edges.length === 2)
    assert.equal(await bolt(otherProject, 'video').getAttribute('aria-pressed'), 'true')
    await otherProject.reload()
    await otherProject.waitForFunction(() => referenceAudit.read().edges.length === 2)

    await page.evaluate(() => referenceAudit.switchScene('two'))
    await page.waitForFunction(() => referenceAudit.read().edges.some(edge => edge.source === 'other-image'))
    const added = await page.evaluate(() => referenceAudit.addVideo())
    await page.waitForFunction(id => referenceAudit.read().edges.some(edge => edge.target === id), added)
    await hold(added, false)
    await otherProject.locator(buttons + '[aria-pressed=false]').waitFor()
    const off = await page.evaluate(() => referenceAudit.addVideo())
    await bolt(page, off).waitFor()
    await page.waitForTimeout(500)
    assert.equal(await page.locator(buttons + '[aria-pressed=false]').count(), 3)
    assert.equal(await page.evaluate(() => referenceAudit.read().edges.length), 2)
    await bolt(page, off).click()
    await page.waitForFunction(id => referenceAudit.read().edges.some(edge => edge.target === id), off)
    assert.equal(await bolt(page, off).getAttribute('aria-pressed'), 'false')
    await otherProject.reload()
    await otherProject.locator(buttons + '[aria-pressed=false]').waitFor()
    await otherProject.waitForTimeout(500)
    assert.equal(await otherProject.evaluate(() => referenceAudit.read().edges.length), 0)
    console.log('PASS: the global long-press switch syncs existing and new videos, numbered canvases and project windows, and retains both states on reload.')
  } finally { await otherProject.close() }
})
