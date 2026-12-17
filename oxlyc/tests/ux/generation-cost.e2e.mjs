import assert from 'node:assert/strict'
import path from 'node:path'
import { withProductionFixture } from './productionFixture.mjs'

// Real production composer and task construction, with an offline-only mock IPC boundary.
await withProductionFixture('tests/ux/generation-cost.fixture.tsx', 'generation-cost', async (page, { base, output }) => {
  await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort())
  page.setDefaultTimeout(6000)
  const button = page.locator('[data-inline-generate]')
  const tooltip = page.locator('[data-generation-cost]')
  const audit = () => page.evaluate(() => globalThis.audit)
  async function open(query = '', hover = true) {
    await page.mouse.move(10, 10)
    await page.goto(base + '/?' + query)
    await button.waitFor()
    assert.equal(await button.isEnabled(), true, query + ' should be runnable')
    if (hover) await button.hover()
  }
  async function expectPrice(pattern) {
    await page.locator('[data-generation-cost="price"]').filter({ hasText: pattern }).waitFor().catch(async e => {
      console.error('Unexpected cost', await tooltip.allTextContents(), await audit())
      throw e
    })
    assert.equal(await button.getAttribute('aria-describedby'), await tooltip.getAttribute('id'))
    // The price must remain visible through the short accidental-click guard.
    await page.waitForTimeout(200)
  }
  const clickWithoutHover = () => button.evaluate(el => el.click())
  async function checkDispatch(vendor, ticket, click = () => button.click()) {
    await click()
    await page.waitForFunction(() => globalThis.audit.runs.length)
    const { grants, runs } = await audit()
    assert.deepEqual(grants, [{ nodeIds: ['target'], ...(ticket && { priceTicket: ticket, maxAttemptsPerNode: 1 }) }])
    assert.equal(runs.length, 1)
    assert.equal(runs[0].vendor, vendor)
    assert.equal(runs[0].request.extras.grantId, 'fixture-only')
    assert.equal('priceTicket' in runs[0].request.extras, false)
    return runs[0].request
  }

  await open()
  await expectPrice(/5\s*Tapies/)
  await page.waitForTimeout(400)
  const tip = await tooltip.boundingBox()
  const btn = await button.boundingBox()
  assert.ok(tip.x >= btn.x + btn.width && tip.x <= btn.x + btn.width + 24)
  assert.ok(tip.y < btn.y + btn.height && tip.y + tip.height > btn.y)
  assert.ok(tip.x + tip.width <= page.viewportSize().width)
  await page.screenshot({ path: path.join(output, 'tapnow.png'),
    clip: { x: Math.round(btn.x + btn.width - 534), y: Math.round(btn.y - 185), width: 754, height: 284 } })
  assert.deepEqual((await audit()).grants, [])
  assert.deepEqual((await audit()).runs, [])
  await page.evaluate(() => globalThis.changeSettings({ generationVariantCount: 3 }))
  await expectPrice(/3.*15\s*Tapies/)
  assert.equal((await audit()).previews.at(-1).variants, 3)
  await page.evaluate(() => globalThis.changeSettings({ resolution: '4K', generationVariantCount: 1 }))
  await expectPrice(/9\s*Tapies/)
  const { previews } = await audit()
  assert.equal(previews.at(-1).request.extras.resolution, '4K')
  assert.ok(previews.every(input => input.vendor === 'tapnow' && !input.sendInputs))
  const submitted = await checkDispatch('tapnow', 'fixture-ticket-' + previews.length)
  assert.equal(submitted.extras.resolution, '4K')
  assert.deepEqual(submitted.extras.archetypeInput, previews.at(-1).request.extras.archetypeInput)

  // Clicking without pointer or focus events cannot spend, even if a price was preloaded.
  for (const cached of [false, true]) {
    await open('', false)
    if (cached) await page.waitForFunction(() => globalThis.audit.previews.length > 0)
    assert.equal(await tooltip.count(), 0)
    await clickWithoutHover()
    await expectPrice(/5\s*Tapies/)
    const first = await audit()
    assert.deepEqual(first.grants, [])
    assert.deepEqual(first.runs, [])
    await checkDispatch('tapnow', 'fixture-ticket-' + first.previews.length, clickWithoutHover)
  }

  // A real pointer click sends pointerenter and focus before click, sometimes in the same frame.
  // A cached price is still invisible when that gesture starts.
  for (const query of ['', 'references']) {
    await open(query, false)
    await page.waitForFunction(() => globalThis.audit.previews.length > 0)
    assert.equal(await tooltip.count(), 0)
    const box = await button.boundingBox()
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    if (query) await page.locator('[data-generation-cost="inputs"]').waitFor()
    else await expectPrice(/5\s*Tapies/)
    const quick = await audit()
    assert.ok(quick.previews.every(input => !input.sendInputs))
    assert.deepEqual(quick.grants, [])
    assert.deepEqual(quick.runs, [])
    if (!query) await checkDispatch('tapnow', 'fixture-ticket-' + quick.previews.length)
  }

  await open('', false)
  await button.focus()
  await expectPrice(/5\s*Tapies/)
  const viewport = page.viewportSize()
  await page.setViewportSize({ ...viewport, width: 820 })
  await page.locator('[data-generation-cost][data-side="left"]').waitFor()
  const leftTip = await tooltip.boundingBox()
  assert.ok(leftTip.x >= 0 && leftTip.x + leftTip.width < (await button.boundingBox()).x)
  await button.press('Escape')
  await tooltip.waitFor({ state: 'detached' })
  assert.equal(await button.getAttribute('aria-describedby'), null)
  assert.deepEqual((await audit()).grants, [])
  assert.deepEqual((await audit()).runs, [])
  await page.setViewportSize(viewport)

  await open('references')
  await page.locator('[data-generation-cost="inputs"]').waitFor()
  await page.waitForTimeout(200)
  assert.ok((await audit()).previews.every(input => !input.sendInputs), 'Hover must not upload references')
  await button.click()
  await expectPrice(/5\s*Tapies/)
  assert.equal((await audit()).previews.filter(input => input.sendInputs).length, 1)
  assert.deepEqual((await audit()).grants, [], 'First click must only request the price')
  await page.evaluate(() => globalThis.replaceReference())
  await page.locator('[data-generation-cost="inputs"]').waitFor()
  await page.waitForTimeout(200)
  assert.equal((await audit()).previews.filter(input => input.sendInputs).length, 1, 'Replacing a reference must not upload it')
  await button.click()
  await expectPrice(/5\s*Tapies/)
  const replaced = await audit()
  assert.deepEqual(replaced.runs, [])
  assert.equal(replaced.previews.filter(input => input.sendInputs).length, 2)
  const referenceRequest = await checkDispatch('tapnow', 'fixture-ticket-' + replaced.previews.length)
  assert.deepEqual(referenceRequest.extras.archetypeInput.tapnow_images, ['oxlyc-local://asset/fixture/ref2.png'])

  await open('insufficient')
  await expectPrice(/余额不足/)
  await button.click()
  await expectPrice(/余额不足/)
  assert.deepEqual((await audit()).grants, [])

  for (const [vendor, pattern] of [['runninghub', /2\.5\s*CNY/], ['oiioii', /30\s*积分/]]) {
    await open('vendor=' + vendor)
    await expectPrice(pattern)
    assert.ok((await audit()).previews.every(input => input.vendor === vendor && !input.sendInputs))
    await checkDispatch(vendor)
  }
  await open('vendor=updream&references', false)
  await clickWithoutHover()
  await expectPrice(/40\s*积分.*公开价/)
  assert.deepEqual((await audit()).grants, [])
  assert.ok((await audit()).previews.every(input => !input.sendInputs))
  await page.evaluate(() => globalThis.changeSettings({ generationVariantCount: 3 }))
  await button.hover()
  await expectPrice(/3.*120\s*积分/)
  await page.evaluate(() => globalThis.changeSettings({ generationVariantCount: 1 }))
  await expectPrice(/40\s*积分/)
  const updream = await checkDispatch('updream')
  assert.deepEqual(updream.extras.archetypeInput.updream_image_ref, ['oxlyc-local://asset/fixture/ref1.png'])
  await open('vendor=updream&unavailable', false)
  await clickWithoutHover()
  await tooltip.filter({ hasText: /暂无报价，生成可能扣除积分.*再点生成/ }).waitFor()
  assert.deepEqual((await audit()).runs, [])
  await page.waitForTimeout(200)
  await checkDispatch('updream', undefined, clickWithoutHover)
  await open('vendor=sixhome')
  await page.waitForTimeout(250)
  assert.equal(await tooltip.count(), 0)
  await checkDispatch('sixhome')
  assert.deepEqual((await audit()).previews, [])
  console.log('PASS generation cost, TapNow price changes and explicit uploads, RunningHub, OiiOii and ordinary dispatch.', output)
})
